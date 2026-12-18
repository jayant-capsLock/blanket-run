import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Row } from '../types.js';
import {
  keyAttrs,
  TxCanceledError,
  type CancelReason,
  type Cond,
  type Store,
  type TableName,
  type TxOp,
} from '../store.js';

/**
 * Real Amazon DynamoDB adapter. Every command in the domain layer becomes a single
 * TransactWriteItems call; conditions compile to DynamoDB ConditionExpressions, and
 * counter updates compile to relative SET expressions evaluated atomically.
 */
export class DynamoStore implements Store {
  private doc: DynamoDBDocumentClient;
  private prefix: string;

  constructor(opts?: { client?: DynamoDBClient; documentClient?: DynamoDBDocumentClient; prefix?: string; endpoint?: string }) {
    // DYNAMODB_ENDPOINT lets you point the same adapter at DynamoDB Local (or any compatible
    // endpoint) for testing: DYNAMODB_ENDPOINT=http://localhost:8000 npm run start:dynamo
    const endpoint = opts?.endpoint ?? process.env.DYNAMODB_ENDPOINT;
    const base =
      opts?.client ??
      new DynamoDBClient({
        region: process.env.AWS_REGION ?? 'ap-south-1',
        ...(endpoint ? { endpoint } : {}),
      });
    this.doc = opts?.documentClient ?? DynamoDBDocumentClient.from(base, { marshallOptions: { removeUndefinedValues: true } });
    this.prefix = opts?.prefix ?? process.env.TABLE_PREFIX ?? 'BlanketRun_';
  }

  private tableName(table: TableName): string {
    return `${this.prefix}${table}`;
  }

  async get(table: TableName, key: Row): Promise<Row | undefined> {
    const Key: Row = {};
    for (const attr of keyAttrs(table)) Key[attr] = key[attr];
    const res = await this.doc.send(new GetCommand({ TableName: this.tableName(table), Key }));
    return res.Item as Row | undefined;
  }

  async all(table: TableName): Promise<Row[]> {
    const items: Row[] = [];
    let ExclusiveStartKey: Row | undefined;
    do {
      const res = await this.doc.send(new ScanCommand({ TableName: this.tableName(table), ExclusiveStartKey }));
      for (const item of res.Items ?? []) items.push(item as Row);
      ExclusiveStartKey = res.LastEvaluatedKey as Row | undefined;
    } while (ExclusiveStartKey);
    return items;
  }

