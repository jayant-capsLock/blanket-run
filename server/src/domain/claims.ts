import { TxCanceledError, type Store, type TxOp } from '../store.js';
import {
  skuOf,
  type ClaimRow,
  type RequestRow,
  type StockRow,
  type UserRow,
} from '../types.js';
import type { DomainCtx } from './context.js';
import { AppError, ClaimConflictError, claimIdForToken, eventItem } from './util.js';

function activeClaimStatus(status: string): boolean {
  return status === 'CLAIMED' || status === 'COLLECTED';
}

/**
 * Conflict-safe claim. One TransactWriteItems checks and updates:
 *  0. Stock    available >= qty   -> available -= qty, reserved += qty
 *  1. Request  OPEN and remaining >= qty -> remaining -= qty, committed += qty
 *  2. Claim    claimId derived from clientToken does not exist yet
 *  3. Event    append-only audit row
 * Either all four apply or none do.
 */
export async function claimStock(
  ctx: DomainCtx,
  actor: UserRow,
  input: { pointId: string; sku: string; shelterId: string; requestId: string; qty: number; clientToken: string },
): Promise<{ claim: ClaimRow; idempotent: boolean }> {
  if (actor.role !== 'volunteer') throw new AppError(403, 'FORBIDDEN', 'Only volunteers can claim pickups');
  const qty = Math.floor(Number(input.qty));
  if (!Number.isFinite(qty) || qty < 1) throw new AppError(400, 'BAD_QTY', 'Quantity must be at least 1');
  if (!input.clientToken || input.clientToken.length < 8) throw new AppError(400, 'BAD_TOKEN', 'A client token is required');
  if (!input.pointId || !input.shelterId || !input.requestId || !input.sku) {
    throw new AppError(400, 'BAD_INPUT', 'Pickup, request and quantity are required');
  }

  const { category, size } = parseSkuSafe(input.sku);
  const claimId = claimIdForToken(input.clientToken);

  const already = (await ctx.store.get('Claims', { claimId })) as ClaimRow | undefined;
  if (already) {
    if (already.volunteerId === actor.userId) return { claim: already, idempotent: true };
    throw new AppError(409, 'TOKEN_REUSED', 'That request token was already used');
  }

  const now = ctx.now();
  const expiresAt = now + ctx.leaseMs;
  const claim: ClaimRow = {
    claimId,
    clientToken: input.clientToken,
    volunteerId: actor.userId,
    volunteerName: actor.name,
    pointId: input.pointId,
    shelterId: input.shelterId,
    requestId: input.requestId,
    category,
    size,
    qty,
    qtyForRequest: qty,
    surplus: 0,
    status: 'CLAIMED',
    expiresAt,
    createdAt: now,
    updatedAt: now,
  };

  const ops: TxOp[] = [
    {
      kind: 'update',
      table: 'Stock',
      key: { pointId: input.pointId, sku: input.sku },
      conds: [{ attr: 'available', op: '>=', value: qty }],
      add: { available: -qty, reserved: qty, version: 1 },
      set: { updatedAt: now },
    },
    {
      kind: 'update',
      table: 'Requests',
      key: { shelterId: input.shelterId, requestId: input.requestId },
      conds: [
        { attr: 'status', op: '=', value: 'OPEN' },
        { attr: 'remaining', op: '>=', value: qty },
      ],
      add: { remaining: -qty, committed: qty, version: 1 },
      set: { updatedAt: now },
    },
    {
      kind: 'put',
      table: 'Claims',
      item: claim,
      conds: [{ attr: 'claimId', op: 'notExists' }],
    },
    {
      kind: 'put',
      table: 'Events',
      item: eventItem(now, `CLM#${claimId}`, 'CLAIMED', actor.userId, {
        claimId,
        requestId: input.requestId,
        pointId: input.pointId,
        qty,
        category,
        size,
      }),
    },
  ];

  try {
    await ctx.store.transact(ops);
  } catch (err) {
    if (err instanceof TxCanceledError) {
      const failed = new Set(err.reasons.filter((r) => r.code === 'ConditionalCheckFailed').map((r) => r.index));
      if (failed.has(2)) {
        const again = (await ctx.store.get('Claims', { claimId })) as ClaimRow | undefined;
        if (again && again.volunteerId === actor.userId) return { claim: again, idempotent: true };
      }
      const stockFailed = failed.has(0);
      const requestFailed = failed.has(1);
      let message = 'That pickup was just taken';
      if (requestFailed && !stockFailed) message = "The shelter's request just changed";
      else if (stockFailed && requestFailed) message = 'That pickup was just taken, and the shelter\u2019s request changed';
      throw new ClaimConflictError(stockFailed, requestFailed, message);
    }
    throw err;
  }

  return { claim, idempotent: false };
}

