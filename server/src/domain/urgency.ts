import type { RequestRow } from '../types.js';
import { clamp } from './geo.js';

export interface ScoreParts {
  cold: number; // out of 40
  gap: number; // out of 25
  wait: number; // out of 20
  urgent: number; // out of 15
  forecastLowC: number;
  weatherSource: 'open-meteo' | 'estimate';
  hoursWaiting: number;
}

export interface ScoredRequest {
  score: number;
  parts: ScoreParts;
}

/**
 * Cold-night urgency score, deliberately simple and shown in the UI:
 *   40% how cold tonight will be   (20°C -> 0, 0°C or below -> full)
 *   25% how big the unmet gap is   (remaining / 20, capped)
 *   20% how long the request waited (hours / 24, capped)
 *   15% whether the shelter marked it urgent
 */
export function urgencyScore(
  req: Pick<RequestRow, 'remaining' | 'urgency' | 'createdAt'>,
  forecastLowC: number,
  weatherSource: 'open-meteo' | 'estimate',
  now: number,
): ScoredRequest {
  const hoursWaiting = Math.max(0, (now - req.createdAt) / 3_600_000);
  const normCold = clamp((20 - forecastLowC) / 20, 0, 1);
  const normGap = clamp(Math.max(0, req.remaining) / 20, 0, 1);
  const normWait = clamp(hoursWaiting / 24, 0, 1);
  const normUrgent = req.urgency === 'urgent' ? 1 : 0;

  const parts: ScoreParts = {
    cold: Math.round(40 * normCold),
    gap: Math.round(25 * normGap),
    wait: Math.round(20 * normWait),
    urgent: Math.round(15 * normUrgent),
    forecastLowC,
    weatherSource,
    hoursWaiting: Math.round(hoursWaiting * 10) / 10,
  };
  const score = Math.min(100, parts.cold + parts.gap + parts.wait + parts.urgent);
  return { score, parts };
}
