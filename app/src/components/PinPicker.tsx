/* Real street-map pin picker (Leaflet + OpenStreetMap tiles) for keeper points and shelter
 * locations during onboarding. The pin is real: the person taps the map, drags the marker,
 * or explicitly chooses "Use my location" (browser geolocation). Nothing is auto-filled
 * with a fake address.
 */
import { useEffect, useRef, useState } from 'react';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const DELHI: [number, number] = [28.6315, 77.2167];

export function PinPicker({
  value,
  onChange,
  height = 224,
  ariaLabel = 'Map to place your pin',
}: {
  value: { lat: number; lng: number } | null;
  onChange: (pos: { lat: number; lng: number }) => void;
  height?: number;
  ariaLabel?: string;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [tilesOffline, setTilesOffline] = useState(false);

  // Create map once.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const start = value ?? { lat: DELHI[0], lng: DELHI[1] };
    const map = L.map(host, {
      center: [start.lat, start.lng],
      zoom: value ? 16 : 12,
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

    const icon = L.divIcon({
      className: 'map-ico',
      html: '<span class="map-pin pickup"></span>',
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });

    const ensureMarker = (latlng: L.LatLng): void => {
      if (!markerRef.current) {
        const m = L.marker(latlng, { draggable: true, icon, keyboard: true, title: 'Your place', zIndexOffset: 300 }).addTo(map);
        m.on('dragend', () => {
          const ll = m.getLatLng();
          onChangeRef.current({ lat: ll.lat, lng: ll.lng });
        });
        markerRef.current = m;
      } else {
        markerRef.current.setLatLng(latlng);
      }
    };

    if (value) ensureMarker(L.latLng(value.lat, value.lng));

    map.on('click', (e: L.LeafletMouseEvent) => {
      ensureMarker(e.latlng);
      onChangeRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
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
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow external pin changes (e.g. "Use my location") without fighting marker drags.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !value) return;
    const m = markerRef.current;
    if (m) {
      const cur = m.getLatLng();
      if (Math.abs(cur.lat - value.lat) > 1e-7 || Math.abs(cur.lng - value.lng) > 1e-7) {
        m.setLatLng([value.lat, value.lng]);
        map.setView([value.lat, value.lng], Math.max(map.getZoom(), 15), { animate: false });
      }
    } else {
      const icon = L.divIcon({
        className: 'map-ico',
        html: '<span class="map-pin pickup"></span>',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      const marker = L.marker([value.lat, value.lng], { draggable: true, icon, keyboard: true, title: 'Your place', zIndexOffset: 300 }).addTo(map);
      marker.on('dragend', () => {
        const ll = marker.getLatLng();
        onChangeRef.current({ lat: ll.lat, lng: ll.lng });
      });
      markerRef.current = marker;
      map.setView([value.lat, value.lng], Math.max(map.getZoom(), 15), { animate: false });
    }
  }, [value?.lat, value?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="pin-map" style={{ height }} role="region" aria-label={ariaLabel}>
      <div ref={hostRef} className="pin-map-canvas" />
      <div className="map-zoom">
        <button type="button" onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out">
          −
        </button>
      </div>
      {!value ? <span className="pin-hint">Tap the map to place your pin</span> : null}
      {tilesOffline ? <span className="map-offline">Street tiles unavailable · pin still works on the plain map</span> : null}
    </div>
  );
}