function parseSkuSafe(sku: string): { category: any; size: any } {
  const parts = sku.split('#');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new AppError(400, 'BAD_SKU', 'Unknown item type');
  return { category: parts[0], size: parts[1] };
}

async function mustGetClaim(store: Store, claimId: string): Promise<ClaimRow> {
  const claim = (await store.get('Claims', { claimId })) as ClaimRow | undefined;
  if (!claim) throw new AppError(404, 'NOT_FOUND', 'Pickup not found');
  return claim;
}

export async function collectClaim(
  ctx: DomainCtx,
  actor: UserRow,
  claimId: string,
): Promise<ClaimRow> {
  const claim = await mustGetClaim(ctx.store, claimId);
  if (actor.role !== 'volunteer' || claim.volunteerId !== actor.userId) {
    throw new AppError(403, 'FORBIDDEN', 'Only the volunteer who claimed it can collect this pickup');
  }
  if (claim.status !== 'CLAIMED') {
    const code = claim.status === 'RELEASED' && claim.releaseReason === 'EXPIRED' ? 'CLAIM_EXPIRED' : 'BAD_STATE';
    throw new AppError(409, code, `This pickup is ${claim.status.toLowerCase()} and can no longer be collected`);
  }
  const now = ctx.now();
  const sku = skuOf(claim.category, claim.size);
  const ops: TxOp[] = [
    {
      kind: 'update',
      table: 'Claims',
      key: { claimId },
      conds: [
        { attr: 'status', op: '=', value: 'CLAIMED' },
        { attr: 'volunteerId', op: '=', value: actor.userId },
      ],
      set: { status: 'COLLECTED', collectedAt: now, updatedAt: now },
    },
    {
      kind: 'update',
      table: 'Stock',
      key: { pointId: claim.pointId, sku },
      conds: [{ attr: 'reserved', op: '>=', value: claim.qty }],
      add: { reserved: -claim.qty, version: 1 },
      set: { updatedAt: now },
    },
    {
      kind: 'put',
      table: 'Events',
      item: eventItem(now, `CLM#${claimId}`, 'COLLECTED', actor.userId, {
        claimId,
        requestId: claim.requestId,
        pointId: claim.pointId,
        qty: claim.qty,
      }),
    },
  ];
  try {
    await ctx.store.transact(ops);
  } catch (err) {
    if (err instanceof TxCanceledError) {
      const fresh = await mustGetClaim(ctx.store, claimId);
      if (fresh.status !== 'CLAIMED') {
        throw new AppError(409, 'CLAIM_EXPIRED', 'This pickup was released before it could be collected');
      }
      throw new AppError(409, 'CONFLICT', 'The pickup changed while saving. Please try again.');
    }
    throw err;
  }
  return (await ctx.store.get('Claims', { claimId })) as ClaimRow;
}

