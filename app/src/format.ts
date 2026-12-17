import type { Category, Size } from './types';

export const ITEM_OPTIONS: { category: Category; size: Size; label: string; short: string }[] = [
  { category: 'BLANKET', size: 'adult', label: 'Blankets — adult', short: 'Adult blankets' },
  { category: 'BLANKET', size: 'child', label: 'Blankets — child', short: 'Child blankets' },
  { category: 'JACKET', size: 'adult', label: 'Jackets — adult', short: 'Adult jackets' },
  { category: 'JACKET', size: 'child', label: 'Jackets — child', short: "Children's jackets" },
  { category: 'CAP', size: 'free', label: 'Woollen caps', short: 'Woollen caps' },
  { category: 'SOCKS', size: 'free', label: 'Socks', short: 'Socks' },
];

export function skuOf(category: Category, size: Size): string {
  return `${category}#${size}`;
}

export function itemOption(sku: string) {
  return ITEM_OPTIONS.find((o) => skuOf(o.category, o.size) === sku);
}

const IST = 'Asia/Kolkata';

export function formatClock(ts: number): string {
  try {
    return new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: IST }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleTimeString();
  }
}

const dayKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' });

export function formatNeededBy(ts: number, now: number): string {
  const diff = ts - now;
  const abs = Math.abs(diff);
  const hours = abs / 3_600_000;
  if (diff < 0) return `overdue by ${hours < 1 ? `${Math.max(1, Math.round(abs / 60_000))}m` : `${Math.round(hours)}h`}`;
  if (hours < 1) return `in ${Math.max(1, Math.round(diff / 60_000))} min`;
  const time = formatClock(ts);
  const day = dayKeyFmt.format(new Date(ts));
  if (day === dayKeyFmt.format(new Date(now))) return `by ${time} today`;
  if (day === dayKeyFmt.format(new Date(now + 86_400_000))) return `by ${time} tomorrow`;
  return `by ${new Intl.DateTimeFormat('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: IST }).format(new Date(ts))}`;
}

export function timeAgo(ts: number, now: number): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(sec).padStart(2, '0')}s`;
}

export function formatMinutes(mins: number | null): string {
  if (mins === null) return '—';
  if (mins < 1) return '<1 min';
  if (mins < 60) return `${Math.round(mins)} min`;
  return `${Math.floor(mins / 60)}h ${Math.round(mins % 60)}m`;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** `unit` is the plural noun phrase (e.g. "adult blankets"); this returns "1 adult blanket" or "10 adult blankets". */
export function plural(n: number, unit: string): string {
  const isPlural = unit.endsWith('s');
  if (n === 1) return `1 ${isPlural ? unit.slice(0, -1) : unit}`;
  return `${n} ${isPlural ? unit : `${unit}s`}`;
}
