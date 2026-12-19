import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, ClaimConflictError, client, newClientToken } from '../api';
import {
  formatClock,
  formatCountdown,
  formatMinutes,
  formatNeededBy,
  haversineKm,
  itemOption,
  plural,
  round1,
  timeAgo,
} from '../format';
import {
  formatRouteDistance,
  nearestOnPath,
  pathMetrics,
  routeMinutes,
  useLiveLocation,
  useRoadRoute,
  type GeoFix,
  type GeoStatus,
} from '../route';
import type { Alternative, Bootstrap, ClaimDTO, ConflictInfo, Point, RequestDTO, StockRow } from '../types';
import {
  ClaimRoutePreview,
  RouteLocationPrompt,
  routeEta,
  routeKind,
  volunteerLeg,
  volunteerRouteForClaim,
} from './ClaimRoute';
import type { ViewProps } from './props';
import { RouteMap } from './RouteMap';
import {
  Badge,
  EmptyState,
  ExpandableSearch,
  Icon,
  LiquidButton,
  Magnetic,
  PilePic,
  Sheet,
  Stepper,
  Track,
  useVelocityTilt,
} from './ui';

export function VolunteerView(props: ViewProps & { tab: string }) {
  const { tab } = props;
  if (tab === 'claims') return <MyClaims {...props} />;
  if (tab === 'stock') return <VolunteerStock {...props} />;
  return <OpenPickups {...props} />;
}

function waitedLabel(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  return `${Math.round(hours)}h`;
}

type ClaimInput = {
  shelterId: string;
  requestId: string;
  pointId: string;
  sku: string;
  qty: number;
  itemLabel: string;
  pointName: string;
};

/** Farthest a collection point can be from a shelter and still reasonably serve a pickup. */
export const PICKUP_RADIUS_KM = 100;

function pickupOptions(req: RequestDTO, points: Point[]) {
  const options: { point: Point; stock: StockRow; distanceKm: number }[] = [];
  for (const p of points) {
    for (const s of p.stock) {
      if (s.sku === req.sku && s.available > 0) {
        const distanceKm = round1(haversineKm(p.lat, p.lng, req.lat, req.lng));
        if (distanceKm > PICKUP_RADIUS_KM) continue;
        options.push({ point: p, stock: s, distanceKm });
      }
    }
  }
  return options.sort((a, b) => a.distanceKm - b.distanceKm);
}

/* ----------------------------- Open pickups ------------------------------ */

type ConflictState = { info: ConflictInfo; itemLabel: string; shelterId: string };

/** Card that briefly leans with fast pointer movement (mouse only, off for reduced motion). */
function TiltCard({ className, children }: { className: string; children: ReactNode }) {
  const ref = useVelocityTilt<HTMLElement>(0.65);
  return (
    <article ref={ref} className={className}>
      {children}
    </article>
  );
}