export async function deliverClaim(
  ctx: DomainCtx,
  actor: UserRow,
  claimId: string,
): Promise<ClaimRow> {
  const claim = await mustGetClaim(ctx.store, claimId);
  if (actor.role !== 'volunteer' || claim.volunteerId !== actor.userId) {
    throw new AppError(403, 'FORBIDDEN', 'Only the volunteer carrying this pickup can mark it delivered');
  }
  if (claim.status !== 'COLLECTED') {
    throw new AppError(409, 'BAD_STATE', `Only a collected pickup can be delivered (this one is ${claim.status.toLowerCase()})`);
  }
  if (claim.qtyForRequest < 1) {
    throw new AppError(409, 'SURPLUS_UNASSIGNED', 'This is surplus stock. Attach it to a shelter before marking it delivered.');
  }
  const qty = claim.qtyForRequest;
  const now = ctx.now();
  const ops: TxOp[] = [
    {
      kind: 'update',
      table: 'Claims',
      key: { claimId },
      conds: [
        { attr: 'status', op: '=', value: 'COLLECTED' },
        { attr: 'volunteerId', op: '=', value: actor.userId },
        { attr: 'qtyForRequest', op: '=', value: qty },
      ],
      set: {
        status: 'DELIVERED',
        deliveredAt: now,
        updatedAt: now,
        // Live location stops the moment the handover is marked; the shelter only needs the pickup.
        volunteerLat: null,
        volunteerLng: null,
        locationAccuracyM: null,
        locationAt: null,
      },
    },
    {
      kind: 'update',
      table: 'Requests',
      key: { shelterId: claim.shelterId, requestId: claim.requestId },
      conds: [
        { attr: 'status', op: '=', value: 'OPEN' },
        { attr: 'committed', op: '>=', value: qty },
      ],
      add: { committed: -qty, delivered: qty, version: 1 },
      set: { updatedAt: now },
    },
    {
      kind: 'put',
      table: 'Events',
      item: eventItem(now, `CLM#${claimId}`, 'DELIVERED', actor.userId, {
        claimId,
        requestId: claim.requestId,
        pointId: claim.pointId,
        qty,
        category: claim.category,
        size: claim.size,
      }),
    },
  ];
  try {
    await ctx.store.transact(ops);
  } catch (err) {
    if (err instanceof TxCanceledError) {
      throw new AppError(409, 'REQUEST_CHANGED', 'The shelter\u2019s request changed before this delivery could be recorded. Refresh to see what they still need.');
    }
    throw err;
  }
  await settleRequestStatus(ctx.store, claim.shelterId, claim.requestId, now);
  return (await ctx.store.get('Claims', { claimId })) as ClaimRow;
}

/** Flip an OPEN request to FULFILLED once delivered >= qtyNeeded and nothing is still committed. */
export async function settleRequestStatus(store: Store, shelterId: string, requestId: string, now: number): Promise<void> {
  const req = (await store.get('Requests', { shelterId, requestId })) as RequestRow | undefined;
  if (!req || req.status !== 'OPEN') return;
  if (req.delivered >= req.qtyNeeded && req.committed <= 0) {
    try {
      await store.transact([
        {
          kind: 'update',
          table: 'Requests',
          key: { shelterId, requestId },
          conds: [
            { attr: 'status', op: '=', value: 'OPEN' },
            { attr: 'version', op: '=', value: req.version },
          ],
          set: { status: 'FULFILLED', remaining: 0, updatedAt: now },
          add: { version: 1 },
        },
      ]);
    } catch (err) {
      if (!(err instanceof TxCanceledError)) throw err;
    }
  }
}

export async function confirmClaim(
  ctx: DomainCtx,
  actor: UserRow,
  claimId: string,
): Promise<ClaimRow> {
  const claim = await mustGetClaim(ctx.store, claimId);
  if (actor.role !== 'shelter' || actor.shelterId !== claim.shelterId) {
    throw new AppError(403, 'FORBIDDEN', 'Only the shelter that receives this delivery can confirm it');
  }
  if (claim.status !== 'DELIVERED') {
    throw new AppError(409, 'BAD_STATE', `Only a delivered pickup can be confirmed (this one is ${claim.status.toLowerCase()})`);
  }
  const now = ctx.now();
  await ctx.store.transact([
    {
      kind: 'update',
      table: 'Claims',
      key: { claimId },
      conds: [{ attr: 'status', op: '=', value: 'DELIVERED' }],
      set: { status: 'CONFIRMED', confirmedAt: now, updatedAt: now },
    },
    {
      kind: 'put',
      table: 'Events',
      item: eventItem(now, `CLM#${claimId}`, 'CONFIRMED', actor.userId, {
        claimId,
        requestId: claim.requestId,
        qty: claim.qtyForRequest,
      }),
    },
  ]);
  return (await ctx.store.get('Claims', { claimId })) as ClaimRow;
}

