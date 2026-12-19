import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { client } from '../api';
import { formatMinutes, haversineKm, plural, round1 } from '../format';
import {
  formatRouteDistance,
  routeMinutes,
  useDonorRoute,
} from '../route';
import type { DonorBoard, DonorPoint } from '../types';
import { DonorMap } from './DonorMap';
import {
  Badge,
  ExpandableSearch,
  Icon,
  LiquidButton,
  Magnetic,
  Skeleton,
  SquashToggle,
  usePrefersReducedMotion,
  useVelocityTilt,
} from './ui';

type Filter = 'all' | 'BLANKET' | 'JACKET';
type Start = { lat: number; lng: number; source: 'gps' | 'map'; accuracyM?: number };
type GeoStatus = 'idle' | 'requesting' | 'live' | 'denied' | 'unavailable';

function DonorSkeleton() {
  return (
    <div className="handoff-in" role="status" aria-label="Loading collection points">
      <div className="card skel-card">
        <Skeleton width={160} height={18} />
        <div className="row gap-8 mt-12" style={{ flexWrap: 'wrap' }}>
          <Skeleton width={116} height={30} radius={999} />
          <Skeleton width={132} height={30} radius={999} />
          <Skeleton width={98} height={30} radius={999} />
        </div>
      </div>
      <div className="mt-12">
        <Skeleton width="100%" height={268} radius={18} />
      </div>
      <div className="card mt-12">
        <div className="row between">
          <Skeleton width={76} height={20} radius={999} />
          <Skeleton width={82} height={14} />
        </div>
        <div className="mt-12">
          <Skeleton width="58%" height={18} />
        </div>
        <div className="mt-8">
          <Skeleton width="84%" height={13} />
        </div>
        <div className="row gap-8 mt-12">
          <Skeleton width={96} height={26} radius={999} />
          <Skeleton width={110} height={26} radius={999} />
        </div>
      </div>
      <div className="card mt-12">
        <div className="row between">
          <Skeleton width={76} height={20} radius={999} />
          <Skeleton width={82} height={14} />
        </div>
        <div className="mt-12">
          <Skeleton width="64%" height={18} />
        </div>
        <div className="mt-8">
          <Skeleton width="76%" height={13} />
        </div>
      </div>
      <span className="sr-only">Loading collection points…</span>
    </div>
  );
}

function StockChips({ point }: { point: DonorPoint }) {
  if (point.stock.length === 0) {
    return <span className="stock-chip none">No stock logged right now</span>;
  }
  return (
    <>
      {point.stock.map((s) => (
        <span key={s.sku} className="stock-chip">
          <b>{s.available}</b> {s.label.toLowerCase()}
        </span>
      ))}
    </>
  );
}

function DonorPointCard({
  point,
  selected,
  start,
  onSelect,
  index,
}: {
  point: DonorPoint;
  selected: boolean;
  start: Start | null;
  onSelect: (pointId: string) => void;
  index: number;
}) {
  const tiltRef = useVelocityTilt<HTMLElement>(0.9);
  const distanceKm = start ? haversineKm(start.lat, start.lng, point.lat, point.lng) : null;
  return (
    <article
      ref={tiltRef}
      className={`card donor-card${selected ? ' selected' : ''}`}
      style={{ '--i': index } as CSSProperties}
    >
      <button
        type="button"
        className="donor-card-btn"
        onClick={() => onSelect(point.pointId)}
        aria-pressed={selected}
        aria-label={`${point.name}, ${point.area}${distanceKm !== null ? `, ${round1(distanceKm)} km away` : ''}. Show on map`}
      >
        <span className="row between">
          <span className="donor-area">
            <Icon name="pin" size={15} /> {point.area}
          </span>
          {distanceKm !== null ? (
            <span className="donor-dist">{round1(distanceKm)} km away</span>
          ) : (
            <Icon name="chevron" size={18} />
          )}
        </span>
        <span className="donor-name">{point.name}</span>
        <span className="donor-addr">{point.address ?? point.area}</span>
        <span className="donor-hours">
          <Icon name="clock" size={14} /> {point.openHours}
        </span>
        <span className="stock-chips">
          <StockChips point={point} />
        </span>
        <span className="donor-open">{selected ? 'Selected — route shown on the map' : 'Show on map & get directions'}</span>
      </button>
    </article>
  );
}

