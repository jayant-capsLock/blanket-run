import type { Bootstrap } from '../types';

export interface ViewProps {
  data: Bootstrap;
  userId: string;
  clock: number;
  refresh: () => Promise<void>;
  notify: (message: string, tone?: 'info' | 'good' | 'warn' | 'bad') => void;
  /** Switch main tab; optionally focus a volunteer claim's route sheet (used right after claiming). */
  goTab: (tab: string, focusClaimId?: string) => void;
  /** Set by App after a claim so My claims opens that pickup's route sheet once. */
  routeFocusId?: string | null;
}