/**
 * Release one claimed-but-uncollected pickup back to stock and back into the shelter's unmet need.
 * Guarded on status = CLAIMED so a volunteer collecting at the same instant cannot be double-released.
 */
async function releaseExpiredOne(ctx: DomainCtx, claimId: string): Promise<boolean> {
  const claim = (await ctx.store.get('Claims', { claimId })) as ClaimRow | undefined;
  if (!claim || claim.status !== 'CLAIMED') return false;
  const req = (await ctx.store.get('Requests', { shelterId: claim.shelterId, requestId: claim.requestId })) as
    | RequestRow
    | undefined;
  const now = ctx.now();
  const sku = skuOf(claim.category, claim.size);
  const ops: TxOp[] = [
    {
      kind: 'update',
      table: 'Claims',
      key: { claimId },
      conds: [
        { attr: 'status', op: '=', value: 'CLAIMED' },
        { attr: 'expiresAt', op: '<=', value: now },
      ],
      set: {
        status: 'RELEASED',
        releaseReason: 'EXPIRED',
        releasedAt: now,
        updatedAt: now,
        qtyForRequest: 0,
      },
    },
    {
      kind: 'update',
      table: 'Stock',
      key: { pointId: claim.pointId, sku },
      conds: [{ attr: 'reserved', op: '>=', value: claim.qty }],
      add: { reserved: -claim.qty, available: claim.qty, version: 1 },
      set: { updatedAt: now },
    },
    {
      kind: 'put',
      table: 'Events',
      item: eventItem(now, `CLM#${claimId}`, 'RELEASED', 'system', {
        claimId,
        requestId: claim.requestId,
        pointId: claim.pointId,
        qty: claim.qty,
        meta: 'EXPIRED',
      }),
    },
  ];
  if (req) {
    const add: Record<string, number> = { committed: -claim.qty, version: 1 };
    if (req.status === 'OPEN') add.remaining = claim.qty;
    ops.push({
      kind: 'update',
      table: 'Requests',
      key: { shelterId: claim.shelterId, requestId: claim.requestId },
      conds: [{ attr: 'committed', op: '>=', value: claim.qty }],
      add,
      set: { updatedAt: now },
    });
  }
  try {
    await ctx.store.transact(ops);
    return true;
  } catch (err) {
    if (err instanceof TxCanceledError) return false;
    throw err;
  }
}

export async function releaseExpiredClaims(ctx: DomainCtx): Promise<{ released: string[] }> {
  const now = ctx.now();
  const claims = (await ctx.store.all('Claims')) as ClaimRow[];
  const expired = claims.filter((c) => c.status === 'CLAIMED' && c.expiresAt <= now).sort((a, b) => a.expiresAt - b.expiresAt);
  const released: string[] = [];
  for (const c of expired) {
    if (await releaseExpiredOne(ctx, c.claimId)) released.push(c.claimId);
  }
  if (released.length > 0) {
    // Keep the request's derived status honest after stock/need return.
    const touched = new Set(expired.map((c) => `${c.shelterId}|${c.requestId}`));
    for (const t of touched) {
      const [shelterId, requestId] = t.split('|');
      await settleRequestStatus(ctx.store, shelterId, requestId, now);
    }
  }
  return { released };
}