export function DonorView({ onBack, backLabel = 'Sign in' }: { onBack: () => void; backLabel?: string }) {
  const reduced = usePrefersReducedMotion();
  const [board, setBoard] = useState<DonorBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  const [start, setStart] = useState<Start | null>(null);
  const [geoStatus, setGeoStatus] = useState<GeoStatus>('idle');
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const mapAnchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    client.donor
      .points()
      .then((res) => {
        if (!alive) return;
        setBoard(res);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : 'Could not load collection points.');
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const points = board?.points ?? [];
  const selected = useMemo(() => points.find((p) => p.pointId === selectedId) ?? null, [points, selectedId]);

  // If the selected point disappears after a refresh, clear the selection.
  useEffect(() => {
    if (selectedId && board && !points.some((p) => p.pointId === selectedId)) setSelectedId(null);
  }, [board, points, selectedId]);

  const { route, loading: routeLoading, error: routeError } = useDonorRoute(
    start,
    selected ? { lat: selected.lat, lng: selected.lng } : null,
    selected ? selected.pointId : null,
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = points.filter((p) => {
      if (filter !== 'all' && !p.stock.some((s) => s.category === filter)) return false;
      if (!q) return true;
      return `${p.name} ${p.area} ${p.address ?? ''} ${p.openHours}`.toLowerCase().includes(q);
    });
    if (!start) return list;
    return list.slice().sort((a, b) => haversineKm(start.lat, start.lng, a.lat, a.lng) - haversineKm(start.lat, start.lng, b.lat, b.lng));
  }, [points, filter, query, start]);

  function locate() {
    if (geoStatus === 'requesting') return;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGeoStatus('unavailable');
      setGeoMsg('This browser has no location support — tap the map to drop a starting point instead.');
      return;
    }
    setGeoStatus('requesting');
    setGeoMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const acc = Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : undefined;
        setStart({ lat: pos.coords.latitude, lng: pos.coords.longitude, source: 'gps', accuracyM: acc });
        setGeoStatus('live');
        setGeoMsg(`Using your browser location${acc ? ` (±${acc} m)` : ''}. It stays in this tab and is only used to draw routes.`);
      },
      (err) => {
        setGeoStatus(err.code === 1 ? 'denied' : 'unavailable');
        setGeoMsg(
          err.code === 1
            ? 'Location permission was denied — tap the map to drop a starting point instead.'
            : 'Could not get a location fix — tap the map to drop a starting point instead.',
        );
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
    );
  }

  function pickOnMap(pos: { lat: number; lng: number }) {
    setStart({ lat: pos.lat, lng: pos.lng, source: 'map' });
    setGeoStatus('idle');
    setGeoMsg('Starting point picked on the map (not GPS). Select a collection point to see the road route.');
  }

  const selectPoint = useCallback(
    (pointId: string) => {
      setSelectedId(pointId);
      mapAnchorRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    },
    [reduced],
  );

  const startLabel = start?.source === 'gps' ? 'You' : 'Start';
  const needs = board?.needs ?? [];
  const gmaps =
    start && selected
      ? `https://www.google.com/maps/dir/?api=1&origin=${start.lat},${start.lng}&destination=${selected.lat},${selected.lng}`
      : null;

  return (
    <div className="login donor-screen">
      <header className="donor-bar">
        <div className="brand">
          <span className="logo">
            <img className="logo-img" src="/logo.png" alt="" />
          </span>
          Blanket <span className="brand-run">Run</span>
        </div>
        <button type="button" className="btn ghost sm auto" onClick={onBack}>
          {backLabel}
        </button>
      </header>

      <h1>Donate without an account.</h1>
      <p className="lead">
        See every collection point on a real street map, what shelters still need tonight, and how to reach a drop-off from where
        you are. No sign-up needed.
      </p>

      {loading && !board ? (
        <div className="mt-16">
          <DonorSkeleton />
        </div>
      ) : !board ? (
        <div className="card mt-16">
          <div className="form-err" role="alert">
            <Icon name="alert" size={16} />
            <span>{error ?? 'Could not load collection points.'}</span>
          </div>
          <button type="button" className="btn primary mt-12" onClick={() => setReloadKey((k) => k + 1)}>
            Try again
          </button>
        </div>
      ) : (
        <div className="handoff-in">
          {error ? (
            <div className="form-err mt-12" role="alert">
              <Icon name="alert" size={16} />
              <span>{error}</span>
              <button type="button" className="link-btn" onClick={() => setReloadKey((k) => k + 1)}>
                Retry
              </button>
            </div>
          ) : null}

          <section className="card donor-needs" aria-label="What shelters need tonight">
            <div className="row between">
              <h2>Shelters need tonight</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Refresh collection points"
                onClick={() => setReloadKey((k) => k + 1)}
              >
                <Icon name="refresh" size={17} />
              </button>
            </div>
            {needs.length ? (
              <div className="need-chips">
                {needs.slice(0, 6).map((n) => (
                  <span key={n.sku} className="need-chip">
                    <b>{n.remaining}</b> {n.label.toLowerCase()}
                    <em>· {plural(n.requests, 'shelter')}</em>
                  </span>
                ))}
              </div>
            ) : (
              <p className="form-note">No open shelter requests right now — donations are still welcome during open hours.</p>
            )}
          </section>

          <div ref={mapAnchorRef} className="donor-map-wrap">
            <DonorMap
              points={points}
              selectedId={selectedId}
              onSelect={selectPoint}
              start={start}
              startLabel={startLabel}
              route={route}
              onMapClick={pickOnMap}
            />
            <Magnetic block>
              <LiquidButton
                onClick={locate}
                busy={geoStatus === 'requesting'}
                busyLabel="Finding your location…"
                variant={start ? 'outline' : 'solid'}
              >
                <Icon name="locate" size={17} />
                {start ? (start.source === 'gps' ? 'Update my location' : 'Use my location') : 'Use my location'}
              </LiquidButton>
            </Magnetic>
            <p className="form-note center">
              Or tap the map to drop a starting point. Your location stays in this browser and is only used to draw the route.
            </p>
            {geoMsg ? (
              <p className="form-note center" role="status">
                {geoMsg}
              </p>
            ) : null}
          </div>

          {selected ? (
            <section className="card route-panel handoff-in" aria-label={`Directions to ${selected.name}`}>
              <div className="row between start">
                <div>
                  <Badge tone="grey" icon="pin">
                    {selected.area}
                  </Badge>
                  <h3>{selected.name}</h3>
                  <p className="meta">
                    <Icon name="pin" size={16} />
                    <span>{selected.address ?? selected.area}</span>
                  </p>
                  <p className="meta">
                    <Icon name="clock" size={16} />
                    <span>{selected.openHours}</span>
                  </p>
                </div>
                <button type="button" className="icon-btn" aria-label="Close directions" onClick={() => setSelectedId(null)}>
                  <Icon name="x" size={18} />
                </button>
              </div>

              {start ? (
                route ? (
                  <>
                    <div className="route-summary">
                      <Icon name="nav" size={17} />
                      <span>
                        <b>{formatRouteDistance(route.distanceM)}</b>{' '}
                        {route.source === 'osrm' ? 'by road' : 'straight-line'} · about {formatMinutes(routeMinutes(route.durationS))}
                      </span>
                    </div>
                    {routeError ? (
                      <p className="form-note">Road routing is unavailable right now — showing an honest straight-line estimate.</p>
                    ) : route.source !== 'osrm' ? (
                      <p className="form-note">Road routing is unavailable right now — showing an honest straight-line estimate.</p>
                    ) : null}
                    {gmaps ? (
                      <a className="btn primary" href={gmaps} target="_blank" rel="noreferrer">
                        <Icon name="nav" size={17} /> Open directions in Google Maps
                      </a>
                    ) : null}
                  </>
                ) : (
                  <div className="route-loading" role="status">
                    <span className="pb-spin dark" aria-hidden="true" /> Finding the road route{routeLoading ? '…' : '…'}
                  </div>
                )
              ) : (
                <>
                  <p className="lead">
                    Add your starting point to see the road route to {selected.name}: tap “Use my location” above, or tap the map to
                    drop a pin where you’re starting from.
                  </p>
                  <button type="button" className="btn primary" onClick={locate} disabled={geoStatus === 'requesting'}>
                    <Icon name="locate" size={17} /> {geoStatus === 'requesting' ? 'Finding you…' : 'Use my location'}
                  </button>
                </>
              )}

              <div className="mt-12">
                <div className="lbl">What’s at this point now</div>
                <div className="stock-chips mt-8">
                  <StockChips point={selected} />
                </div>
              </div>
              <p className="foot">
                Drop donations here during open hours ({selected.openHours}). Stock is what volunteers can already collect for
                shelters; if it’s low, your donation helps top it up.
              </p>
            </section>
          ) : null}

          <div className="donor-list-head">
            <h2>Collection points</h2>
            <ExpandableSearch
              value={query}
              onChange={setQuery}
              placeholder="Search area or point"
              ariaLabel="Search collection points"
            />
          </div>
          <SquashToggle
            options={[
              { id: 'all', label: 'All points' },
              { id: 'BLANKET', label: 'Blankets' },
              { id: 'JACKET', label: 'Jackets' },
            ]}
            value={filter}
            onChange={setFilter}
            ariaLabel="Filter collection points by stock"
            className="mt-12"
          />
          <p className="form-note mt-8">
            {start
              ? `Sorted by straight-line distance from your ${start.source === 'gps' ? 'location' : 'map start point'}.`
              : 'Tap a collection point to see it on the map and get directions.'}{' '}
            {filter !== 'all' ? 'Filter shows points with that stock logged.' : ''}
          </p>

          {filtered.length === 0 ? (
            <div className="card mt-12">
              <p className="lead">
                No collection points match{query.trim() ? ` “${query.trim()}”` : ''}
                {filter !== 'all' ? ' with that stock logged right now' : ''}. Try clearing the search or filter.
              </p>
              <button
                type="button"
                className="btn outline mt-12"
                onClick={() => {
                  setQuery('');
                  setFilter('all');
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div className="stack mt-12">
              {filtered.map((p, i) => (
                <DonorPointCard
                  key={p.pointId}
                  point={p}
                  selected={selectedId === p.pointId}
                  start={start}
                  onSelect={selectPoint}
                  index={i}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <p className="foot">
        Blanket Run is a volunteer-run winter donation board. Collection points are added by their keepers and shelters post what they
        need. This public page shows only point names, areas, opening hours, stock and citywide needs — never anyone’s contact
        details or account information.
      </p>
    </div>
  );
}
