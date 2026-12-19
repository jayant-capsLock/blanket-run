/* Shared route bits for the volunteer card/sheet and the shelter's "on the way" cards. */
import { formatMinutes } from '../format';
import {
  formatRouteDistance,
  routeMinutes,
  useRoadRoute,
  type GeoFix,
  type GeoStatus,
  type MapEndpoint,
} from '../route';
import type { Bootstrap, ClaimDTO } from '../types';
import { RouteMap, type RoutePinKind } from './RouteMap';
import { Icon } from './ui';

export interface ClaimRouteInfo {
  from: MapEndpoint;
  to: MapEndpoint;
  /** Which pin to draw at the start / end of the route. */
  fromKind: RoutePinKind;
  toKind: RoutePinKind;
  /** True when the route starts at the volunteer's real GPS position. */
  fromIsYou: boolean;
  pointName: string;
  pointArea: string;
  neededBy?: number;
}

/** Which navigation leg the volunteer is on right now. */
export type VolunteerLeg = 'to-pickup' | 'to-shelter' | 'complete';

export function volunteerLeg(c: ClaimDTO): VolunteerLeg {
  if (c.status === 'CLAIMED') return 'to-pickup';
  if (c.status === 'COLLECTED') return 'to-shelter';
  return 'complete';
}

/**
 * Collection point → shelter route. Used by the shelter's Arrivals cards, which want to see
 * where the pickup is coming from even before the volunteer has collected it.
 */
export function routeForClaim(c: ClaimDTO, data: Pick<Bootstrap, 'points' | 'requests'>): ClaimRouteInfo | null {
  const point = data.points.find((p) => p.pointId === c.pointId);
  const req = data.requests.find((r) => r.shelterId === c.shelterId && r.requestId === c.requestId);
  if (!point || !req) return null;
  return {
    from: { lat: point.lat, lng: point.lng, label: point.name },
    to: { lat: req.lat, lng: req.lng, label: c.shelterName },
    fromKind: 'pickup',
    toKind: 'shelter',
    fromIsYou: false,
    pointName: point.name,
    pointArea: point.area,
    neededBy: req.neededBy,
  };
}

