// Creates the seven Blanket Run tables (idempotent). The CDK stack creates the same tables
// when you deploy with `npm --prefix infra run deploy`; this script is for DynamoDB Local
// and for anyone running the server without CDK.
//
//   Local:  $env:DYNAMODB_ENDPOINT="http://localhost:8000"; $env:AWS_REGION="ap-south-1";
//           $env:AWS_ACCESS_KEY_ID="local"; $env:AWS_SECRET_ACCESS_KEY="local";
//           npx --prefix server tsx server/scripts/create-tables.ts
//   AWS:    aws credentials configured, then the same command without DYNAMODB_ENDPOINT.
import { DynamoDBClient, CreateTableCommand, DescribeTableCommand, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { TABLE_KEYS, type TableName } from '../src/store.js';

const prefix = process.env.TABLE_PREFIX ?? 'BlanketRun_';
const endpoint = process.env.DYNAMODB_ENDPOINT;
const client = new DynamoDBClient({
  region: process.env.AWS_REGION ?? 'ap-south-1',
  ...(endpoint ? { endpoint } : {}),
});

for (const [name, keys] of Object.entries(TABLE_KEYS) as [TableName, { pk: string; sk?: string }][]) {
  const tableName = `${prefix}${name}`;
  try {
    await client.send(new DescribeTableCommand({ TableName: tableName }));
    console.log(`exists  ${tableName}`);
    continue;
  } catch (err: any) {
    if (err?.name !== 'ResourceNotFoundException') throw err;
  }
  await client.send(
    new CreateTableCommand({
      TableName: tableName,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [
        { AttributeName: keys.pk, AttributeType: 'S' },
        ...(keys.sk ? [{ AttributeName: keys.sk, AttributeType: 'S' }] : []),
      ],
      KeySchema: [
        { AttributeName: keys.pk, KeyType: 'HASH' },
        ...(keys.sk ? [{ AttributeName: keys.sk, KeyType: 'RANGE' }] : []),
      ],
    }),
  );
  await waitUntilTableExists({ client, maxWaitTime: 60 }, { TableName: tableName });
  console.log(`created ${tableName}`);
}
console.log(`ready: 7 tables with prefix "${prefix}"${endpoint ? ` at ${endpoint}` : ''}`);
