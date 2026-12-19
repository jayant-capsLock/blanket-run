/* Real street map (Leaflet + OpenStreetMap tiles) with the road route drawn on top.
 *
 * Why Leaflet instead of a hosted maps SDK: no API key to leak or bill, free tiles, and the
 * same component works locally and behind the Lambda Function URL. Tiles are loaded by the
 * browser; the route geometry comes from our /api/route (OSRM) and is cached there.
 *
 * If tiles cannot load (offline demo), the route, pins and labels still draw over a plain
 * background and a small note says street tiles are unavailable.
 */
import { useEffect, useRef, useState } from 'react';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { RoadRoute } from '../types';
import {
  nearestOnPath,
  pathMetrics,
  pathSlice,
  pointOnPath,
  type GeoFix,
  type MapEndpoint,
} from '../route';

function pinIcon(kind: 'pickup' | 'shelter' | 'you'): L.DivIcon {
  const size = kind === 'you' ? 22 : 26;
  return L.divIcon({
    className: 'map-ico',
    html: `<span class="map-pin ${kind}"></span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

const ICONS = {
  pickup: pinIcon('pickup'),
  shelter: pinIcon('shelter'),
  you: pinIcon('you'),
};

export type RoutePinKind = 'pickup' | 'shelter' | 'you';

export function RouteMap({
  from,
  to,
  route,
  progress = 0,
  fix = null,
  fixLabel = 'You · live',
  fromKind = 'pickup',
  toKind = 'shelter',
  height = 220,
  interactive = false,
  className,
}: {
  from: MapEndpoint;
  to: MapEndpoint;
  route: RoadRoute;
  /** 0–1 fallback used when no live GPS fix is present (CLAIMED 0, COLLECTED 0.5, DELIVERED 1). */
  progress?: number;
  fix?: GeoFix | null;
  /** Label on the live GPS pin; on the volunteer's own map this is "You · live". */
  fixLabel?: string;
  /** Pin drawn at the route start (a collection point, or the volunteer's GPS position). */
  fromKind?: RoutePinKind;
  /** Pin drawn at the route end (a collection point or the shelter). */
  toKind?: RoutePinKind;
  height?: number;
  interactive?: boolean;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayRef = useRef<L.LayerGroup | null>(null);
  const [tilesOffline, setTilesOffline] = useState(false);

  // Create the map once for this instance.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const map = L.map(host, {
      zoomControl: false,
      attributionControl: interactive,
      dragging: interactive,
      touchZoom: interactive,
      scrollWheelZoom: false,
      doubleClickZoom: interactive,
      boxZoom: false,
      keyboard: interactive,
      inertia: interactive,
      minZoom: 3,
    }).setView([from.lat, from.lng], 13);
    if (interactive) map.attributionControl.setPrefix(false);
    mapRef.current = map;

    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);
    let errors = 0;
    tiles.on('tileerror', () => {
      errors += 1;
      if (errors >= 6) setTilesOffline(true);
    });
    tiles.on('tileload', () => setTilesOffline(false));

    overlayRef.current = L.layerGroup().addTo(map);
    const ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    ro.observe(host);
    // The bottom sheet slides in, so re-measure once it has settled.
    const t1 = window.setTimeout(() => map.invalidateSize({ animate: false }), 90);
    const t2 = window.setTimeout(() => map.invalidateSize({ animate: false }), 360);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive]);

  // Draw route, pins and progress.
  useEffect(() => {
    const group = overlayRef.current;
    if (!group) return;
    group.clearLayers();

    const metrics = pathMetrics(route.path);
    const latlngs = route.path.map(([lat, lng]) => L.latLng(lat, lng));
    const hasRoute = latlngs.length > 1;

    let effective = Math.min(1, Math.max(0, progress));
    if (fix && hasRoute) effective = nearestOnPath(route.path, fix.lat, fix.lng, metrics).fraction;

    if (hasRoute) {
      // White casing keeps the route readable on busy street tiles.
      group.addLayer(
        L.polyline(latlngs, {
          color: '#ffffff',
          weight: 9,
          opacity: 0.96,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }),
      );
      group.addLayer(
        L.polyline(latlngs, {
          color: '#9fd6b9',
          weight: 6,
          opacity: 1,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }),
      );
      if (effective > 0.001) {
        const done = pathSlice(route.path, metrics, 0, effective);
        if (done.length > 1) {
          group.addLayer(
            L.polyline(
              done.map(([lat, lng]) => L.latLng(lat, lng)),
              {
                color: '#0b7a43',
                weight: 5.5,
                opacity: 1,
                lineCap: 'round',
                lineJoin: 'round',
                interactive: false,
              },
            ),
          );
        }
      }
    }

    const addMarker = (
      pos: [number, number],
      icon: L.DivIcon,
      tip: string,
      direction: L.Direction,
      offset: [number, number],
      z: number,
    ) => {
      const marker = L.marker(pos, { icon, interactive: false, keyboard: false, zIndexOffset: z });
      marker.bindTooltip(tip, {
        permanent: true,
        direction,
        offset,
        className: 'map-tip',
        opacity: 1,
        interactive: false,
      });
      group.addLayer(marker);
    };

    addMarker([from.lat, from.lng], ICONS[fromKind], from.label, 'top', [0, fromKind === 'you' ? -12 : -14], 300);
    addMarker([to.lat, to.lng], ICONS[toKind], to.label, 'bottom', [0, 16], 320);

    // The standalone live pin is for maps whose route starts at a fixed place (pickup → shelter).
    // When the route itself starts at "You", the from marker above already is the live position.
    if (fix && fromKind !== 'you') {
      const accuracy = Number.isFinite(fix.accuracyM) ? fix.accuracyM : 0;
      if (accuracy >= 5 && accuracy <= 300) {
        group.addLayer(
          L.circle([fix.lat, fix.lng], {
            radius: accuracy,
            color: '#1fae63',
            weight: 1,
            opacity: 0.5,
            fillColor: '#1fae63',
            fillOpacity: 0.1,
            interactive: false,
          }),
        );
      }
      addMarker([fix.lat, fix.lng], ICONS.you, fixLabel, 'top', [0, -12], 400);
    } else if (hasRoute && effective > 0.002 && effective < 0.998) {
      // Status-only progress: no GPS, so this pin says where the claim is in its journey.
      const pos = pointOnPath(route.path, effective);
      addMarker(pos, ICONS.you, 'On the way', 'top', [0, -12], 400);
    }
  }, [route, progress, fix, fixLabel, from.lat, from.lng, from.label, fromKind, to.lat, to.lng, to.label, toKind]);

  // Frame the route; re-fit when the straight-line placeholder swaps to the road geometry.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || route.path.length < 2) return;
    const bounds = L.latLngBounds(route.path.map(([lat, lng]) => L.latLng(lat, lng)));
    const apply = () => {
      map.invalidateSize({ animate: false });
      // Extra breathing room on the top/bottom so the permanent pin labels and the map
      // attribution credit stay clear of each other.
      map.fitBounds(bounds, { paddingTopLeft: [38, 40], paddingBottomRight: [38, 56], maxZoom: 15, animate: false });
    };
    apply();
    const t1 = window.setTimeout(apply, 140);
    const t2 = window.setTimeout(apply, 380);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [route, interactive]);

  return (
    <div
      className={`route-map${interactive ? ' interactive' : ''}${className ? ` ${className}` : ''}`}
      style={{ height }}
      role={interactive ? 'region' : 'img'}
      aria-label={`Map showing the route from ${from.label} to ${to.label}`}
    >
      <div ref={hostRef} className="route-map-canvas" />
      {interactive ? (
        <div className="map-zoom">
          <button type="button" onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in">
            +
          </button>
          <button type="button" onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out">
            −
          </button>
        </div>
      ) : (
        <span className="map-credit">© OpenStreetMap</span>
      )}
      {tilesOffline ? <span className="map-offline">Street tiles unavailable · route shown over plain map</span> : null}
    </div>
  );
}