function OpenPickups({ data, userId, clock, refresh, notify, goTab }: ViewProps) {
  const [sheetReqId, setSheetReqId] = useState<string | null>(null);
  const [sheetOrigin, setSheetOrigin] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [query, setQuery] = useState('');

  const open = data.requests.filter((r) => r.status === 'OPEN' && r.remaining > 0);
  const inMotion = data.requests.filter((r) => r.status === 'OPEN' && r.remaining === 0);
  const q = query.trim().toLowerCase();
  const shown = q
    ? open.filter((r) => {
        const n = pickupOptions(r, data.points)[0];
        return `${r.itemLabel} ${r.shelterName} ${r.note ?? ''} ${n?.point.name ?? ''} ${n?.point.area ?? ''}`
          .toLowerCase()
          .includes(q);
      })
    : open;
  // Keep the claim sheet mounted while live updates arrive: if someone else takes the
  // bundle in the meantime, pressing Claim must surface the conflict, not silently close.
  const sheetRequest = data.requests.find((r) => r.requestId === sheetReqId) ?? null;
  const weatherRef = open[0] ?? data.requests[0];
  const lowC = weatherRef?.parts.forecastLowC ?? 5;
  const lowEst = weatherRef?.parts.weatherSource === 'estimate';

  async function doClaim(input: ClaimInput) {
    const key = `${input.requestId}|${input.pointId}`;
    setBusy(key);
    try {
      const res = await client.claim({
        shelterId: input.shelterId,
        requestId: input.requestId,
        pointId: input.pointId,
        sku: input.sku,
        qty: input.qty,
        clientToken: newClientToken(),
      });
      setConflict(null);
      setSheetReqId(null);
      notify(
        `Claimed ${plural(res.claim.qtyForRequest, input.itemLabel.toLowerCase())} from ${input.pointName}. Collect before ${formatClock(res.claim.expiresAt)}.`,
        'good',
      );
      await refresh();
      // Land on My claims with the new pickup's first-leg route sheet already open.
      goTab('claims', res.claim.claimId);
    } catch (err) {
      if (err instanceof ClaimConflictError) {
        setSheetReqId(null);
        setConflict({ info: err.info, itemLabel: input.itemLabel, shelterId: input.shelterId });
        await refresh();
      } else {
        notify(err instanceof Error ? err.message : 'Could not claim this pickup', 'bad');
      }
    } finally {
      setBusy(null);
    }
  }

  if (conflict) {
    return <ConflictView conflict={conflict} data={data} clock={clock} busy={busy} onBack={() => setConflict(null)} onClaim={doClaim} />;
  }

  return (
    <div>
      <div className="row between">
        <h1>Open pickups</h1>
        <ExpandableSearch
          value={query}
          onChange={setQuery}
          placeholder="Shelter, item or point"
          ariaLabel="Search open pickups"
        />
      </div>
      <p className="sub">
        Ranked by tonight’s cold and how long each shelter has waited.
        <br />
        <span className="chip cold">
          <Icon name="cold" size={14} />
          {lowEst ? `Estimated low ${Math.round(lowC)}°C` : `Forecast low ${Math.round(lowC)}°C`}
        </span>
      </p>

      {open.length === 0 && inMotion.length === 0 ? (
        <div className="mt-16">
          <EmptyState
            icon="check"
            title="Every request is covered for now"
            hint="New shelter needs will appear here the moment they are posted."
          />
        </div>
      ) : (
        <div className="stack">
          {q && shown.length === 0 ? (
            <p className="note-box" role="status">
              No open pickups match “{query.trim()}”.{' '}
              <button type="button" className="link-btn" onClick={() => setQuery('')}>
                Clear search
              </button>
            </p>
          ) : null}
          {shown.map((r, i) => {
            const nearest = pickupOptions(r, data.points)[0];
            const isUrgent = r.urgency === 'urgent';
            const badge = i === 0 && !q ? 'Most urgent' : isUrgent ? 'Urgent' : 'Normal';
            const tone = i === 0 && !q ? 'hot' : isUrgent ? 'hot' : 'grey';
            const covered = r.delivered + r.committed;
            return (
              <TiltCard key={r.requestId} className={`card${i === 0 && !q ? ' feature' : ''}`}>
                <PilePic seed={r.requestId} tag={nearest ? nearest.point.name : r.shelterName} />
                <div className="row between mt-12">
                  <Badge tone={tone}>{badge}</Badge>
                  <span className="by">
                    <Icon name="clock" size={16} />
                    {formatNeededBy(r.neededBy, clock)}
                  </span>
                </div>
                <h3>
                  {plural(r.remaining, r.itemLabel.toLowerCase())} for {r.shelterName}
                </h3>
                <div className="meta">
                  <Icon name="pin" size={16} />
                  {nearest ? (
                    <span>
                      <b>{nearest.point.name}</b> · {nearest.distanceKm} km to shelter
                    </span>
                  ) : (
                    <span>No collection point within {PICKUP_RADIUS_KM} km has free stock yet</span>
                  )}
                </div>
                <div className="meta">
                  <Icon name="box" size={16} />
                  <span>
                    Shelter still needs {r.remaining} of {r.qtyNeeded}
                    {covered > 0 ? ` · ${r.delivered} delivered, ${r.committed} on the way` : ''}
                  </span>
                </div>

                <details className="why">
                  <summary>
                    Urgency score {r.score}/100 · why this rank?
                  </summary>
                  <div className="why-body">
                    <div className="why-parts">
                      <span>
                        <b>Cold</b> {r.parts.cold}/40 <span className="muted">({r.parts.forecastLowC}°C low)</span>
                      </span>
                      <span>
                        <b>Unmet gap</b> {r.parts.gap}/25
                      </span>
                      <span>
                        <b>Waiting</b> {r.parts.wait}/20 <span className="muted">({waitedLabel(r.parts.hoursWaiting)})</span>
                      </span>
                      <span>
                        <b>Urgent flag</b> {r.parts.urgent}/15
                      </span>
                    </div>
                    <p className="mt-8">
                      Score = 40% tonight’s low + 25% unmet need + 20% hours waiting + 15% urgent flag. Higher scores sit higher on
                      this board.
                    </p>
                  </div>
                </details>

                <button
                  type="button"
                  className="btn primary"
                  disabled={busy !== null}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setSheetOrigin({ x: rect.left + rect.width / 2, y: rect.bottom });
                    setSheetReqId(r.requestId);
                  }}
                >
                  {nearest ? 'Claim pickup' : 'Check pickup options'}
                </button>
              </TiltCard>
            );
          })}

          {inMotion.map((r) => (
            <CoveredCard key={r.requestId} request={r} data={data} clock={clock} />
          ))}
        </div>
      )}

      {open.length > 0 ? (
        <p className="foot">
          Ranking is live: 40% tonight’s low + 25% unmet need + 20% hours waiting + 15% urgent flag. Tap a card’s score to see how it
          was calculated.
        </p>
      ) : null}

      {sheetRequest ? (
        <ClaimSheet
          key={sheetRequest.requestId}
          request={sheetRequest}
          points={data.points}
          busy={busy}
          origin={sheetOrigin}
          onClose={() => setSheetReqId(null)}
          onClaim={doClaim}
        />
      ) : null}
    </div>
  );
}

function CoveredCard({ request: r, data, clock }: { request: RequestDTO; data: ViewProps['data']; clock: number }) {
  const holders = data.claims.filter(
    (c) =>
      c.requestId === r.requestId &&
      c.shelterId === r.shelterId &&
      (c.status === 'CLAIMED' || c.status === 'COLLECTED' || c.status === 'DELIVERED'),
  );
  const names = [...new Set(holders.map((h) => h.volunteerName.split(' ')[0] ?? h.volunteerName))];
  const when = holders[0] ? timeAgo(holders[0].createdAt, clock) : '';
  const claimedLine =
    names.length === 0
      ? 'Covered by volunteers'
      : names.length === 1
        ? `${names[0]} claimed this`
        : `${names.slice(0, 2).join(' and ')} claimed this`;
  return (
    <article className="card done">
      <PilePic seed={r.requestId} tag={r.shelterName} />
      <div className="row between mt-12">
        <Badge tone="grey">Claimed</Badge>
        <span className="by">
          <Icon name="clock" size={16} />
          {r.committed} on the way
        </span>
      </div>
      <h3>
        {plural(r.committed || r.qtyNeeded, r.itemLabel.toLowerCase())} for {r.shelterName}
      </h3>
      <div className="meta">
        <Icon name="check" size={16} />
        <span>
          {claimedLine}
          {when ? `, ${when}` : ''}
          {r.delivered > 0 ? ` · ${r.delivered} already delivered` : ''}
        </span>
      </div>
    </article>
  );
}

/* ------------------------------ Claim sheet ------------------------------- */

