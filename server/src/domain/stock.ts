import { TxCanceledError, type TxOp } from '../store.js';
import { skuOf, type Category, type Size, type StockRow, type UserRow } from '../types.js';
import type { DomainCtx } from './context.js';
import { AppError, eventItem } from './util.js';

/** A collection-point keeper logs newly arrived stock. */
export async function addStock(
  ctx: DomainCtx,
  actor: UserRow,
  input: { pointId: string; category: Category; size: Size; qty: number },
): Promise<StockRow> {
  if (actor.role !== 'keeper') throw new AppError(403, 'FORBIDDEN', 'Only collection-point keepers can log stock');
  if (actor.pointId !== input.pointId) {
    throw new AppError(403, 'FORBIDDEN', 'You can only log stock at your own collection point');
  }
  const qty = Math.floor(Number(input.qty));
  if (!Number.isFinite(qty) || qty < 1 || qty > 300) {
    throw new AppError(400, 'BAD_QTY', 'Quantity must be between 1 and 300');
  }
  if (!['BLANKET', 'JACKET', 'CAP', 'SOCKS'].includes(input.category) || !['adult', 'child', 'free'].includes(input.size)) {
    throw new AppError(400, 'BAD_ITEM', 'Unknown item type or size');
  }
  const sku = skuOf(input.category, input.size);
  const key = { pointId: input.pointId, sku };
  const now = ctx.now();

  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = (await ctx.store.get('Stock', key)) as StockRow | undefined;
    const ops: TxOp[] = [];
    if (existing) {
      ops.push({
        kind: 'update',
        table: 'Stock',
        key,
        add: { available: qty, version: 1 },
        set: { updatedAt: now },
      });
    } else {
      const row: StockRow = {
        pointId: input.pointId,
        sku,
        category: input.category,
        size: input.size,
        available: qty,
        reserved: 0,
        version: 0,
        updatedAt: now,
      };
      ops.push({ kind: 'put', table: 'Stock', item: row, conds: [{ attr: 'sku', op: 'notExists' }] });
    }
    ops.push({
      kind: 'put',
      table: 'Events',
      item: eventItem(now, `POINT#${input.pointId}`, 'STOCK_ADDED', actor.userId, {
        pointId: input.pointId,
        qty,
        category: input.category,
        size: input.size,
      }),
    });
    try {
      await ctx.store.transact(ops);
      return (await ctx.store.get('Stock', key)) as StockRow;
    } catch (err) {
      if (err instanceof TxCanceledError && attempt < 2) continue;
      throw err;
    }
  }
  throw new AppError(409, 'BUSY', 'Could not log stock right now. Please try again.');
}
