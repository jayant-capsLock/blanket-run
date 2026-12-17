import { TxCanceledError, type Store, type TxOp } from '../store.js';
import {
  skuOf,
  type Category,
  type ClaimRow,
  type RequestRow,
  type RequestStatus,
  type Size,
  type Urgency,
  type UserRow,
} from '../types.js';
import type { DomainCtx } from './context.js';
import { AppError, eventItem, randomHex } from './util.js';

export interface RequestChanges {
  qtyNeeded?: number;
  urgency?: Urgency;
  neededBy?: number;
  note?: string;
}

export async function createRequest(
  ctx: DomainCtx,
  actor: UserRow,
  input: { category: Category; size: Size; qtyNeeded: number; urgency: Urgency; neededBy: number; note?: string },
): Promise<RequestRow> {
  if (actor.role !== 'shelter' || !actor.shelterId) {
    throw new AppError(403, 'FORBIDDEN', 'Only shelter coordinators can post requests');
  }
  const qtyNeeded = Math.floor(Number(input.qtyNeeded));
  if (!Number.isFinite(qtyNeeded) || qtyNeeded < 1 || qtyNeeded > 500) {
    throw new AppError(400, 'BAD_QTY', 'Quantity must be between 1 and 500');
  }
  const neededBy = Number(input.neededBy);
  if (!Number.isFinite(neededBy)) throw new AppError(400, 'BAD_NEEDED_BY', 'Pick when it is needed by');
  const now = ctx.now();
  const requestId = `req_${randomHex(5)}`;
  const row: RequestRow = {
    shelterId: actor.shelterId,
    requestId,
    shelterName: actor.shelterName ?? actor.name,
    lat: Number((actor as any).lat ?? 28.6448),
    lng: Number((actor as any).lng ?? 77.211),
    category: input.category,
    size: input.size,
    qtyNeeded,
    remaining: qtyNeeded,
    committed: 0,
    delivered: 0,
    urgency: input.urgency === 'urgent' ? 'urgent' : 'normal',
    neededBy,
    ...(input.note ? { note: String(input.note).slice(0, 200) } : {}),
    status: 'OPEN',
    version: 0,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.store.transact([
    { kind: 'put', table: 'Requests', item: row, conds: [{ attr: 'requestId', op: 'notExists' }] },
    {
      kind: 'put',
      table: 'Events',
      item: eventItem(now, `REQ#${requestId}`, 'REQUEST_POSTED', actor.userId, {
        requestId,
        qty: qtyNeeded,
        category: row.category,
        size: row.size,
      }),
    },
  ]);
  return row;
}

export async function editRequest(
  ctx: DomainCtx,
  actor: UserRow,
  shelterId: string,
  requestId: string,
  changes: RequestChanges,
): Promise<{ request: RequestRow; affectedClaimIds: string[]; surplusClaimIds: string[] }> {
  return mutateRequest(ctx, actor, shelterId, requestId, changes, false);
}

export async function cancelRequest(
  ctx: DomainCtx,
  actor: UserRow,
  shelterId: string,
  requestId: string,
): Promise<{ request: RequestRow; affectedClaimIds: string[]; surplusClaimIds: string[] }> {
  return mutateRequest(ctx, actor, shelterId, requestId, {}, true);
}

/**
 * Shelter edits or cancels a request. Reconciles every claim promised against it in the SAME
 * transaction that edits the request:
 *  - COLLECTED claims are kept first (goods are already in a volunteer's hands);
 *    any excess becomes a separate "surplus" pickup the volunteer can re-route to the next shelter.
 *  - CLAIMED (uncollected) claims are shrunk or released; the freed stock goes back to available
 *    and back into the shelter's unmet need if it is still needed.
 * The request's `version` guards against a claim landing at the same moment; if the transaction is
 * cancelled by a concurrent change we re-read and retry with fresh state.
 */
async function mutateRequest(
  ctx: DomainCtx,
  actor: UserRow,
  shelterId: string,
  requestId: string,
  changes: RequestChanges,
  cancel: boolean,
): Promise<{ request: RequestRow; affectedClaimIds: string[]; surplusClaimIds: string[] }> {
  if (actor.role !== 'shelter' || actor.shelterId !== shelterId) {
    throw new AppError(403, 'FORBIDDEN', 'Only this shelter can change its request');
  }
  const MAX_ATTEMPTS = 4;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const request = (await ctx.store.get('Requests', { shelterId, requestId })) as RequestRow | undefined;
    if (!request) throw new AppError(404, 'NOT_FOUND', 'Request not found');
    if (request.status === 'CANCELLED') throw new AppError(409, 'REQUEST_CANCELLED', 'This request is already cancelled');

    const newQtyNeeded = cancel ? request.qtyNeeded : Math.floor(Number(changes.qtyNeeded ?? request.qtyNeeded));
    if (!Number.isFinite(newQtyNeeded) || newQtyNeeded < 1 || newQtyNeeded > 500) {
      throw new AppError(400, 'BAD_QTY', 'Quantity must be between 1 and 500');
    }
    if (newQtyNeeded < request.delivered) {
      throw new AppError(400, 'BELOW_DELIVERED', `${request.delivered} already delivered. The request cannot go below that.`);
    }

    const now = ctx.now();
    const allClaims = (await ctx.store.all('Claims')) as ClaimRow[];
    const active = allClaims.filter(
      (c) => c.requestId === requestId && c.shelterId === shelterId && (c.status === 'CLAIMED' || c.status === 'COLLECTED') && c.qtyForRequest > 0,
    );

    const keepBudget = cancel ? 0 : Math.max(0, newQtyNeeded - request.delivered);
    const ordered = [...active].sort((a, b) => {
      const ra = a.status === 'COLLECTED' ? 0 : 1;
      const rb = b.status === 'COLLECTED' ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return a.createdAt - b.createdAt;
    });

    const ops: TxOp[] = [];
    const events: { item: ReturnType<typeof eventItem>; }[] = [];
    const affectedClaimIds: string[] = [];
    const surplusClaimIds: string[] = [];
    const stockReturns = new Map<string, { pointId: string; sku: string; qty: number }>();
    let budget = keepBudget;
    let committedReduction = 0;

    for (const claim of ordered) {
      const keep = Math.min(claim.qtyForRequest, budget);
      budget -= keep;
      const reduce = claim.qtyForRequest - keep;
      if (reduce <= 0) continue;
      affectedClaimIds.push(claim.claimId);
      committedReduction += reduce;
      const reason = cancel ? 'REQUEST_CANCELLED' : 'REQUEST_SHRUNK';

      if (claim.status === 'CLAIMED') {
        // Goods have not left the collection point: return the reduced amount to available stock.
        const sku = skuOf(claim.category, claim.size);
        const aggKey = `${claim.pointId}|${sku}`;
        const agg = stockReturns.get(aggKey) ?? { pointId: claim.pointId, sku, qty: 0 };
        agg.qty += reduce;
        stockReturns.set(aggKey, agg);

        if (keep === 0) {
          ops.push({
            kind: 'update',
            table: 'Claims',
            key: { claimId: claim.claimId },
            conds: [
              { attr: 'status', op: '=', value: 'CLAIMED' },
              { attr: 'qtyForRequest', op: '=', value: claim.qtyForRequest },
            ],
            set: {
              status: 'RELEASED',
              releaseReason: reason,
              releasedAt: now,
              updatedAt: now,
              qtyForRequest: 0,
              releasedQty: reduce,
            },
          });
          events.push({
            item: eventItem(now, `CLM#${claim.claimId}`, 'RELEASED', actor.userId, {
              claimId: claim.claimId,
              requestId,
              pointId: claim.pointId,
              qty: reduce,
              meta: reason,
            }),
          });
        } else {
          ops.push({
            kind: 'update',
            table: 'Claims',
            key: { claimId: claim.claimId },
            conds: [
              { attr: 'status', op: '=', value: 'CLAIMED' },
              { attr: 'qtyForRequest', op: '=', value: claim.qtyForRequest },
            ],
            set: { qty: keep, qtyForRequest: keep, releasedQty: reduce, updatedAt: now },
          });
          events.push({
            item: eventItem(now, `CLM#${claim.claimId}`, 'CLAIM_SHRUNK', actor.userId, {
              claimId: claim.claimId,
              requestId,
              qty: reduce,
              meta: JSON.stringify({ kept: keep, reason }),
            }),
          });
        }
      } else {
        // Already collected: goods are with the volunteer. Move the excess into its own
        // surplus pickup that can be re-routed to another shelter or returned to the point.
        const surplusId = `clm_s_${randomHex(8)}`;
        const surplusClaim: ClaimRow = {
          claimId: surplusId,
          clientToken: `surplus:${claim.claimId}:${randomHex(6)}`,
          volunteerId: claim.volunteerId,
          volunteerName: claim.volunteerName,
          pointId: claim.pointId,
          shelterId: claim.shelterId,
          requestId: claim.requestId,
          category: claim.category,
          size: claim.size,
          qty: reduce,
          qtyForRequest: 0,
          surplus: reduce,
          status: 'COLLECTED',
          expiresAt: 0,
          createdAt: now,
          updatedAt: now,
          collectedAt: claim.collectedAt ?? now,
          parentClaimId: claim.claimId,
        };
        ops.push({ kind: 'put', table: 'Claims', item: surplusClaim, conds: [{ attr: 'claimId', op: 'notExists' }] });
        surplusClaimIds.push(surplusId);

        if (keep === 0) {
          ops.push({
            kind: 'update',
            table: 'Claims',
            key: { claimId: claim.claimId },
            conds: [
              { attr: 'status', op: '=', value: 'COLLECTED' },
              { attr: 'qtyForRequest', op: '=', value: claim.qtyForRequest },
            ],
            set: {
              status: 'RELEASED',
              releaseReason: reason,
              releasedAt: now,
              updatedAt: now,
              qtyForRequest: 0,
              releasedQty: reduce,
            },
          });
        } else {
          ops.push({
            kind: 'update',
            table: 'Claims',
            key: { claimId: claim.claimId },
            conds: [
              { attr: 'status', op: '=', value: 'COLLECTED' },
              { attr: 'qtyForRequest', op: '=', value: claim.qtyForRequest },
            ],
            set: { qty: keep, qtyForRequest: keep, updatedAt: now },
          });
        }
        events.push({
          item: eventItem(now, `CLM#${claim.claimId}`, 'SURPLUS_CREATED', actor.userId, {
            claimId: claim.claimId,
            requestId,
            qty: reduce,
            category: claim.category,
            size: claim.size,
            meta: JSON.stringify({ surplusClaimId: surplusId, kept: keep, reason }),
          }),
        });
      }
    }

    for (const s of stockReturns.values()) {
      ops.push({
        kind: 'update',
        table: 'Stock',
        key: { pointId: s.pointId, sku: s.sku },
        conds: [{ attr: 'reserved', op: '>=', value: s.qty }],
        add: { available: s.qty, reserved: -s.qty, version: 1 },
        set: { updatedAt: now },
      });
    }

    const newCommitted = Math.max(0, request.committed - committedReduction);
    const targetStatus: RequestStatus = cancel
      ? 'CANCELLED'
      : request.delivered >= newQtyNeeded && newCommitted === 0
        ? 'FULFILLED'
        : 'OPEN';
    const newRemaining = targetStatus === 'CANCELLED' ? 0 : Math.max(0, newQtyNeeded - request.delivered - newCommitted);

    const nextUrgency = cancel ? request.urgency : (changes.urgency ?? request.urgency);
    const nextNeededBy = cancel ? request.neededBy : Number(changes.neededBy ?? request.neededBy);
    const nextNote = cancel ? request.note : (changes.note ?? request.note);

    ops.push({
      kind: 'update',
      table: 'Requests',
      key: { shelterId, requestId },
      conds: [{ attr: 'version', op: '=', value: request.version }],
      set: {
        qtyNeeded: newQtyNeeded,
        remaining: newRemaining,
        committed: newCommitted,
        status: targetStatus,
        urgency: nextUrgency,
        neededBy: nextNeededBy,
        ...(nextNote !== undefined ? { note: nextNote } : {}),
        updatedAt: now,
      },
      add: { version: 1 },
    });

    events.push({
      item: eventItem(now, `REQ#${requestId}`, cancel ? 'REQUEST_CANCELLED' : 'REQUEST_EDITED', actor.userId, {
        requestId,
        qty: newQtyNeeded,
        category: request.category,
        size: request.size,
        meta: JSON.stringify({ remaining: newRemaining, committed: newCommitted, status: targetStatus, affectedClaimIds }),
      }),
    });
    for (const e of events) ops.push({ kind: 'put', table: 'Events', item: e.item });

    if (ops.length > 100) {
      throw new AppError(400, 'TOO_MANY_CLAIMS', 'Too many active pickups to change this request in one go');
    }

    try {
      await ctx.store.transact(ops);
      const fresh = (await ctx.store.get('Requests', { shelterId, requestId })) as RequestRow;
      return { request: fresh, affectedClaimIds, surplusClaimIds };
    } catch (err) {
      if (err instanceof TxCanceledError && attempt < MAX_ATTEMPTS - 1) continue;
      if (err instanceof TxCanceledError) {
        throw new AppError(409, 'BUSY', 'The board changed while saving. Please try again.');
      }
      throw err;
    }
  }
  throw new AppError(409, 'BUSY', 'The board changed while saving. Please try again.');
}