  async transact(ops: TxOp[], clientToken?: string): Promise<void> {
    const keyOf = (table: TableName, key: Row): Row => {
      const out: Row = {};
      for (const attr of keyAttrs(table)) out[attr] = key[attr];
      return out;
    };

    // In TransactWriteItems every item carries its own ConditionExpression,
    // ExpressionAttributeNames and ExpressionAttributeValues. DynamoDB rejects a request
    // with an empty names/values map, so those keys are only set when populated.
    const compileItemExpressions = (conds?: Cond[]) => {
      const names: Record<string, string> = {};
      const values: Record<string, any> = {};
      const addName = (attr: string): string => {
        const existing = Object.keys(names).find((k) => names[k] === attr);
        if (existing) return existing;
        const k = `#n${Object.keys(names).length}`;
        names[k] = attr;
        return k;
      };
      const addValue = (value: any): string => {
        const k = `:v${Object.keys(values).length}`;
        values[k] = value;
        return k;
      };
      let condition: string | undefined;
      if (conds && conds.length > 0) {
        condition = conds
          .map((c) => {
            const n = addName(c.attr);
            if (c.op === 'exists') return `attribute_exists(${n})`;
            if (c.op === 'notExists') return `attribute_not_exists(${n})`;
            return `${n} ${c.op} ${addValue(c.value)}`;
          })
          .join(' AND ');
      }
      return {
        condition,
        names,
        values,
        addName,
        addValue,
        attach(target: Record<string, any>): Record<string, any> {
          if (condition) target.ConditionExpression = condition;
          if (Object.keys(names).length) target.ExpressionAttributeNames = names;
          if (Object.keys(values).length) target.ExpressionAttributeValues = values;
          return target;
        },
      };
    };

    const transactItems = ops.map((op) => {
      const expr = compileItemExpressions(op.conds);
      if (op.kind === 'put') {
        const Put: Record<string, any> = {
          TableName: this.tableName(op.table),
          Item: op.item,
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        };
        return { Put: expr.attach(Put) };
      }
      if (op.kind === 'delete') {
        const Delete: Record<string, any> = {
          TableName: this.tableName(op.table),
          Key: keyOf(op.table, op.key),
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        };
        return { Delete: expr.attach(Delete) };
      }
      const setParts: string[] = [];
      for (const [attr, value] of Object.entries(op.set ?? {})) {
        if (value === undefined) continue;
        setParts.push(`${expr.addName(attr)} = ${expr.addValue(value)}`);
      }
      for (const [attr, delta] of Object.entries(op.add ?? {})) {
        if (delta === 0) continue;
        // Relative update: DynamoDB evaluates the right-hand side atomically against the
        // item as it exists at commit time — this is what makes stock/remaining counters safe.
        const n = expr.addName(attr);
        setParts.push(`${n} = if_not_exists(${n}, ${expr.addValue(0)}) + ${expr.addValue(delta)}`);
      }
      const Update: Record<string, any> = {
        TableName: this.tableName(op.table),
        Key: keyOf(op.table, op.key),
        UpdateExpression: `SET ${setParts.join(', ')}`,
        ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
      };
      return { Update: expr.attach(Update) };
    });

    // Racing TransactWriteItems calls touch the same stock/request/claim items. DynamoDB
    // resolves one and cancels the others; some cancellations carry the retryable
    // TransactionConflict reason instead of ConditionalCheckFailed. Retry those with
    // jittered backoff so the losing call re-reads the committed state and produces a
    // clean, informative conflict (or an idempotent re-read for a double-tap).
    const RETRYABLE_CANCEL_CODES = new Set(['TransactionConflict', 'ThrottlingError', 'ProvisionedThroughputExceeded']);
    const MAX_ATTEMPTS = 6;
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

    for (let attempt = 0; ; attempt++) {
      try {
        await this.doc.send(
          new TransactWriteCommand({
            TransactItems: transactItems as any,
            ...(clientToken ? { ClientRequestToken: clientToken } : {}),
          }),
        );
        return;
      } catch (err: any) {
        const raw: any[] = Array.isArray(err?.CancellationReasons) ? err.CancellationReasons : [];
        const retryableByName = err?.name === 'TransactionConflictException' || err?.name === 'TransactionInProgressException';
        const retryableCancel = err?.name === 'TransactionCanceledException' && raw.some((r) => RETRYABLE_CANCEL_CODES.has(r?.Code));
        if ((retryableByName || retryableCancel) && attempt < MAX_ATTEMPTS - 1) {
          const backoff = Math.min(120, 12 * 2 ** attempt) + Math.floor(Math.random() * 15);
          await sleep(backoff);
          continue;
        }
        if (err?.name === 'TransactionCanceledException') {
          const reasons: CancelReason[] = raw.map((r: any, index: number) => ({
            index,
            code: r?.Code === 'ConditionalCheckFailed' ? 'ConditionalCheckFailed' : 'None',
            item: r?.Item ? (r.Item as Row) : undefined,
          }));
          throw new TxCanceledError(reasons);
        }
        throw err;
      }
    }
  }
}

// Re-export for callers that just want a plain put outside a transaction (seed scripts).
export async function putItem(doc: DynamoDBDocumentClient, table: string, item: Row): Promise<void> {
  await doc.send(new PutCommand({ TableName: table, Item: item }));
}
