/* Real-map helpers: road routes from our API (OSRM, cached), route geometry maths for
 * progress/remaining distance, and the opt-in browser geolocation watcher.
 *
 * Nothing here pretends to know where a volunteer is unless the browser has actually
 * granted location and the volunteer has switched sharing on. Without that, progress is a
 * simple function of the claim status.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { client } from './api';
import { haversineKm } from './format';
import type { RoadRoute } from './types';

export interface MapEndpoint {
  lat: number;
  lng: number;
  label: string;
}

export interface GeoFix {
  lat: number;
  lng: number;
  accuracyM: number;
  at: number;
}

export type GeoStatus = 'off' | 'requesting' | 'live' | 'denied' | 'unavailable';

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

export function straightRoute(from: { lat: number; lng: number }, to: { lat: number; lng: number }): RoadRoute {
  const km = haversineKm(from.lat, from.lng, to.lat, to.lng);
  return {
    source: 'straight-line',
    distanceM: Math.round(km * 1000),
    durationS: Math.max(60, Math.round((km / 20) * 3600)),
    path: [
      [round4(from.lat), round4(from.lng)],
      [round4(to.lat), round4(to.lng)],
    ],
  };
}

function routeKey(from: { lat: number; lng: number }, to: { lat: number; lng: number }): string {
  return `${round4(from.lat)},${round4(from.lng)};${round4(to.lat)},${round4(to.lng)}`;
}

const routeCache = new Map<string, Promise<RoadRoute>>();

function loadRoadRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): Promise<RoadRoute> {
  const key = routeKey(from, to);
  const hit = routeCache.get(key);
  if (hit) return hit;
  const pending = client
    .route({ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng })
    .then((res) => res.route)
    .catch(() => straightRoute(from, to));
  routeCache.set(key, pending);
  return pending;
}

/**
 * The straight-line route is available synchronously (so the first paint already has a line
 * and an honest "straight-line" label), then swaps to the OSRM driving route when it lands.
 */
