import type { Store } from '../store.js';
import type { ClaimRow, EventRow, RequestRow } from '../types.js';

export interface Dashboard {
  deliveredTonight: number;
  deliveredTonightByCategory: Record<string, number>;
  confirmedTonight: number;
  medianClaimToDeliveredMinutes: number | null;
  deliveredLifetime: { units: number; pickups: number };
  unmetRequests: number;
  urgentUnmetRequests: number;
  unmetUnits: number;
  activePickups: number;
  claimedNotCollected: number;
  inTransit: number;
  awaitingConfirmation: number;
  confirmedPickups: number;
  releasedPickups: number;
  generatedAt: number;
}

const IST_OFFSET_MS = 330 * 60 * 1000;

export function startOfTodayIST(now: number): number {
  return Math.floor((now + IST_OFFSET_MS) / 86_400_000) * 86_400_000 - IST_OFFSET_MS;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

export async function computeDashboard(store: Store, now: number): Promise<Dashboard> {
  const [requests, claims, events] = await Promise.all([
    store.all('Requests') as Promise<RequestRow[]>,
    store.all('Claims') as Promise<ClaimRow[]>,
    store.all('Events') as Promise<EventRow[]>,
  ]);
  const dayStart = startOfTodayIST(now);

  const deliveredTonightByCategory: Record<string, number> = {};
  let deliveredTonight = 0;
  let confirmedTonight = 0;
  let deliveredLifetimeUnits = 0;
  let deliveredLifetimePickups = 0;

  const claimedAt = new Map<string, number>();
  const deliveredAt = new Map<string, number>();

  for (const ev of events) {
    if (ev.change === 'CLAIMED' && ev.claimId && !claimedAt.has(ev.claimId)) claimedAt.set(ev.claimId, ev.time);
    if (ev.change === 'DELIVERED' && ev.claimId) {
      const first = !deliveredAt.has(ev.claimId);
      if (first) deliveredAt.set(ev.claimId, ev.time);
      if (first) {
        deliveredLifetimePickups += 1;
        deliveredLifetimeUnits += ev.qty ?? 0;
      }
      if (ev.time >= dayStart) {
        deliveredTonight += ev.qty ?? 0;
        const cat = ev.category ?? 'OTHER';
        deliveredTonightByCategory[cat] = (deliveredTonightByCategory[cat] ?? 0) + (ev.qty ?? 0);
      }
    }
    if (ev.change === 'CONFIRMED' && ev.time >= dayStart) confirmedTonight += 1;
  }

  const durations: number[] = [];
  for (const [claimId, dTime] of deliveredAt) {
    const cTime = claimedAt.get(claimId);
    if (cTime !== undefined && dTime >= cTime) durations.push((dTime - cTime) / 60_000);
  }

  const openUnmet = requests.filter((r) => r.status === 'OPEN' && r.remaining > 0);

  let claimedNotCollected = 0;
  let inTransit = 0;
  let awaitingConfirmation = 0;
  let confirmedPickups = 0;
  let releasedPickups = 0;
  for (const c of claims) {
    if (c.status === 'CLAIMED') claimedNotCollected += 1;
    else if (c.status === 'COLLECTED') inTransit += 1;
    else if (c.status === 'DELIVERED') awaitingConfirmation += 1;
    else if (c.status === 'CONFIRMED') confirmedPickups += 1;
    else if (c.status === 'RELEASED') releasedPickups += 1;
  }

  return {
    deliveredTonight,
    deliveredTonightByCategory,
    confirmedTonight,
    medianClaimToDeliveredMinutes: median(durations),
    deliveredLifetime: { units: deliveredLifetimeUnits, pickups: deliveredLifetimePickups },
    unmetRequests: openUnmet.length,
    urgentUnmetRequests: openUnmet.filter((r) => r.urgency === 'urgent').length,
    unmetUnits: openUnmet.reduce((s, r) => s + r.remaining, 0),
    activePickups: claimedNotCollected + inTransit,
    claimedNotCollected,
    inTransit,
    awaitingConfirmation,
    confirmedPickups,
    releasedPickups,
    generatedAt: now,
  };
}
