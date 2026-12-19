import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import type { Construct } from 'constructs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * Blanket Run on AWS:
 *
 *   Browser ──► Lambda Function URL (RESPONSE_STREAM)
 *                 ├─ /            serves the built React app (same origin, no CORS)
 *                 ├─ /api/*       JSON API
 *                 └─ /api/events  SSE stream that watches the Events table
 *                       │
 *                       ▼
 *             7 Amazon DynamoDB tables (on-demand)
 *               Points, Stock, Requests, Claims, Users, Sessions, Events
 *
 *   EventBridge rule (every minute) ──► same Lambda: releases expired claim leases
 *
 * Every claim, edit and lifecycle step is a single DynamoDB TransactWriteItems call in the
 * application code, so "stock + request + claim + audit event" commit together or not at all.
 */
export class BlanketRunStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Must match the default TABLE_PREFIX in server/src/store/dynamo.ts.
    const prefix = 'BlanketRun_';

    const tableDefs: { name: string; pk: string; sk?: string; ttl?: string }[] = [
      { name: 'Points', pk: 'pointId' },
      { name: 'Stock', pk: 'pointId', sk: 'sku' },
      { name: 'Requests', pk: 'shelterId', sk: 'requestId' },
      { name: 'Claims', pk: 'claimId' },
      { name: 'Users', pk: 'userId' },
      // Opaque sessions: pk = sha256(bearer token); expiresAt drives 30-day sign-in lifetime.
      { name: 'Sessions', pk: 'sessionId', ttl: 'expiresAt' },
      { name: 'Events', pk: 'scopeId', sk: 'eventId' },
    ];

    const tables: Record<string, dynamodb.Table> = {};
    for (const def of tableDefs) {
      const table = new dynamodb.Table(this, `${def.name}Table`, {
        tableName: `${prefix}${def.name}`,
        partitionKey: { name: def.pk, type: dynamodb.AttributeType.STRING },
        ...(def.sk ? { sortKey: { name: def.sk, type: dynamodb.AttributeType.STRING } } : {}),
        billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
        // Hackathon demo data only: tear everything down cleanly with `cdk destroy`.
        removalPolicy: cdk.RemovalPolicy.DESTROY,
        deletionProtection: false,
        pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: false },
        ...(def.ttl ? { timeToLiveAttribute: def.ttl } : {}),
      });
      tables[def.name] = table;
    }

    const api = new lambda.Function(this, 'ApiFunction', {
      functionName: 'blanket-run-api',
      description: 'Blanket Run API + web app (DynamoDB-backed, SSE live updates)',
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'index.handler',
      // Built by `npm run build:lambda`: bundled handler + ./web with the built React app.
      code: lambda.Code.fromAsset(path.join(HERE, '..', 'lambda-dist')),
      memorySize: 256,
      // SSE streams live up to ~8 minutes; the handler closes them gracefully before the limit.
      timeout: cdk.Duration.minutes(15),
      environment: {
        STORE: 'dynamo',
        TABLE_PREFIX: prefix,
        WEATHER: 'open-meteo',
        LEASE_MINUTES: '45',
        LOG_REQUESTS: '1',
      },
    });

    for (const table of Object.values(tables)) {
      table.grantReadWriteData(api);
    }

    const url = api.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
    });

    // Expired claim leases (45 min) are released by a sweep. API requests and open SSE streams
    // trigger it too (throttled), but this schedule guarantees it happens even with zero traffic.
    new events.Rule(this, 'LeaseSweepSchedule', {
      description: 'Blanket Run: release expired claim leases every minute',
      schedule: events.Schedule.rate(cdk.Duration.minutes(1)),
      targets: [new targets.LambdaFunction(api)],
    });

    new cdk.CfnOutput(this, 'AppUrl', {
      value: url.url,
      description: 'Open this in a browser — the whole app (UI + API + live events) runs from this one URL',
    });
    new cdk.CfnOutput(this, 'HealthUrl', {
      value: `${url.url}api/health`,
      description: 'API health check (should report mode "dynamo")',
    });
    new cdk.CfnOutput(this, 'FunctionName', { value: api.functionName });
    new cdk.CfnOutput(this, 'TableNames', {
      value: Object.values(tables)
        .map((t) => t.tableName)
        .join(', '),
    });
  }
}
