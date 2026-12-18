import assert from 'node:assert/strict';
import test from 'node:test';
import { DynamoStore } from '../store/dynamo.js';
import { TxCanceledError, type TxOp } from '../store.js';

/**
 * Unit tests for DynamoStore's transaction retry behavior, using a fake document client so
 * we can reproduce the cancellation shapes DynamoDB returns under concurrent writes.
 */
function fakeDoc(responses: Array<() => any>) {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    async send() {
      const next = responses[Math.min(calls, responses.length - 1)];
      calls++;
      return next();
    },
  };
}

function cancellation(reasons: any[]) {
  return Object.assign(new Error('Transaction canceled'), {
    name: 'TransactionCanceledException',
    CancellationReasons: reasons,
  });
}

const putEvent: TxOp = {
  kind: 'put',
  table: 'Events',
  item: { scopeId: 'global', eventId: 'evt_1', time: 1, change: 'TEST', actor: 'u' },
};

test('DynamoStore retries a transaction cancelled by TransactionConflict', async () => {
  let attempts = 0;
  const doc = fakeDoc([
    () => {
      attempts++;
      throw cancellation([{ Code: 'TransactionConflict' }]);
    },
    () => {
      attempts++;
      return {};
    },
  ]);
  const store = new DynamoStore({ documentClient: doc as any });
  await store.transact([putEvent]);
  assert.equal(attempts, 2);
});

test('DynamoStore does not retry a real ConditionalCheckFailed cancellation', async () => {
  let attempts = 0;
  const doc = fakeDoc([
    () => {
      attempts++;
      throw cancellation([{ Code: 'ConditionalCheckFailed', Item: { mine: { BOOL: true } } }]);
    },
  ]);
  const store = new DynamoStore({ documentClient: doc as any });
  await assert.rejects(
    () => store.transact([putEvent]),
    (err: any) => {
      assert.ok(err instanceof TxCanceledError);
      assert.equal(err.reasons[0].code, 'ConditionalCheckFailed');
      assert.deepEqual(err.reasons[0].item, { mine: { BOOL: true } });
      return true;
    },
  );
  assert.equal(attempts, 1);
});