export function useRoadRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  enabled = true,
): { route: RoadRoute; loading: boolean } {
  const key = routeKey(from, to);
  const fallback = useMemo(
    () => straightRoute({ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  const [state, setState] = useState<{ key: string; route: RoadRoute } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadRoadRoute({ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng }).then((route) => {
      if (alive) setState({ key, route });
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  if (!enabled) return { route: fallback, loading: false };
  if (state && state.key === key) return { route: state.route, loading: false };
  return { route: fallback, loading: true };
}

/** Public donor route: same OSRM-backed road geometry, but no account needed. */
export function useDonorRoute(
  from: { lat: number; lng: number } | null,
  to: { lat: number; lng: number } | null,
  pointId: string | null,
): { route: RoadRoute | null; loading: boolean; error: string | null } {
  const key = from && to && pointId ? `${routeKey(from, to)}>${pointId}` : '';
  const [state, setState] = useState<{ key: string; route: RoadRoute | null; error: string | null }>({
    key: '',
    route: null,
    error: null,
  });

  useEffect(() => {
    if (!from || !to || !pointId) {
      setState({ key: '', route: null, error: null });
      return;
    }
    let alive = true;
    setState({ key, route: null, error: null });
    client.donor
      .route({ lat: from.lat, lng: from.lng }, pointId)
      .then((res) => {
        if (alive) setState({ key, route: res.route, error: null });
      })
      .catch((err) => {
        if (!alive) return;
        // Fall back to a straight-line estimate, labelled as such, so the map still helps.
        setState({
          key,
          route: straightRoute(from, to),
          error: err instanceof Error ? err.message : 'Road routing unavailable',
        });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!from || !to || !pointId) return { route: null, loading: false, error: null };
  if (state.key === key) return { route: state.route, loading: false, error: state.error };
  return { route: null, loading: true, error: null };
}

/* ------------------------------ Route geometry ------------------------------ */

export interface PathMetrics {
  cum: number[];
  total: number;
}

const metricsCache = new WeakMap<[number, number][], PathMetrics>();

export function pathMetrics(path: [number, number][]): PathMetrics {
  const hit = metricsCache.get(path);
  if (hit) return hit;
  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    total += haversineKm(a[0], a[1], b[0], b[1]) * 1000;
    cum.push(total);
  }
  const out = { cum, total };
  metricsCache.set(path, out);
  return out;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

function pointAt(path: [number, number][], metrics: PathMetrics, fraction: number): [number, number] {
  if (path.length === 0) return [0, 0];
  if (path.length === 1 || metrics.total <= 0) return path[0]!;
  const f = clamp01(fraction);
  if (f <= 0) return path[0]!;
  if (f >= 1) return path[path.length - 1]!;
  const along = f * metrics.total;
  for (let i = 0; i < path.length - 1; i++) {
    const end = metrics.cum[i + 1]!;
    if (along <= end || i === path.length - 2) {
      const start = metrics.cum[i]!;
      const len = end - start;
      const t = len > 0 ? clamp01((along - start) / len) : 0;
      const a = path[i]!;
      const b = path[i + 1]!;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
  }
  return path[path.length - 1]!;
}

/** Point at a fraction (0–1) along the route, e.g. for a status-only pin when GPS is off. */
export function pointOnPath(path: [number, number][], fraction: number): [number, number] {
  return pointAt(path, pathMetrics(path), fraction);
}

/** Sub-path between two fractions (0–1). Used to paint progress along the road line. */
export function pathSlice(
  path: [number, number][],
  metrics: PathMetrics,
  fromF: number,
  toF: number,
): [number, number][] {
  const a = clamp01(fromF);
  const b = clamp01(toF);
  if (path.length < 2 || b - a < 0.0005) return [];
  const start = pointAt(path, metrics, a);
  const end = pointAt(path, metrics, b);
  const startAlong = a * metrics.total;
  const endAlong = b * metrics.total;
  const out: [number, number][] = [start];
  for (let i = 1; i < path.length - 1; i++) {
    const at = metrics.cum[i]!;
    if (at > startAlong + 0.05 && at < endAlong - 0.05) out.push(path[i]!);
  }
  out.push(end);
  return out;
}

export interface PathPosition {
  fraction: number;
  alongM: number;
  offsetM: number;
  lat: number;
  lng: number;
}

/** Project a real GPS fix onto the route polyline; returns the closest point and its fraction. */
export function nearestOnPath(
  path: [number, number][],
  lat: number,
  lng: number,
  metrics: PathMetrics = pathMetrics(path),
): PathPosition {
  if (path.length === 0) return { fraction: 0, alongM: 0, offsetM: 0, lat, lng };
  if (path.length === 1) {
    return {
      fraction: 0,
      alongM: 0,
      offsetM: haversineKm(lat, lng, path[0]![0], path[0]![1]) * 1000,
      lat: path[0]![0],
      lng: path[0]![1],
    };
  }
  const cos = Math.cos((lat * Math.PI) / 180);
  const px = lng * cos;
  const py = lat;
  let best = { d2: Infinity, i: 0, t: 0, lat, lng };
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const ax = a[1] * cos;
    const ay = a[0];
    const bx = b[1] * cos;
    const by = b[0];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? clamp01(((px - ax) * dx + (py - ay) * dy) / len2) : 0;
    const qx = ax + dx * t;
    const qy = ay + dy * t;
    const d2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (d2 < best.d2) {
      best = { d2, i, t, lat: a[0] + (b[0] - a[0]) * t, lng: a[1] + (b[1] - a[1]) * t };
    }
  }
  const segLen = metrics.cum[best.i + 1]! - metrics.cum[best.i]!;
  const alongM = metrics.cum[best.i]! + segLen * best.t;
  return {
    fraction: metrics.total > 0 ? clamp01(alongM / metrics.total) : 0,
    alongM,
    offsetM: Math.sqrt(best.d2) * 111_320,
    lat: best.lat,
    lng: best.lng,
  };
}

export function formatRouteDistance(meters: number): string {
  const km = meters / 1000;
  if (km < 1) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${Math.round(km * 10) / 10} km`;
}

export function routeMinutes(seconds: number): number {
  return Math.max(1, Math.round(seconds / 60));
}

/* ------------------------------ Live location ------------------------------- */

export function useLiveLocation(active: boolean): { status: GeoStatus; fix: GeoFix | null; retry: () => void } {
  const [status, setStatus] = useState<GeoStatus>('off');
  const [fix, setFix] = useState<GeoFix | null>(null);
  const [nonce, setNonce] = useState(0);
  const retry = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!active) {
      setStatus('off');
      setFix(null);
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unavailable');
      return;
    }
    setStatus('requesting');
    let alive = true;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!alive) return;
        const accuracy = Number(pos.coords.accuracy);
        setFix({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: Number.isFinite(accuracy) ? accuracy : 0,
          at: pos.timestamp || Date.now(),
        });
        setStatus('live');
      },
      (err) => {
        if (!alive) return;
        setFix(null);
        setStatus(err.code === 1 ? 'denied' : 'unavailable');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15_000 },
    );
    return () => {
      alive = false;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [active, nonce]);

  return { status, fix, retry };
}