/** Attach a volunteer's unassigned surplus (from a cut request) to another open request. */
export async function rerouteSurplus(
  ctx: DomainCtx,
  actor: UserRow,
  input: { claimId: string; shelterId: string; requestId: string },
): Promise<ClaimRow> {
  const claim = await mustGetClaim(ctx.store, input.claimId);
  if (actor.role !== 'volunteer' || claim.volunteerId !== actor.userId) {
    throw new AppError(403, 'FORBIDDEN', 'Only the volunteer carrying this pickup can reassign it');
  }
  if (claim.status !== 'COLLECTED' || claim.qtyForRequest > 0 || claim.surplus < 1) {
    throw new AppError(409, 'NOT_SURPLUS', 'This pickup has no unassigned surplus');
  }
  const target = (await ctx.store.get('Requests', { shelterId: input.shelterId, requestId: input.requestId })) as
    | RequestRow
    | undefined;
  if (!target) throw new AppError(404, 'NOT_FOUND', 'That request no longer exists');
  if (target.status !== 'OPEN') throw new AppError(409, 'REQUEST_CLOSED', 'That request is no longer open');
  if (target.remaining < claim.surplus) {
    throw new AppError(409, 'NOT_ENOUGH_NEED', `That shelter only still needs ${target.remaining}`);
  }
  const qty = claim.surplus;
  const now = ctx.now();
  const ops: TxOp[] = [
    {
      kind: 'update',
      table: 'Claims',
      key: { claimId: claim.claimId },
      conds: [
        { attr: 'status', op: '=', value: 'COLLECTED' },
        { attr: 'volunteerId', op: '=', value: actor.userId },
        { attr: 'surplus', op: '=', value: qty },
        { attr: 'qtyForRequest', op: '=', value: 0 },
      ],
      set: {
        shelterId: target.shelterId,
        requestId: target.requestId,
        qtyForRequest: qty,
        surplus: 0,
        updatedAt: now,
      },
    },
    {
      kind: 'update',
      table: 'Requests',
      key: { shelterId: target.shelterId, requestId: target.requestId },
      conds: [
        { attr: 'status', op: '=', value: 'OPEN' },
        { attr: 'remaining', op: '>=', value: qty },
      ],
      add: { remaining: -qty, committed: qty, version: 1 },
      set: { updatedAt: now },
    },
    {
      kind: 'put',
      table: 'Events',
      item: eventItem(now, `CLM#${claim.claimId}`, 'REROUTED', actor.userId, {
        claimId: claim.claimId,
        requestId: target.requestId,
        qty,
        meta: `was for ${claim.requestId}`,
      }),
    },
  ];
  try {
    await ctx.store.transact(ops);
  } catch (err) {
    if (err instanceof TxCanceledError) {
      throw new AppError(409, 'REQUEST_CHANGED', 'That request just changed. Pick another shelter.');
    }
    throw err;
  }
  return (await ctx.store.get('Claims', { claimId: claim.claimId })) as ClaimRow;
}

/** Volunteer brings unassigned surplus back to the collection point it came from. */
export async function returnSurplus(ctx: DomainCtx, actor: UserRow, claimId: string): Promise<ClaimRow> {
  const claim = await mustGetClaim(ctx.store, claimId);
  if (actor.role !== 'volunteer' || claim.volunteerId !== actor.userId) {
    throw new AppError(403, 'FORBIDDEN', 'Only the volunteer carrying this pickup can return it');
  }
  if (claim.status !== 'COLLECTED' || claim.qtyForRequest > 0 || claim.surplus < 1) {
    throw new AppError(409, 'NOT_SURPLUS', 'This pickup has no unassigned surplus to return');
  }
  const qty = claim.surplus;
  const now = ctx.now();
  const sku = skuOf(claim.category, claim.size);
  try {
    await ctx.store.transact([
      {
        kind: 'update',
        table: 'Claims',
        key: { claimId },
        conds: [
          { attr: 'status', op: '=', value: 'COLLECTED' },
          { attr: 'surplus', op: '=', value: qty },
          { attr: 'qtyForRequest', op: '=', value: 0 },
        ],
        set: { status: 'RELEASED', releaseReason: 'RETURNED_TO_POINT', releasedAt: now, updatedAt: now, surplus: 0 },
      },
      {
        kind: 'update',
        table: 'Stock',
        key: { pointId: claim.pointId, sku },
        conds: [{ attr: 'pointId', op: 'exists' }],
        add: { available: qty, version: 1 },
        set: { updatedAt: now },
      },
      {
        kind: 'put',
        table: 'Events',
        item: eventItem(now, `CLM#${claimId}`, 'RETURNED', actor.userId, {
          claimId,
          pointId: claim.pointId,
          qty,
          category: claim.category,
          size: claim.size,
        }),
      },
    ]);
  } catch (err) {
    if (err instanceof TxCanceledError) throw new AppError(409, 'CONFLICT', 'Pickup changed. Please refresh.');
    throw err;
  }
  return (await ctx.store.get('Claims', { claimId })) as ClaimRow;
}