function ClaimSheet({
  request: r,
  points,
  busy,
  origin,
  onClose,
  onClaim,
}: {
  request: RequestDTO;
  points: Point[];
  busy: string | null;
  origin?: { x: number; y: number } | null;
  onClose: () => void;
  onClaim: (input: ClaimInput) => void;
}) {
  const options = useMemo(() => pickupOptions(r, points), [r, points]);
  const [pointId, setPointId] = useState(options[0]?.point.pointId ?? '');
  const chosen = options.find((o) => o.point.pointId === pointId) ?? options[0];
  const maxQty = chosen ? Math.min(chosen.stock.available, Math.max(0, r.remaining)) : 0;
  const [qty, setQty] = useState(maxQty || 1);
  const safeQty = Math.max(1, Math.min(qty, maxQty || 1));
  const key = chosen ? `${r.requestId}|${chosen.point.pointId}` : '';
  const item = r.itemLabel.toLowerCase();
  // Live updates can move the request while this sheet is open. Keep it open and be honest
  // about what changed; the probe below returns the server's conflict + next closest pickup.
  const covered = r.status !== 'OPEN' || r.remaining <= 0;
  const subtitle = covered
    ? `${r.shelterName} · the request moved while you were choosing`
    : `${plural(r.remaining, item)} still needed for ${r.shelterName}`;

  return (
    <Sheet open onClose={onClose} title="Claim pickup" subtitle={subtitle} origin={origin}>
      {r.note ? <p className="note-box">{`“${r.note}”`}</p> : null}

      {covered ? (
        <>
          <div className="note-box mt-12" role="status">
            <strong>
              {r.status === 'CANCELLED'
                ? 'The shelter cancelled this request.'
                : `${r.shelterName} was just covered by another volunteer.`}
            </strong>{' '}
            Nothing was held for you — check the next closest pickup before the board moves again.
          </div>
          {chosen ? (
            <Magnetic block>
              <LiquidButton
                variant="solid"
                busy={busy !== null}
                busyLabel="Checking…"
                onClick={() =>
                  onClaim({
                    shelterId: r.shelterId,
                    requestId: r.requestId,
                    pointId: chosen.point.pointId,
                    sku: r.sku,
                    qty: Math.max(1, qty),
                    itemLabel: r.itemLabel,
                    pointName: chosen.point.name,
                  })
                }
              >
                See next closest pickup
              </LiquidButton>
            </Magnetic>
          ) : null}
          <button type="button" className="btn outline" onClick={onClose}>
            Back to all pickups
          </button>
          <p className="foot">Claims are checked and saved together, so only one volunteer can hold a bundle.</p>
        </>
      ) : options.length === 0 ? (
        <>
          <p className="lead mt-12">
            No collection point within {PICKUP_RADIUS_KM} km of {r.shelterName} currently has {item} free for this request. Check
            back in a few minutes, pick another request on the board, or wait for a collection point near this shelter to log stock.
          </p>
          <button type="button" className="btn outline" onClick={onClose}>
            Back to pickups
          </button>
        </>
      ) : (
        <>
          <div className="lbl">Where will you pick it up?</div>
          <div className="opt-list" role="radiogroup" aria-label="Pickup point">
            {options.map((o) => {
              const on = chosen?.point.pointId === o.point.pointId;
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  key={o.point.pointId}
                  className={`opt-card${on ? ' on' : ''}`}
                  onClick={() => {
                    setPointId(o.point.pointId);
                    setQty(Math.min(o.stock.available, r.remaining));
                  }}
                >
                  <span className="radio">{on ? <Icon name="check" size={13} /> : null}</span>
                  <span className="grow">
                    <strong>{o.point.name}</strong>
                    <span className="sm">
                      {o.point.area} · {o.stock.available} free{o.stock.reserved ? `, ${o.stock.reserved} reserved` : ''} ·{' '}
                      {o.distanceKm} km to shelter
                    </span>
                    <span className="sm">{o.point.openHours}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {chosen ? (
            <>
              <div className="row between mt-16">
                <div>
                  <div className="lbl">How many?</div>
                  <p className="note">Up to {plural(maxQty, item)} from this point.</p>
                </div>
                <Stepper value={safeQty} min={1} max={maxQty} onChange={setQty} label={item} />
              </div>
              {maxQty < r.remaining ? (
                <p className="note mt-8">
                  This point has {maxQty} of the {r.remaining} still needed — claim what is free and another volunteer can cover the
                  rest.
                </p>
              ) : null}
            </>
          ) : null}

          <Magnetic block>
            <LiquidButton
              variant="solid"
              busy={busy === key}
              busyLabel="Claiming…"
              disabled={busy !== null || !chosen}
              onClick={() => {
                if (!chosen) return;
                onClaim({
                  shelterId: r.shelterId,
                  requestId: r.requestId,
                  pointId: chosen.point.pointId,
                  sku: r.sku,
                  qty: safeQty,
                  itemLabel: r.itemLabel,
                  pointName: chosen.point.name,
                });
              }}
            >
              Claim {plural(safeQty, item)}
            </LiquidButton>
          </Magnetic>
          <p className="foot">Claims are checked and saved together, so only one volunteer can hold a bundle.</p>
        </>
      )}
    </Sheet>
  );
}

/* --------------------------- Conflict explanation ------------------------ */

function ConflictView({
  conflict,
  data,
  clock,
  busy,
  onBack,
  onClaim,
}: {
  conflict: ConflictState;
  data: ViewProps['data'];
  clock: number;
  busy: string | null;
  onBack: () => void;
  onClaim: (input: ClaimInput) => void;
}) {
  const { info, itemLabel, shelterId } = conflict;
  const item = itemLabel.toLowerCase();
  const holder = info.details.heldBy;
  const lead = holder
    ? `${holder.volunteerName} claimed these ${plural(info.details.requestedQty, item)} a moment before you. Nothing changed on your side, and no stock was held for you.`
    : `${info.message} Nothing changed on your side, and no stock was held for you.`;
  const first = info.alternatives[0];
  const rest = info.alternatives.slice(1);

  const claimAlt = (alt: Alternative) =>
    onClaim({
      shelterId: alt.request.shelterId,
      requestId: alt.request.requestId,
      pointId: alt.point.pointId,
      sku: alt.sku,
      qty: alt.qty,
      itemLabel: alt.itemLabel,
      pointName: alt.point.name,
    });

  return (
    <div>
      <section className="notice" role="alert">
        <div className="nicon">
          <Icon name="alert" />
        </div>
        <Badge tone="hot">Claim not saved</Badge>
        <h1>Just taken</h1>
        <p className="lead">{lead}</p>
      </section>

      {first ? (
        <>
          <h2 className="sec">Next closest pickup</h2>
          <article className="card feature mt-12">
            <PilePic seed={`${first.request.requestId}:${first.point.pointId}`} tag={first.point.name} />
            <div className="row between mt-12">
              <Badge tone={first.request.urgency === 'urgent' ? 'hot' : 'grey'}>
                {first.request.urgency === 'urgent' ? 'Urgent' : 'Normal'}
              </Badge>
              <span className="by">
                <Icon name="clock" size={16} />
                {formatNeededBy(first.request.neededBy, clock)}
              </span>
            </div>
            <h3>
              {plural(first.qty, item)} for {first.request.shelterName}
            </h3>
            <div className="meta">
              <Icon name="pin" size={16} />
              <span>
                <b>{first.point.name}</b> · {first.point.distanceKm} km to shelter
              </span>
            </div>
            <div className="meta">
              <Icon name="box" size={16} />
              <span>
                {first.request.shelterId === shelterId
                  ? 'Same shelter, so your route can still end there.'
                  : `Shelter still needs ${first.request.remaining} of ${first.request.qtyNeeded} · ${first.available} free at this point.`}
              </span>
            </div>
            <button type="button" className="btn primary" disabled={busy !== null} onClick={() => claimAlt(first)}>
              {busy !== null ? 'Claiming…' : 'Claim this pickup'}
            </button>
          </article>

          {rest.length > 0 ? (
            <>
              <h2 className="sec">Other pickups nearby</h2>
              <div className="stack">
                {rest.map((alt) => {
                  const k = `${alt.request.shelterId}|${alt.request.requestId}|${alt.point.pointId}`;
                  return (
                    <article key={k} className="card">
                      <div className="row between">
                        <Badge tone={alt.request.urgency === 'urgent' ? 'hot' : 'grey'}>
                          {alt.request.urgency === 'urgent' ? 'Urgent' : 'Normal'}
                        </Badge>
                        <span className="by">
                          <Icon name="clock" size={16} />
                          {formatNeededBy(alt.request.neededBy, clock)}
                        </span>
                      </div>
                      <h3>
                        {plural(alt.qty, item)} for {alt.request.shelterName}
                      </h3>
                      <div className="meta">
                        <Icon name="pin" size={16} />
                        <span>
                          <b>{alt.point.name}</b> · {alt.point.distanceKm} km to shelter
                        </span>
                      </div>
                      <div className="meta">
                        <Icon name="box" size={16} />
                        <span>
                          Shelter still needs {alt.request.remaining} of {alt.request.qtyNeeded} · score {alt.request.score}/100
                        </span>
                      </div>
                      <button type="button" className="btn primary" disabled={busy !== null} onClick={() => claimAlt(alt)}>
                        {busy !== null ? 'Claiming…' : 'Claim this pickup'}
                      </button>
                    </article>
                  );
                })}
              </div>
            </>
          ) : null}

          <button type="button" className="btn outline" onClick={onBack}>
            Back to all pickups
          </button>
        </>
      ) : (
        <>
          <h2 className="sec">No other pickup right now</h2>
          <div className="stack">
            <EmptyState
              icon="box"
              title={`No other open pickup for ${item}`}
              hint="Try another item on the board, or check again in a minute."
            />
          </div>
          <button type="button" className="btn outline" onClick={onBack}>
            Back to all pickups
          </button>
        </>
      )}
      <p className="foot">Claims are checked and saved together, so only one volunteer can hold a bundle.</p>
    </div>
  );
}

/* ------------------------------- My claims ------------------------------- */

function claimBadge(c: ClaimDTO): { text: string; tone: 'hot' | 'green' | 'grey' } {
  if (c.status === 'CLAIMED') return { text: 'Collect now', tone: 'hot' };
  if (c.status === 'COLLECTED') return { text: 'On the way', tone: 'green' };
  if (c.status === 'DELIVERED') return { text: 'Awaiting confirmation', tone: 'grey' };
  if (c.status === 'CONFIRMED') return { text: 'Confirmed', tone: 'green' };
  if (c.releaseReason === 'EXPIRED') return { text: 'Lease expired', tone: 'grey' };
  if (c.releaseReason === 'RETURNED_TO_POINT') return { text: 'Returned to point', tone: 'grey' };
  return { text: 'Released', tone: 'grey' };
}

function RouteSheet({
  claim,
  data,
  clock,
  busy,
  tracking,
  geoStatus,
  fix,
  onRetryLocation,
  onToggleTracking,
  onClose,
  onCollect,
  onDeliver,
}: {
  claim: ClaimDTO;
  data: ViewProps['data'];
  clock: number;
  busy: string | null;
  tracking: boolean;
  geoStatus: GeoStatus;
  fix: GeoFix | null;
  onRetryLocation: () => void;
  onToggleTracking: () => void;
  onClose: () => void;
  onCollect: () => void;
  onDeliver: () => void;
}) {
  const item = claim.itemLabel.toLowerCase();
  const point = data.points.find((p) => p.pointId === claim.pointId);
  const req = data.requests.find((r) => r.shelterId === claim.shelterId && r.requestId === claim.requestId);
  const leg = volunteerLeg(claim);
  const info = volunteerRouteForClaim(claim, data, fix);

  const pointEp = { lat: point?.lat ?? 0, lng: point?.lng ?? 0, label: point?.name ?? claim.pointName };
  const shelterEp = { lat: req?.lat ?? pointEp.lat, lng: req?.lng ?? pointEp.lng, label: claim.shelterName };
  const fallbackTo = leg === 'to-pickup' ? pointEp : shelterEp;
  // Unconditional hook call; the route is only drawn once the current leg has a real origin.
  const { route, loading } = useRoadRoute(info?.from ?? pointEp, info?.to ?? fallbackTo, info !== null);

  const canTrack = claim.status === 'CLAIMED' || claim.status === 'COLLECTED';
  const showFix = tracking && canTrack ? fix : null;
  const dest = info?.to ?? fallbackTo;
  const metrics = pathMetrics(route.path);
  const near = info && showFix && route.path.length > 1 ? nearestOnPath(route.path, showFix.lat, showFix.lng, metrics) : null;
  const remainingM = near ? Math.max(0, metrics.total - near.alongM) : 0;
  const remainingMin = routeMinutes(route.durationS * (metrics.total > 0 ? remainingM / metrics.total : 0));
  const kmToDest = showFix ? round1(haversineKm(showFix.lat, showFix.lng, dest.lat, dest.lng)) : null;

  const mapsOrigin = leg === 'complete' ? pointEp : fix;
  const maps = mapsOrigin
    ? `https://www.google.com/maps/dir/?api=1&origin=${mapsOrigin.lat},${mapsOrigin.lng}&destination=${dest.lat},${dest.lng}`
    : `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}`;
  const kind = routeKind(route, loading);
  const statusProgress = claim.status === 'CLAIMED' ? 0 : claim.status === 'COLLECTED' ? 0.5 : 1;

  const title = leg === 'to-pickup' ? 'Route to the pickup point' : leg === 'to-shelter' ? 'Route to the shelter' : 'Your route';
  const subtitle = info
    ? `${info.from.label} → ${info.to.label}`
    : leg === 'to-pickup'
      ? `Your location → ${claim.pointName}`
      : leg === 'to-shelter'
        ? `Your location → ${claim.shelterName}`
        : `${claim.pointName} → ${claim.shelterName}`;

  const stepCopy =
    leg === 'to-pickup'
      ? `Collect the ${plural(claim.qty, item)} first at ${claim.pointName}. ${
          info ? 'Your route runs from where you are to the pickup point now' : 'Turn on location above to route from where you are to the pickup point'
        }; after you tap Mark collected it switches to ${claim.shelterName}.`
      : leg === 'to-shelter'
        ? `You are carrying ${plural(claim.qty, item)}. ${
            info ? 'Your route now runs from where you are to ' : 'Turn on location above to route from where you are to '
          }${claim.shelterName}; mark delivered when you arrive.`
        : `Delivered. Waiting for ${claim.shelterName} to confirm receipt.`;

  return (
    <Sheet open onClose={onClose} title={title} subtitle={subtitle}>
      {info ? (
        <div className="route-frame">
          <RouteMap
            from={info.from}
            to={info.to}
            route={route}
            progress={info.fromIsYou ? 0 : statusProgress}
            fix={info.fromIsYou ? null : showFix}
            fromKind={info.fromKind}
            toKind={info.toKind}
            height={236}
            interactive
          />
        </div>
      ) : leg === 'to-pickup' || leg === 'to-shelter' ? (
        <RouteLocationPrompt
          status={geoStatus}
          leg={leg}
          target={leg === 'to-pickup' ? claim.pointName : claim.shelterName}
          onRetry={onRetryLocation}
        />
      ) : null}

      <div className="row between mt-12">
        {info ? (
          <Badge tone={route.source === 'osrm' && !loading ? 'green' : 'grey'} icon="nav">
            {route.source === 'osrm' && !loading ? 'Road route' : loading ? 'Route preview' : 'Straight-line preview'}
          </Badge>
        ) : (
          <Badge tone="grey" icon="locate">
            Location needed
          </Badge>
        )}
        <span className="by">
          <Icon name="clock" size={16} />
          {claim.status === 'CLAIMED'
            ? `Lease ${formatCountdown(claim.expiresAt - clock)}`
            : claim.status === 'COLLECTED'
              ? `Picked up ${timeAgo(claim.collectedAt ?? claim.updatedAt, clock)}`
              : 'Delivered'}
        </span>
      </div>
      <p className="lead mt-8">
        {info ? (
          <>
            <b>
              {formatRouteDistance(route.distanceM)} {kind}, {routeEta(route)} to {info.to.label}.
            </b>{' '}
          </>
        ) : null}
        {stepCopy}
      </p>
      <div className="route-stops">
        <div className={`route-stop${leg === 'to-shelter' || leg === 'complete' ? ' done' : ''}`}>
          <span className="dot ring" />
          <span>
            <b>Pick up {plural(claim.qty, item)}</b>
            <br />
            <small>
              {claim.pointName} · {point?.area ?? info?.pointArea ?? ''}
              {point ? ` · ${point.openHours}` : ''}
            </small>
          </span>
        </div>
        <div className={`route-stop${leg === 'complete' ? ' done' : ''}`}>
          <span className="dot sq" />
          <span>
            <b>{leg === 'to-pickup' ? 'Then deliver and confirm' : 'Deliver and confirm'}</b>
            <br />
            <small>
              {claim.shelterName}
              {req ? ` · ${formatNeededBy(req.neededBy, clock)}` : ''}
            </small>
          </span>
        </div>
      </div>
      {claim.status === 'CLAIMED' ? (
        <Magnetic block>
          <LiquidButton variant="solid" onClick={onCollect} busy={busy === claim.claimId} busyLabel="Saving…" disabled={busy !== null}>
            Mark collected
          </LiquidButton>
        </Magnetic>
      ) : claim.status === 'COLLECTED' ? (
        <Magnetic block>
          <LiquidButton variant="solid" onClick={onDeliver} busy={busy === claim.claimId} busyLabel="Saving…" disabled={busy !== null}>
            Mark delivered
          </LiquidButton>
        </Magnetic>
      ) : (
        <p className="foot">Waiting for {claim.shelterName} to confirm receipt. Nothing else to do.</p>
      )}

      {canTrack ? (
        tracking ? (
          <div className="live-box">
            <div className="row between">
              <span className={`live-state${geoStatus === 'live' && fix ? '' : ' waiting'}`}>
                <i className="live-dot" />
                {geoStatus === 'live' && fix ? 'Live location on' : geoStatus === 'requesting' ? 'Getting your location…' : 'Live location'}
              </span>
              <button type="button" className="link-btn" onClick={onToggleTracking}>
                Stop sharing
              </button>
            </div>
            {fix ? (
              <>
                <p className="live-copy">
                  <b>{kmToDest} km to {dest.label}</b>
                  {remainingM > 0 ? `, about ${formatMinutes(remainingMin)} left on the route` : ''}
                  {fix.accuracyM > 0 ? ` · GPS ±${Math.round(fix.accuracyM)} m` : ''}.
                </p>
                <p className="fine">
                  {claim.shelterName} sees this dot move on their Arrivals map while you keep sharing. It stops when you tap Stop
                  sharing, mark delivered, or leave My claims.
                </p>
              </>
            ) : geoStatus === 'denied' ? (
              <p className="warn-text">
                Location permission is blocked for this site. Allow location in your browser, then tap Stop sharing and start again.
              </p>
            ) : geoStatus === 'unavailable' ? (
              <p className="warn-text">
                No GPS fix came back — this device or browser may not have location. The route appears as soon as a real position is
                available; try again near a window.
              </p>
            ) : (
              <p className="fine">Waiting for your browser to share a GPS fix. If you just allowed location, this takes a few seconds.</p>
            )}
          </div>
        ) : (
          <>
            <button type="button" className="btn outline" onClick={onToggleTracking}>
              <Icon name="locate" size={17} />
              Share live location
            </button>
            <p className="fine">
              Your browser's GPS draws your route on this device. Share it to also let {claim.shelterName} see your dot on their Arrivals
              map; sharing stops when you turn it off, mark delivered or leave My claims.
            </p>
          </>
        )
      ) : null}

      <a className="btn outline" href={maps} target="_blank" rel="noreferrer">
        <Icon name="nav" size={16} />
        Open in Google Maps
      </a>
      <p className="foot">
        {leg === 'complete'
          ? `Street route from ${claim.pointName} to ${claim.shelterName} on OpenStreetMap tiles, with road geometry from OSRM.`
          : `Street route from your browser's real GPS position to ${leg === 'to-pickup' ? `the pickup point ${claim.pointName}` : claim.shelterName} on OpenStreetMap tiles, with road geometry from OSRM. Live location is only sent to ${claim.shelterName} while you keep sharing on.`}
      </p>
    </Sheet>
  );
}

function MyClaims({ data, userId, clock, refresh, notify, goTab, routeFocusId }: ViewProps) {
  const mine = data.claims.filter((c) => c.volunteerId === userId);
  const surplus = mine.filter((c) => c.status === 'COLLECTED' && c.isSurplus);
  // Unassigned surplus is shown in its own card above, not as a normal delivery.
  const active = mine.filter((c) => !c.isSurplus && (c.status === 'CLAIMED' || c.status === 'COLLECTED' || c.status === 'DELIVERED'));
  const history = mine.filter((c) => c.status === 'CONFIRMED' || c.status === 'RELEASED');
  const [busy, setBusy] = useState<string | null>(null);
  const [routeId, setRouteId] = useState<string | null>(routeFocusId ?? null);
  const routeClaim = active.find((c) => c.claimId === routeId) ?? null;

  // Browser GPS drives the volunteer's own route (to pickup, then to shelter) while any pickup is
  // active. Opt-in sharing with the shelter is separate; the watcher lives here (not in the sheet)
  // so both the route and sharing keep going when the sheet is closed, and stop when the claim ends.
  const needsGeo = active.some((c) => c.status === 'CLAIMED' || c.status === 'COLLECTED');
  const [trackingId, setTrackingId] = useState<string | null>(null);
  const trackingClaim =
    active.find((c) => c.claimId === trackingId && (c.status === 'CLAIMED' || c.status === 'COLLECTED')) ?? null;
  const trackingClaimId = trackingClaim?.claimId ?? null;
  const geo = useLiveLocation(needsGeo);
  const lastSentRef = useRef<{ claimId: string; at: number; lat: number; lng: number } | null>(null);
  const shareWarnedRef = useRef<string | null>(null);
  const trackingRef = useRef<string | null>(null);
  trackingRef.current = trackingClaimId;

  useEffect(() => {
    if (trackingId && trackingClaimId !== trackingId) {
      setTrackingId(null);
      lastSentRef.current = null;
      shareWarnedRef.current = null;
    }
  }, [trackingId, trackingClaimId]);

  // Send a fix on the first reading, then at most every ~7 s or when the volunteer has
  // moved ~35 m. That keeps DynamoDB writes and SSE wakeups light while still feeling live.
  useEffect(() => {
    if (!trackingClaimId || !geo.fix || geo.status !== 'live') return;
    const now = Date.now();
    const prev = lastSentRef.current;
    const movedM =
      prev && prev.claimId === trackingClaimId
        ? haversineKm(prev.lat, prev.lng, geo.fix.lat, geo.fix.lng) * 1000
        : Infinity;
    if (prev && prev.claimId === trackingClaimId && now - prev.at < 7000 && movedM < 35) return;
    const fix = geo.fix;
    lastSentRef.current = { claimId: trackingClaimId, at: now, lat: fix.lat, lng: fix.lng };
    client
      .shareLocation(trackingClaimId, { lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM })
      .catch((err) => {
        if (err instanceof ApiError && (err.status === 409 || err.status === 403)) {
          setTrackingId((cur) => (cur === trackingClaimId ? null : cur));
          notify(err.message, 'warn');
        } else if (shareWarnedRef.current !== trackingClaimId) {
          shareWarnedRef.current = trackingClaimId;
          notify('Could not update your live location. Will keep trying while you share.', 'warn');
        }
      });
  }, [trackingClaimId, geo.fix, geo.status, userId, notify]);

  // Leaving My claims (tab switch, role switch, closing the app) stops sharing.
  useEffect(
    () => () => {
      const id = trackingRef.current;
      if (id) void client.stopLocation(id).catch(() => {});
    },
    [],
  );

  function toggleTracking(claimId: string) {
    if (trackingClaimId === claimId) {
      lastSentRef.current = null;
      shareWarnedRef.current = null;
      setTrackingId(null);
      void client.stopLocation(claimId).catch(() => {});
      return;
    }
    if (trackingClaimId) void client.stopLocation(trackingClaimId).catch(() => {});
    lastSentRef.current = null;
    shareWarnedRef.current = null;
    setTrackingId(claimId);
  }

  async function act(key: string, fn: () => Promise<unknown>, success: string) {
    setBusy(key);
    try {
      await fn();
      notify(success, 'good');
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Something went wrong', 'bad');
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <h1>My claims</h1>
      <p className="sub">First to the pickup point, then to the shelter. Your route follows your location.</p>

      {surplus.map((c) => (
        <SurplusCard key={c.claimId} claim={c} data={data} clock={clock} busy={busy} act={act} />
      ))}

      {active.length === 0 && surplus.length === 0 ? (
        <div className="mt-16">
          <EmptyState
            icon="hand"
            title="No active pickups"
            hint="Claim a pickup from Open pickups and it will show up here with its lease and next step."
          />
          <button type="button" className="btn outline" onClick={() => goTab('pickups')}>
            Browse open pickups
          </button>
        </div>
      ) : (
        <div className="stack">
          {active.map((c) => {
            const label = claimBadge(c);
            const item = c.itemLabel.toLowerCase();
            const expired = c.status === 'CLAIMED' && c.expiresAt <= clock;
            const point = data.points.find((p) => p.pointId === c.pointId);
            const targetReq = data.requests.find((r) => r.shelterId === c.shelterId && r.requestId === c.requestId);
            const leaseSoon = c.status === 'CLAIMED' && c.expiresAt - clock < 5 * 60_000;
            const claimRoute = volunteerRouteForClaim(c, data, geo.fix);

            if (c.status === 'CLAIMED') {
              return (
                <article key={c.claimId} className="card feature">
                  <div className="row between">
                    <Badge tone={label.tone}>{label.text}</Badge>
                    <span className={`by${expired || leaseSoon ? ' warn' : ''}`}>
                      <Icon name="clock" size={16} />
                      Lease {expired ? 'ending…' : formatCountdown(c.expiresAt - clock)}
                    </span>
                  </div>
                  <h3>
                    {plural(c.qtyForRequest || c.qty, item)} for {c.shelterName}
                  </h3>
                  <div className="meta">
                    <Icon name="pin" size={16} />
                    <span>
                      Pick up at <b>{c.pointName}</b>
                      {point ? ` · ${point.area} · ${point.openHours}` : ''}
                    </span>
                  </div>
                  <div className="meta">
                    <Icon name="box" size={16} />
                    <span>
                      Deliver to <b>{c.shelterName}</b>
                      {targetReq ? ` · ${formatNeededBy(targetReq.neededBy, clock)}` : ''}
                    </span>
                  </div>
                  {claimRoute ? (
                    <ClaimRoutePreview
                      info={claimRoute}
                      progress={0}
                      stepLabel="Step 1 · From your location to the pickup point"
                      onClick={() => setRouteId(c.claimId)}
                    />
                  ) : (
                    <RouteLocationPrompt
                      status={geo.status}
                      leg="to-pickup"
                      target={point?.name ?? c.pointName}
                      onRetry={geo.retry}
                    />
                  )}
                  <p className="foot">
                    If you do not collect before {formatClock(c.expiresAt)}, this pickup releases itself back to the board for another
                    volunteer.
                  </p>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy !== null || expired}
                    onClick={() =>
                      act(
                        c.claimId,
                        () => client.collect(c.claimId),
                        `Collected ${plural(c.qty, item)}. Head to ${c.shelterName}.`,
                      )
                    }
                  >
                    {busy === c.claimId ? 'Saving…' : expired ? 'Lease ending…' : 'Mark collected'}
                  </button>
                </article>
              );
            }

            if (c.status === 'COLLECTED') {
              return (
                <article key={c.claimId} className="card">
                  <div className="row between">
                    <Badge tone={label.tone}>{label.text}</Badge>
                    <span className="by">
                      <Icon name="truck" size={16} />
                      Picked up {timeAgo(c.collectedAt ?? c.updatedAt, clock)}
                    </span>
                  </div>
                  <h3>
                    {plural(c.qty, item)} for {c.shelterName}
                  </h3>
                  <div className="meta">
                    <Icon name="home" size={16} />
                    <span>
                      {targetReq && targetReq.status === 'CANCELLED'
                        ? 'The shelter cancelled this request — check if these can be re-routed.'
                        : `Deliver to ${c.shelterName}. ${
                            targetReq && targetReq.delivered + c.qtyForRequest >= targetReq.qtyNeeded
                              ? 'This completes their ask.'
                              : `They still need ${targetReq?.remaining ?? '—'} more after this.`
                          }`}
                    </span>
                  </div>
                  {claimRoute ? (
                    <ClaimRoutePreview
                      info={claimRoute}
                      progress={0}
                      stepLabel="Step 2 · From your location to the shelter"
                      onClick={() => setRouteId(c.claimId)}
                    />
                  ) : (
                    <RouteLocationPrompt status={geo.status} leg="to-shelter" target={c.shelterName} onRetry={geo.retry} />
                  )}
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy !== null}
                    onClick={() =>
                      act(c.claimId, () => client.deliver(c.claimId), `Marked delivered to ${c.shelterName}. They will confirm receipt.`)
                    }
                  >
                    {busy === c.claimId ? 'Saving…' : 'Mark delivered'}
                  </button>
                </article>
              );
            }

            return (
              <article key={c.claimId} className="card">
                <div className="row between">
                  <Badge tone={label.tone}>{label.text}</Badge>
                  <span className="by">
                    <Icon name="clock" size={16} />
                    {timeAgo(c.deliveredAt ?? c.updatedAt, clock)}
                  </span>
                </div>
                <h3>
                  {plural(c.qtyForRequest || c.qty, item)} delivered to {c.shelterName}
                </h3>
                <div className="meta">
                  <Icon name="check" size={16} />
                  <span>Waiting for {c.shelterName} to confirm receipt. Nothing else to do.</span>
                </div>
                {claimRoute ? (
                  <ClaimRoutePreview info={claimRoute} progress={1} onClick={() => setRouteId(c.claimId)} />
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      {routeClaim ? (
        <RouteSheet
          claim={routeClaim}
          data={data}
          clock={clock}
          busy={busy}
          tracking={trackingClaimId === routeClaim.claimId}
          geoStatus={geo.status}
          fix={geo.fix}
          onRetryLocation={geo.retry}
          onToggleTracking={() => toggleTracking(routeClaim.claimId)}
          onClose={() => setRouteId(null)}
          onCollect={() =>
            act(
              routeClaim.claimId,
              () => client.collect(routeClaim.claimId),
              `Collected ${plural(routeClaim.qty, routeClaim.itemLabel.toLowerCase())}. Head to ${routeClaim.shelterName}.`,
            )
          }
          onDeliver={() =>
            act(
              routeClaim.claimId,
              () => client.deliver(routeClaim.claimId),
              `Marked delivered to ${routeClaim.shelterName}. They will confirm receipt.`,
            )
          }
        />
      ) : null}

      {history.length > 0 ? (
        <>
          <h2 className="sec">Recent</h2>
          <div className="card flat mt-12">
            <div className="list">
              {history.map((c) => {
                const label = claimBadge(c);
                return (
                  <div key={c.claimId} className="list-row">
                    <div className="lr-main">
                      <strong>
                        {plural(c.qtyForRequest || c.qty, c.itemLabel.toLowerCase())} → {c.shelterName}
                      </strong>
                      <span className="lr-sub">
                        {c.releaseReason === 'EXPIRED'
                          ? 'Lease lapsed before pickup; stock went back to the board'
                          : c.releaseReason === 'REQUEST_SHRUNK' || c.releaseReason === 'REQUEST_CANCELLED'
                            ? `Closed when ${c.shelterName} changed their request`
                            : `Confirmed ${timeAgo(c.confirmedAt ?? c.updatedAt, clock)}`}
                      </span>
                    </div>
                    <Badge tone={label.tone}>{label.text}</Badge>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function SurplusCard({
  claim,
  data,
  clock,
  busy,
  act,
}: {
  claim: ClaimDTO;
  data: { requests: RequestDTO[] };
  clock: number;
  busy: string | null;
  act: (key: string, fn: () => Promise<unknown>, success: string) => Promise<void>;
}) {
  const item = claim.itemLabel.toLowerCase();
  const targets = data.requests
    .filter(
      (r) =>
        r.status === 'OPEN' && r.remaining >= claim.surplus && r.category === claim.category && r.size === claim.size,
    )
    .sort((a, b) => b.score - a.score);
  return (
    <section className="notice mt-12" aria-label="Surplus items">
      <div className="nicon">
        <Icon name="alert" />
      </div>
      <Badge tone="hot">Surplus · request changed mid-route</Badge>
      <h3 className="mt-8" style={{ fontSize: 20, lineHeight: '25px' }}>
        {plural(claim.surplus, item)} no longer needed by {claim.shelterName}
      </h3>
      <p className="lead">
        You are carrying {plural(claim.qty, item)}. {claim.shelterName} cut their ask, so {plural(claim.surplus, item)} can go to the
        next shelter that needs them — no trip wasted.
      </p>
      {targets.slice(0, 2).map((t) => (
        <div key={t.requestId} className="pick-card">
          <strong>
            {t.shelterName} needs {plural(t.remaining, t.itemLabel.toLowerCase())}
          </strong>
          <span className="lr-sub">
            {t.urgency === 'urgent' ? 'Urgent · ' : ''}score {t.score}/100 · {formatNeededBy(t.neededBy, clock)}
          </span>
          <button
            type="button"
            className="btn primary sm"
            disabled={busy !== null}
            onClick={() =>
              act(
                claim.claimId,
                () => client.reroute(claim.claimId, t.shelterId, t.requestId),
                `Attached ${plural(claim.surplus, item)} to ${t.shelterName}. Deliver when you arrive.`,
              )
            }
          >
            {busy === claim.claimId ? 'Saving…' : `Attach to ${t.shelterName}`}
          </button>
        </div>
      ))}
      {targets.length === 0 ? (
        <p className="foot">No open shelter needs this many {item} right now. You can return them to {claim.pointName}.</p>
      ) : null}
      <button
        type="button"
        className="btn outline"
        disabled={busy !== null}
        onClick={() =>
          act(
            claim.claimId,
            () => client.returnToPoint(claim.claimId),
            `Returned ${plural(claim.surplus, item)} to ${claim.pointName}.`,
          )
        }
      >
        Return to {claim.pointName}
      </button>
    </section>
  );
}

/* ----------------------------- Volunteer stock --------------------------- */

function VolunteerStock({ data, clock }: ViewProps) {
  return (
    <div>
      <h1>Stock</h1>
      <p className="sub">What is free to claim at each collection point right now.</p>
      <div className="stack">
        {data.points.map((p) => {
          const free = p.stock.reduce((n, s) => n + s.available, 0);
          const reserved = p.stock.reduce((n, s) => n + s.reserved, 0);
          const rows = p.stock.filter((s) => s.available > 0 || s.reserved > 0);
          return (
            <article key={p.pointId} className="card">
              <div className="row between">
                <h3>{p.name}</h3>
                <Badge tone={free > 0 ? 'green' : 'grey'}>{free} free</Badge>
              </div>
              <div className="meta">
                <Icon name="pin" size={16} />
                <span>
                  {p.area} · {p.openHours}
                  {reserved > 0 ? ` · ${reserved} reserved for pickup` : ''}
                </span>
              </div>
              {rows.length === 0 ? (
                <p className="note mt-8">Nothing on the shelf right now.</p>
              ) : (
                <div className="list">
                  {rows.map((s) => (
                    <div key={s.sku} className="stock-line">
                      <div>
                        <strong>{itemOption(s.sku)?.short ?? s.sku}</strong>
                        <span className="sm">
                          {s.reserved > 0 ? `${s.reserved} reserved for pickup` : `logged ${timeAgo(s.updatedAt, clock)}`}
                        </span>
                      </div>
                      <div className="stock-nums">
                        <b>{s.available}</b>
                        <span>free</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
      <p className="foot">Pickups reserve stock from the point nearest the shelter; a lease lapses automatically after 45 minutes.</p>
    </div>
  );
}