/** ~110 m grid for the GPS route origin: keeps road-route calls light while the volunteer moves. */
function routeOriginCoord(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * The volunteer's current navigation leg, always starting from their real GPS fix:
 *  - CLAIMED: volunteer's position → collection point
 *  - COLLECTED: volunteer's position → shelter
 *  - DELIVERED (complete): pickup → shelter reference map with no GPS required
 * Returns null while an active leg needs the volunteer's position and there is no fix yet.
 * Nothing here invents a position: without a real browser fix the UI asks for location instead.
 */
export function volunteerRouteForClaim(
  c: ClaimDTO,
  data: Pick<Bootstrap, 'points' | 'requests'>,
  fix: GeoFix | null,
): ClaimRouteInfo | null {
  const point = data.points.find((p) => p.pointId === c.pointId);
  const req = data.requests.find((r) => r.shelterId === c.shelterId && r.requestId === c.requestId);
  if (!point || !req) return null;
  const pointEp: MapEndpoint = { lat: point.lat, lng: point.lng, label: point.name };
  const shelterEp: MapEndpoint = { lat: req.lat, lng: req.lng, label: c.shelterName };
  const base = {
    pointName: point.name,
    pointArea: point.area,
    neededBy: req.neededBy,
  };
  const leg = volunteerLeg(c);

  if (leg === 'to-pickup') {
    if (!fix) return null;
    return {
      ...base,
      from: { lat: routeOriginCoord(fix.lat), lng: routeOriginCoord(fix.lng), label: 'You' },
      to: pointEp,
      fromKind: 'you',
      toKind: 'pickup',
      fromIsYou: true,
    };
  }

  if (leg === 'to-shelter') {
    if (!fix) return null;
    return {
      ...base,
      from: { lat: routeOriginCoord(fix.lat), lng: routeOriginCoord(fix.lng), label: 'You' },
      to: shelterEp,
      fromKind: 'you',
      toKind: 'shelter',
      fromIsYou: true,
    };
  }

  return {
    ...base,
    from: pointEp,
    to: shelterEp,
    fromKind: 'pickup',
    toKind: 'shelter',
    fromIsYou: false,
  };
}

export function routeKind(route: { source: 'osrm' | 'straight-line' }, loading: boolean): string {
  if (loading) return 'straight-line…';
  return route.source === 'osrm' ? 'by road' : 'straight-line';
}

export function routeEta(route: { durationS: number }): string {
  return `about ${formatMinutes(routeMinutes(route.durationS))}`;
}

/**
 * A map card for one route: real tiles + road route, distance/ETA, and an optional live
 * GPS dot. Pass `onClick` to make it open the full sheet; without it, it is display-only.
 */
export function ClaimRoutePreview({
  info,
  progress,
  fix = null,
  fixLabel,
  onClick,
  height = 172,
  liveLabel,
  ariaLabel,
  stepLabel,
}: {
  info: ClaimRouteInfo;
  /** 0–1 status fallback when there is no live GPS fix. */
  progress: number;
  fix?: GeoFix | null;
  /** Live-pin label when someone else's map is viewing the volunteer (e.g. "Aarav · live"). */
  fixLabel?: string;
  onClick?: () => void;
  height?: number;
  liveLabel?: string;
  ariaLabel?: string;
  /** Optional heading above the map, e.g. "Step 1 · From your location to the pickup point". */
  stepLabel?: string;
}) {
  const { route, loading } = useRoadRoute(info.from, info.to);
  const body = (
    <>
      {stepLabel ? <span className="route-step">{stepLabel}</span> : null}
      <RouteMap
        from={info.from}
        to={info.to}
        route={route}
        progress={progress}
        fix={fix}
        fixLabel={fixLabel}
        fromKind={info.fromKind}
        toKind={info.toKind}
        height={height}
      />
      <span className="route-foot">
        <Icon name={fix && !info.fromIsYou ? 'locate' : 'nav'} size={16} />
        <span>
          <b>{formatRouteDistance(route.distanceM)}</b> {routeKind(route, loading)} · {routeEta(route)}
          {info.fromIsYou ? ` to ${info.to.label}` : ''}
          {liveLabel ? ` · ${liveLabel}` : ''}
        </span>
        {onClick ? <Icon name="chevron" size={16} className="chev" /> : null}
      </span>
    </>
  );

  if (!onClick) {
    return <div className="route-card static">{body}</div>;
  }
  return (
    <div
      role="button"
      tabIndex={0}
      className="route-card"
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      aria-label={
        ariaLabel ??
        (info.fromIsYou
          ? `View your route from your location to ${info.to.label}`
          : `View the route from ${info.from.label} to ${info.to.label}`)
      }
    >
      {body}
    </div>
  );
}

/**
 * Honest placeholder when a volunteer leg needs their position and the browser has not
 * supplied a real GPS fix yet (waiting for permission, denied, or unavailable).
 */
export function RouteLocationPrompt({
  status,
  leg,
  target,
  onRetry,
}: {
  status: GeoStatus;
  leg: 'to-pickup' | 'to-shelter';
  target: string;
  onRetry: () => void;
}) {
  const requesting = status === 'requesting' || status === 'off';
  const title = leg === 'to-pickup' ? 'Route from your location to the pickup point' : 'Route from your location to the shelter';
  const body = requesting
    ? `Finding your location to draw the road route to ${target}…`
    : status === 'denied'
      ? `Location permission is blocked. Allow location for this site in your browser, then tap Try again to get the road route from where you are to ${target}.`
      : `No GPS position came back from this device. Tap Try again to get the road route from where you are to ${target}.`;
  return (
    <div className="route-ask" role="group" aria-label={title}>
      <span className="route-ask-ic" aria-hidden="true">
        <Icon name="locate" size={18} />
      </span>
      <div className="route-ask-copy">
        <b>{title}</b>
        <span role="status">{body}</span>
      </div>
      {requesting ? (
        <span className="route-ask-busy" aria-hidden="true">
          <span className="pb-spin dark" />
        </span>
      ) : (
        <button type="button" className="btn outline sm" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