function round5(n: number): number {
  return Math.round(n * 1e5) / 1e5;
}

/**
 * Live location for the pickup the volunteer is carrying. This is opt-in from the
 * volunteer's browser (watchPosition) and only the receiving shelter can read it back via
 * bootstrap. Location writes never touch updatedAt or the activity feed; they add a
 * `LOCATION` event row so the Lambda SSE stream wakes up on a new row.
 */
export async function updateVolunteerLocation(
  ctx: DomainCtx,
  actor: UserRow,
  claimId: string,
  input: { sharing: boolean; lat?: number; lng?: number; accuracyM?: number },
): Promise<ClaimRow> {
  const claim = await mustGetClaim(ctx.store, claimId);
  if (actor.role !== 'volunteer' || claim.volunteerId !== actor.userId) {
    throw new AppError(403, 'FORBIDDEN', 'Only the volunteer carrying this pickup can share its location');
  }
  if (!activeClaimStatus(claim.status)) {
    throw new AppError(409, 'NOT_TRACKABLE', 'Live location can only be shared while the pickup is active');
  }
  const now = ctx.now();
  let set: Record<string, unknown>;
  if (input.sharing) {
    const lat = Number(input.lat);
    const lng = Number(input.lng);
    const accuracyM = Number(input.accuracyM ?? 0);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new AppError(400, 'BAD_LOCATION', 'A valid latitude and longitude are required');
    }
    if (!Number.isFinite(accuracyM) || accuracyM < 0 || accuracyM > 100_000) {
      throw new AppError(400, 'BAD_LOCATION', 'Accuracy must be between 0 and 100,000 metres');
    }
    set = {
      volunteerLat: round5(lat),
      volunteerLng: round5(lng),
      locationAccuracyM: Math.round(accuracyM),
      locationAt: now,
    };
  } else {
    set = { volunteerLat: null, volunteerLng: null, locationAccuracyM: null, locationAt: null };
  }

  const ops: TxOp[] = [
    {
      kind: 'update',
      table: 'Claims',
      key: { claimId },
      conds: [
        { attr: 'status', op: '=', value: claim.status },
        { attr: 'volunteerId', op: '=', value: actor.userId },
      ],
      set,
    },
    {
      kind: 'put',
      table: 'Events',
      item: eventItem(now, `CLM#${claimId}`, 'LOCATION', actor.userId, {
        claimId,
        requestId: claim.requestId,
        ...(input.sharing ? { meta: 'sharing' } : {}),
      }),
    },
  ];
  try {
    await ctx.store.transact(ops);
  } catch (err) {
    if (err instanceof TxCanceledError) {
      throw new AppError(409, 'NOT_TRACKABLE', 'This pickup is no longer active, so location sharing stopped');
    }
    throw err;
  }
  return (await ctx.store.get('Claims', { claimId })) as ClaimRow;
}

export function isActiveClaim(c: Pick<ClaimRow, 'status'>): boolean {
  return activeClaimStatus(c.status);
}
