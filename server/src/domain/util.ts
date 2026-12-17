import { createHash, randomBytes } from 'node:crypto';
import type { EventRow } from '../types.js';

export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class ClaimConflictError extends AppError {
  constructor(
    public stockFailed: boolean,
    public requestFailed: boolean,
    message = 'That pickup was just taken',
  ) {
    super(409, 'CLAIM_CONFLICT', message, { stockFailed, requestFailed });
    this.name = 'ClaimConflictError';
  }
}

export function randomHex(bytes = 4): string {
  return randomBytes(bytes).toString('hex');
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function claimIdForToken(clientToken: string): string {
  // Deterministic id: a retry with the same client token lands on the same primary key,
  // so the conditional put collides instead of claiming twice.
  return `clm_${sha256(clientToken).slice(0, 24)}`;
}

export function eventItem(
  now: number,
  scopeId: string,
  change: string,
  actor: string,
  extra: Partial<EventRow> = {},
): EventRow {
  return {
    scopeId,
    eventId: `${now}#${change}#${randomHex(3)}`,
    time: now,
    actor,
    change,
    ...extra,
  };
}
