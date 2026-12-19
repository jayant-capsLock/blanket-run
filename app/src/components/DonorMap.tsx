/* Public donor map (Leaflet + OpenStreetMap tiles): every collection point on a real street
 * map, the donor's chosen starting point, and the road route to the selected point when a
 * start is known. Works without any account.
 */
import { useEffect, useRef, useState } from 'react';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { DonorPoint, RoadRoute } from '../types';

function icon(html: string, size: number): L.DivIcon {
  return L.divIcon({ className: 'map-ico', html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}

const POINT_ICON = icon('<span class="map-pin pickup"></span>', 26);
const POINT_SELECTED_ICON = icon('<span class="map-pin pickup sel"></span>', 32);
const START_ICON = icon('<span class="map-pin you"></span>', 22);

export function DonorMap({
  points,
  selectedId,
  onSelect,
  start,
  startLabel = 'You',
  route = null,
  onMapClick,
  height = 268,
}: {
  points: DonorPoint[];
  selectedId: string | null;
  onSelect: (pointId: string) => void;
  start: { lat: number; lng: number } | null;
  startLabel?: string;
  route?: RoadRoute | null;
  /** Tap the map to choose a starting point without GPS. */
  onMapClick?: (pos: { lat: number; lng: number }) => void;
  height?: number;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelect);
  const onMapClickRef = useRef(onMapClick);
  onSelectRef.current = onSelect;
  onMapClickRef.current = onMapClick;
  const [tilesOffline, setTilesOffline] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const map = L.map(host, {
      center: [28.6315, 77.2167],
      zoom: 12,
      zoomControl: false,
      scrollWheelZoom: false,
      attributionControl: true,
    });
    map.attributionControl.setPrefix(false);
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
    map.on('click', (e: L.LeafletMouseEvent) => {
      onMapClickRef.current?.({ lat: e.latlng.lat, lng: e.latlng.lng });
    });

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => map.invalidateSize({ animate: false })) : null;
    ro?.observe(host);
    const t1 = window.setTimeout(() => map.invalidateSize({ animate: false }), 90);
    const t2 = window.setTimeout(() => map.invalidateSize({ animate: false }), 360);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      ro?.disconnect();
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  // Draw points, start pin and route.
  useEffect(() => {
    const group = overlayRef.current;
    if (!group) return;
    group.clearLayers();

    if (route && route.path.length > 1) {
      const latlngs = route.path.map(([lat, lng]) => L.latLng(lat, lng));
      group.addLayer(
        L.polyline(latlngs, { color: '#ffffff', weight: 9, opacity: 0.96, lineCap: 'round', lineJoin: 'round', interactive: false }),
      );
      group.addLayer(
        L.polyline(latlngs, { color: '#0b7a43', weight: 5.5, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }),
      );
    }

    const tip = (label: string, permanent: boolean, offset: [number, number]) =>
      ({
        permanent,
        direction: 'top' as const,
        offset,
        className: 'map-tip',
        opacity: 1,
        interactive: false,
      }) as L.TooltipOptions;

    for (const p of points) {
      const selected = p.pointId === selectedId;
      const marker = L.marker([p.lat, p.lng], {
        icon: selected ? POINT_SELECTED_ICON : POINT_ICON,
        keyboard: true,
        title: p.name,
        zIndexOffset: selected ? 300 : 100,
        bubblingMouseEvents: false,
      });
      marker.bindTooltip(p.name, tip(p.name, selected, [0, selected ? -18 : -14]));
      marker.on('click', () => onSelectRef.current(p.pointId));
      group.addLayer(marker);
    }

    if (start) {
      const marker = L.marker([start.lat, start.lng], {
        icon: START_ICON,
        interactive: false,
        keyboard: false,
        zIndexOffset: 400,
      });
      marker.bindTooltip(startLabel, tip(startLabel, true, [0, -13]));
      group.addLayer(marker);
    }
  }, [points, selectedId, start, startLabel, route]);

  // Frame what matters: route, or start + selected point, or all points.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const selected = selectedId ? points.find((p) => p.pointId === selectedId) : null;
    let bounds: L.LatLngBounds | null = null;
    if (route && route.path.length > 1) {
      bounds = L.latLngBounds(route.path.map(([lat, lng]) => L.latLng(lat, lng)));
      if (start) bounds.extend([start.lat, start.lng]);
      if (selected) bounds.extend([selected.lat, selected.lng]);
    } else if (start && selected) {
      bounds = L.latLngBounds([L.latLng(start.lat, start.lng), L.latLng(selected.lat, selected.lng)]);
    } else if (start) {
      bounds = L.latLngBounds([L.latLng(start.lat, start.lng)]);
    } else if (points.length > 0) {
      bounds = L.latLngBounds(points.map((p) => L.latLng(p.lat, p.lng)));
    }
    if (!bounds) return;
    const apply = () => {
      if (points.length <= 1 && !start && !(route && route.path.length > 1)) {
        map.setView(bounds!.getCenter(), 14, { animate: false });
        return;
      }
      map.invalidateSize({ animate: false });
      map.fitBounds(bounds!, {
        paddingTopLeft: [30, 44],
        paddingBottomRight: [30, 44],
        maxZoom: 15,
        animate: false,
      });
    };
    apply();
    const t1 = window.setTimeout(apply, 140);
    const t2 = window.setTimeout(apply, 380);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [points, selectedId, start, route]);

  return (
    <div className="route-map donor-map" style={{ height }} role="region" aria-label="Street map of collection points">
      <div ref={hostRef} className="route-map-canvas" />
      <div className="map-zoom">
        <button type="button" onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out">
          −
        </button>
      </div>
      {tilesOffline ? <span className="map-offline">Street tiles unavailable · points still shown on the plain map</span> : null}
      <span className="map-legend">
        <span className="map-pin pickup" aria-hidden="true" /> Collection point
      </span>
    </div>
  );
}
