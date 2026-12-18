/* Shared route bits for the volunteer card/sheet and the shelter's "on the way" cards. */
import { formatMinutes } from '../format';
import {
  formatRouteDistance,
  routeMinutes,
  useRoadRoute,
  type GeoFix,
  type MapEndpoint,
} from '../route';
import type { Bootstrap, ClaimDTO } from '../types';
import { RouteMap } from './RouteMap';
import { Icon } from './ui';

export interface ClaimRouteInfo {
  from: MapEndpoint;
  to: MapEndpoint;
  pointName: string;
  pointArea: string;
  neededBy?: number;
}

export function routeForClaim(c: ClaimDTO, data: Pick<Bootstrap, 'points' | 'requests'>): ClaimRouteInfo | null {
  const point = data.points.find((p) => p.pointId === c.pointId);
  const req = data.requests.find((r) => r.shelterId === c.shelterId && r.requestId === c.requestId);
  if (!point || !req) return null;
  return {
    from: { lat: point.lat, lng: point.lng, label: point.name },
    to: { lat: req.lat, lng: req.lng, label: c.shelterName },
    pointName: point.name,
    pointArea: point.area,
    neededBy: req.neededBy,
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
 * A map card for one pickup: real tiles + road route, distance/ETA, and an optional live
 * GPS dot. Pass `onClick` to make it open the full sheet; without it, it is display-only.
 */
export function ClaimRoutePreview({
  info,
  userId,
  progress,
  fix = null,
  fixLabel,
  onClick,
  height = 172,
  liveLabel,
  ariaLabel,
}: {
  info: ClaimRouteInfo;
  userId: string;
  /** 0–1 status fallback when there is no live GPS fix. */
  progress: number;
  fix?: GeoFix | null;
  /** Live-pin label when someone else's map is viewing the volunteer (e.g. "Aarav · live"). */
  fixLabel?: string;
  onClick?: () => void;
  height?: number;
  liveLabel?: string;
  ariaLabel?: string;
}) {
  const { route, loading } = useRoadRoute(userId, info.from, info.to);
  const body = (
    <>
      <RouteMap from={info.from} to={info.to} route={route} progress={progress} fix={fix} fixLabel={fixLabel} height={height} />
      <span className="route-foot">
        <Icon name={fix ? 'locate' : 'nav'} size={16} />
        <span>
          <b>{formatRouteDistance(route.distanceM)}</b> {routeKind(route, loading)} · {routeEta(route)}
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
      aria-label={ariaLabel ?? `View your route from ${info.from.label} to ${info.to.label}`}
    >
      {body}
    </div>
  );
}
