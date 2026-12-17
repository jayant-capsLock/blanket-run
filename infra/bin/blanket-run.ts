#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { BlanketRunStack } from '../lib/blanket-run-stack.js';

const app = new cdk.App();

new BlanketRunStack(app, 'BlanketRunStack', {
  description: 'Blanket Run — conflict-safe winter donation pickups (Winter Hacks 2026 demo)',
  // Resolved from the credentials/region configured for the CDK CLI. Falls back to Mumbai
  // (ap-south-1) so the demo runs close to its Delhi users.
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'ap-south-1',
  },
});

app.synth();
