/**
 * Road routing for the live map. The client asks our own API for a route; this module
 * forwards to a public OSRM server (configurable with OSRM_URL, e.g. your own container)
 * and caches the result in the warm instance. If OSRM is slow or unreachable we return a
 * straight line with a 20 km/h estimate and tag it `straight-line`, so the map never breaks.
 *
 * Public OSRM demo server usage policy is light, one-off use; the cache and the one route
 * per active pickup keep us well inside it. Set ROUTING=off to disable outbound calls.
 */
import { haversineKm } from './domain/geo.js';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface RoadRoute {
  /** 'osrm' = real driving geometry; 'straight-line' = local fallback. */
  source: 'osrm' | 'straight-line';
  distanceM: number;
  durationS: number;
  /** [lat, lng] pairs, ready for Leaflet. */
  path: [number, number][];
}

const OSRM_TIMEOUT_MS = 4000;
const OSRM_TTL_MS = 6 * 60 * 60_000;
const FALLBACK_TTL_MS = 15_000;
const MAX_CACHE = 150;
const MAX_POINTS = 1200;

const cache = new Map<string, { at: number; route: RoadRoute }>();

/** 4 decimal places is ~11 m — plenty for caching, but keeps nearby requests distinct. */
function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

export function straightLineRoute(from: LatLng, to: LatLng): RoadRoute {
  const km = haversineKm(from.lat, from.lng, to.lat, to.lng);
  const distanceM = Math.round(km * 1000);
  return {
    source: 'straight-line',
    distanceM,
    durationS: Math.max(60, Math.round((km / 20) * 3600)),
    path: [
      [round4(from.lat), round4(from.lng)],
      [round4(to.lat), round4(to.lng)],
    ],
  };
}

function osrmBase(): string {
  return (process.env.OSRM_URL ?? 'https://router.project-osrm.org').replace(/\/+$/, '');
}

function thin(path: [number, number][]): [number, number][] {
  if (path.length <= MAX_POINTS) return path;
  const step = Math.ceil(path.length / MAX_POINTS);
  const out: [number, number][] = [];
  for (let i = 0; i < path.length; i += step) out.push(path[i]!);
  const last = path[path.length - 1]!;
  if (out[out.length - 1]![0] !== last[0] || out[out.length - 1]![1] !== last[1]) out.push(last);
  return out;
}

async function fetchOsrm(from: LatLng, to: LatLng): Promise<RoadRoute | null> {
  if (process.env.ROUTING === 'off') return null;
  const url =
    `${osrmBase()}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}` +
    '?overview=full&geometries=geojson&steps=false&alternatives=false';
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'BlanketRun/1.0 (hackathon demo; route preview)' },
      signal: AbortSignal.timeout(OSRM_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    const route = data?.code === 'Ok' ? data?.routes?.[0] : null;
    const coords: unknown = route?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) return null;
    if (!Number.isFinite(route.distance) || !Number.isFinite(route.duration)) return null;
    const path: [number, number][] = [];
    for (const c of coords) {
      if (!Array.isArray(c) || c.length < 2) continue;
      const lng = Number(c[0]);
      const lat = Number(c[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      path.push([Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5]);
    }
    if (path.length < 2) return null;
    return {
      source: 'osrm',
      distanceM: Math.round(route.distance),
      durationS: Math.round(route.duration),
      path: thin(path),
    };
  } catch {
    return null;
  }
}

export async function fetchRoadRoute(from: LatLng, to: LatLng): Promise<RoadRoute> {
  const key = `${round4(from.lat)},${round4(from.lng)};${round4(to.lat)},${round4(to.lng)}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < (hit.route.source === 'osrm' ? OSRM_TTL_MS : FALLBACK_TTL_MS)) return hit.route;

  const route = (await fetchOsrm(from, to)) ?? straightLineRoute(from, to);
  if (cache.size >= MAX_CACHE) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  cache.set(key, { at: now, route });
  return route;
}
