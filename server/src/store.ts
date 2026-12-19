import type { Row } from './types.js';

export type TableName = 'Points' | 'Stock' | 'Requests' | 'Claims' | 'Users' | 'Events' | 'Sessions';

export const TABLE_KEYS: Record<TableName, { pk: string; sk?: string }> = {
  Points: { pk: 'pointId' },
  Stock: { pk: 'pointId', sk: 'sku' },
  Requests: { pk: 'shelterId', sk: 'requestId' },
  Claims: { pk: 'claimId' },
  Users: { pk: 'userId' },
  Events: { pk: 'scopeId', sk: 'eventId' },
  Sessions: { pk: 'sessionId' },
};

export type CondOp = '=' | '<>' | '<' | '<=' | '>' | '>=' | 'exists' | 'notExists';

export interface Cond {
  attr: string;
  op: CondOp;
  value?: string | number | boolean;
}

export interface PutOp {
  kind: 'put';
  table: TableName;
  item: Row;
  conds?: Cond[];
}

export interface UpdateOp {
  kind: 'update';
  table: TableName;
  key: Row; // primary key attributes
  set?: Row;
  add?: Record<string, number>;
  conds?: Cond[];
}

export interface DeleteOp {
  kind: 'delete';
  table: TableName;
  key: Row;
  conds?: Cond[];
}

export type TxOp = PutOp | UpdateOp | DeleteOp;

export interface CancelReason {
  index: number;
  code: 'ConditionalCheckFailed' | 'None';
  item?: Row;
}

export class TxCanceledError extends Error {
  reasons: CancelReason[];
  constructor(reasons: CancelReason[]) {
    super('TransactionCanceled: ' + reasons.map((r) => `${r.index}:${r.code}`).join(', '));
    this.name = 'TransactionCanceledException';
    this.reasons = reasons;
  }
}

export function keyAttrs(table: TableName): string[] {
  const k = TABLE_KEYS[table];
  return k.sk ? [k.pk, k.sk] : [k.pk];
}

export function keyOf(table: TableName, row: Row): Row {
  const out: Row = {};
  for (const attr of keyAttrs(table)) out[attr] = row[attr];
  return out;
}

export function keyString(table: TableName, row: Row): string {
  return keyAttrs(table)
    .map((a) => String(row[a]))
    .join('\u0001');
}

export function checkCond(item: Row | undefined, cond: Cond): boolean {
  if (cond.op === 'exists') return !!item && item[cond.attr] !== undefined && item[cond.attr] !== null;
  if (cond.op === 'notExists') return !item || item[cond.attr] === undefined || item[cond.attr] === null;
  if (!item) return false;
  const actual = item[cond.attr];
  if (actual === undefined || actual === null) return false;
  const expected = cond.value as any;
  switch (cond.op) {
    case '=':
      return actual === expected;
    case '<>':
      return actual !== expected;
    case '<':
      return actual < expected;
    case '<=':
      return actual <= expected;
    case '>':
      return actual > expected;
    case '>=':
      return actual >= expected;
    default:
      return false;
  }
}

export interface Store {
  get(table: TableName, key: Row): Promise<Row | undefined>;
  all(table: TableName): Promise<Row[]>;
  transact(ops: TxOp[], clientToken?: string): Promise<void>;
}

/**
 * In-process store with DynamoDB-shaped transactions: every op's conditions are evaluated
 * against the pre-transaction state, and either all writes apply or none do.
 * Because Node runs one transaction at a time to completion, two concurrent claims
 * serialize exactly like DynamoDB's TransactWriteItems.
 */
export class LocalStore implements Store {
  private tables = new Map<TableName, Map<string, Row>>();
  private tokens = new Map<string, string>();

  constructor() {
    for (const t of Object.keys(TABLE_KEYS) as TableName[]) this.tables.set(t, new Map());
  }

  private map(table: TableName): Map<string, Row> {
    const m = this.tables.get(table);
    if (!m) throw new Error(`Unknown table ${table}`);
    return m;
  }

  async get(table: TableName, key: Row): Promise<Row | undefined> {
    const row = this.map(table).get(keyString(table, key));
    return row ? structuredClone(row) : undefined;
  }

  async all(table: TableName): Promise<Row[]> {
    return [...this.map(table).values()].map((r) => structuredClone(r));
  }

  async transact(ops: TxOp[], clientToken?: string): Promise<void> {
    if (clientToken) {
      const fingerprint = JSON.stringify(ops);
      const prev = this.tokens.get(clientToken);
      if (prev !== undefined) {
        if (prev === fingerprint) return;
        throw new Error('IdempotentParameterMismatch: client token reused with different parameters');
      }
    }

    const reasons: CancelReason[] = [];
    const staged: { table: TableName; keyStr: string; next: Row | undefined }[] = [];

    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      const m = this.map(op.table);
      const existing = op.kind === 'put' ? m.get(keyString(op.table, op.item)) : m.get(keyString(op.table, op.key));
      const conds = op.conds ?? [];
      const failed = conds.some((c) => !checkCond(existing, c));
      if (failed) {
        reasons.push({ index: i, code: 'ConditionalCheckFailed', item: existing ? structuredClone(existing) : undefined });
        continue;
      }
      if (op.kind === 'put') {
        staged.push({ table: op.table, keyStr: keyString(op.table, op.item), next: structuredClone(op.item) });
      } else if (op.kind === 'delete') {
        staged.push({ table: op.table, keyStr: keyString(op.table, op.key), next: undefined });
      } else {
        const base: Row = existing ? structuredClone(existing) : structuredClone(op.key);
        if (op.set) Object.assign(base, structuredClone(op.set));
        if (op.add) {
          for (const [k, v] of Object.entries(op.add)) base[k] = (base[k] ?? 0) + v;
        }
        staged.push({ table: op.table, keyStr: keyString(op.table, op.key), next: base });
      }
    }

    if (reasons.length > 0) throw new TxCanceledError(reasons);

    for (const s of staged) {
      const m = this.map(s.table);
      if (s.next === undefined) m.delete(s.keyStr);
      else m.set(s.keyStr, s.next);
    }
    if (clientToken) this.tokens.set(clientToken, JSON.stringify(ops));
  }
}
