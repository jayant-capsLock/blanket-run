import type { Bootstrap } from '../types';

export interface ViewProps {
  data: Bootstrap;
  userId: string;
  clock: number;
  refresh: () => Promise<void>;
  notify: (message: string, tone?: 'info' | 'good' | 'warn' | 'bad') => void;
  goTab: (tab: string) => void;
}
