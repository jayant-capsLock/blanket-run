import type { Store } from '../store.js';

export interface DomainCtx {
  store: Store;
  now: () => number;
  /** How long a volunteer has to collect a claimed pickup before the lease lapses. */
  leaseMs: number;
}
