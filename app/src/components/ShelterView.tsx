import { useState } from 'react';
import { client } from '../api';
import {
  formatCountdown,
  formatNeededBy,
  haversineKm,
  plural,
  round1,
  timeAgo,
} from '../format';
import type { GeoFix } from '../route';
import type { Category, ClaimDTO, RequestDTO } from '../types';
import { ClaimRoutePreview, routeForClaim } from './ClaimRoute';
import type { ViewProps } from './props';
import { Badge, EmptyState, HoldButton, Icon, LiquidButton, Magnetic, ProgressButton, Sheet, Stepper, Track } from './ui';

const HOUR = 3_600_000;

const CATS: { id: Category; label: string }[] = [
  { id: 'BLANKET', label: 'Blankets' },
  { id: 'JACKET', label: 'Jackets' },
  { id: 'CAP', label: 'Caps' },
  { id: 'SOCKS', label: 'Socks' },
];

const SOON = [
  { label: 'Tonight', ms: 3 * HOUR },
  { label: 'Tomorrow', ms: 12 * HOUR },
  { label: 'This week', ms: 3 * 24 * HOUR },
];

const SIZES: { id: 'adult' | 'child'; label: string }[] = [
  { id: 'adult', label: 'Adults' },
  { id: 'child', label: 'Children' },
];

function neededByText(ts: number): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

export function ShelterView({ data, userId, clock, refresh, notify, tab }: ViewProps & { tab: string }) {
  if (tab === 'arrivals') return <ShelterArrivals data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} />;
  if (tab === 'history') return <ShelterHistory data={data} clock={clock} />;
  return <ShelterRequests data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} />;
}

/* ------------------------------- Requests -------------------------------- */

type ShelterBaseProps = Pick<ViewProps, 'data' | 'userId' | 'clock' | 'refresh' | 'notify'>;

function ShelterRequests({ data, userId, clock, refresh, notify }: ShelterBaseProps) {
  const myShelterId = data.me.shelterId ?? '';
  const mine = data.requests.filter((r) => r.shelterId === myShelterId);
  const open = mine
    .filter((r) => r.status === 'OPEN')
    .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
  const closedCount = mine.length - open.length;

  const [cat, setCat] = useState<Category>('BLANKET');
  const [size, setSize] = useState<'adult' | 'child'>('adult');
  const [qty, setQty] = useState(10);
  const [urgency, setUrgency] = useState<'urgent' | 'normal'>('urgent');
  const [soonMs, setSoonMs] = useState(SOON[0]!.ms);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const sized = cat === 'BLANKET' || cat === 'JACKET';
  const effSize = sized ? size : 'free';

  async function create(): Promise<boolean> {
    setBusy('new');
    try {
      await client.createRequest({
        category: cat,
        size: effSize,
        qtyNeeded: qty,
        urgency,
        neededBy: clock + soonMs,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setNote('');
      setQty(10);
      notify('Request posted. Volunteers can now claim pickups for it.', 'good');
      await refresh();
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not post request', 'bad');
      return false;
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <h1>Requests</h1>
      <p className="sub">{data.me.shelterName ?? 'Your shelter'} · tell volunteers what tonight needs.</p>

      <section className="panel">
        <div>
          <div className="lbl" id="need-type-lbl">
            What do you need?
          </div>
          <div className="seg four" role="radiogroup" aria-labelledby="need-type-lbl">
            {CATS.map((c) => (
              <button
                type="button"
                role="radio"
                aria-checked={cat === c.id}
                key={c.id}
                className={`opt${cat === c.id ? ' on' : ''}`}
                onClick={() => setCat(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>
          {sized ? (
            <div className="seg" role="radiogroup" aria-label="Size">
              {SIZES.map((s) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={size === s.id}
                  key={s.id}
                  className={`opt${size === s.id ? ' on' : ''}`}
                  onClick={() => setSize(s.id)}
                >
                  {size === s.id ? <Icon name="check" /> : null}
                  {s.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="row between">
          <div>
            <div className="lbl">How many?</div>
            <p className="note">Up to 500 per request.</p>
          </div>
          <Stepper value={qty} min={1} max={500} onChange={setQty} label="items" />
        </div>

        <div>
          <div className="lbl" id="need-soon-lbl">
            How soon?
          </div>
          <div className="seg" role="radiogroup" aria-labelledby="need-soon-lbl">
            {SOON.map((s) => (
              <button
                type="button"
                role="radio"
                aria-checked={soonMs === s.ms}
                key={s.label}
                className={`opt${soonMs === s.ms ? ' on' : ''}`}
                onClick={() => setSoonMs(s.ms)}
              >
                {soonMs === s.ms ? <Icon name="check" /> : null}
                {s.label}
              </button>
            ))}
          </div>
          <p className="note mt-8">Needed by {neededByText(clock + soonMs)}.</p>
        </div>

        <div>
          <div className="lbl" id="need-pri-lbl">
            Priority
          </div>
          <div className="seg" role="radiogroup" aria-labelledby="need-pri-lbl">
            <button
              type="button"
              role="radio"
              aria-checked={urgency === 'urgent'}
              className={`opt${urgency === 'urgent' ? ' on' : ''}`}
              onClick={() => setUrgency('urgent')}
            >
              {urgency === 'urgent' ? <Icon name="check" /> : null}
              Urgent
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={urgency === 'normal'}
              className={`opt${urgency === 'normal' ? ' on' : ''}`}
              onClick={() => setUrgency('normal')}
            >
              {urgency === 'normal' ? <Icon name="check" /> : null}
              Normal
            </button>
          </div>
        </div>

        <label className="field">
          <span className="lbl">Note for volunteers (optional)</span>
          <textarea
            className="inp"
            rows={2}
            maxLength={180}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Elderly men on the first floor; blankets before midnight."
          />
        </label>

        <Magnetic block>
          <ProgressButton onClick={create} disabled={busy === 'new'} loadingLabel="Posting…" successLabel="Request posted">
            Post request
          </ProgressButton>
        </Magnetic>
      </section>

      <h2 className="sec">Open requests</h2>
      {open.length === 0 ? (
        <div className="mt-12">
          <EmptyState
            icon="list"
            title="No open requests"
            hint="Post what you need above — volunteers see it on their board straight away."
          />
        </div>
      ) : (
        <div className="stack">
          {open.map((r) => (
            <ShelterRequestCard
              key={r.requestId}
              request={r}
              userId={userId}
              clock={clock}
              refresh={refresh}
              notify={notify}
              busy={busy}
              setBusy={setBusy}
            />
          ))}
        </div>
      )}
      {closedCount > 0 ? (
        <p className="foot">
          {plural(closedCount, 'closed requests')} in History, with what was delivered or released.
        </p>
      ) : null}
    </div>
  );
}

function ShelterRequestCard({
  request: r,
  userId,
  clock,
  refresh,
  notify,
  busy,
  setBusy,
}: {
  request: RequestDTO;
  userId: string;
  clock: number;
  refresh: () => Promise<void>;
  notify: ViewProps['notify'];
  busy: string | null;
  setBusy: (b: string | null) => void;
}) {
  const [qtyDraft, setQtyDraft] = useState<number | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const draft = qtyDraft ?? r.qtyNeeded;
  const item = r.itemLabel.toLowerCase();
  const coveredPct = r.qtyNeeded > 0 ? ((r.delivered + r.committed) / r.qtyNeeded) * 100 : 0;
  const overdue = r.neededBy < clock && r.remaining > 0;

  async function save(patch: { qtyNeeded?: number; urgency?: 'urgent' | 'normal' }, key: string): Promise<boolean> {
    setBusy(key);
    try {
      const res = await client.editRequest(r.requestId, { shelterId: r.shelterId, ...patch });
      const parts: string[] = [];
      if (res.surplusClaimIds.length > 0) {
        parts.push(
          `a volunteer already carrying ${res.surplusClaimIds.length > 1 ? 'extras' : 'extra'} can now re-route the surplus to another shelter`,
        );
      }
      if (res.affectedClaimIds.length > 0) {
        parts.push(`${res.affectedClaimIds.length} pickup${res.affectedClaimIds.length === 1 ? '' : 's'} adjusted automatically`);
      }
      notify(parts.length ? `Request updated — ${parts.join('; ')}.` : 'Request updated.', 'good');
      setQtyDraft(null);
      await refresh();
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update request', 'bad');
      await refresh();
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    setBusy(`${r.requestId}:cancel`);
    try {
      const res = await client.cancelRequest(r.requestId, r.shelterId);
      notify(
        res.surplusClaimIds.length
          ? 'Request cancelled. A volunteer already carrying items has been asked to take them to the next shelter.'
          : 'Request cancelled. Any uncollected pickups were released back to the board.',
        'good',
      );
      setConfirmCancel(false);
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not cancel request', 'bad');
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="card">
      <div className="row between">
        <Badge tone={r.urgency === 'urgent' ? 'hot' : 'grey'}>{r.urgency === 'urgent' ? 'Urgent' : 'Normal'}</Badge>
        <span className={`by${overdue ? ' warn' : ''}`}>
          <Icon name="clock" size={16} />
          {formatNeededBy(r.neededBy, clock)}
        </span>
      </div>
      <h3>{plural(r.qtyNeeded, item)}</h3>
      {r.note ? <p className="note">“{r.note}”</p> : null}

      <Track
        pct={coveredPct}
        warn={r.urgency === 'urgent' && r.remaining > 0}
        label={`${r.delivered + r.committed} of ${r.qtyNeeded} covered`}
      />
      <p className="bar-sub">
        <b className="ink">{r.delivered}</b> delivered · <b className="ink">{r.committed}</b> on the way ·{' '}
        <b className="ink">{r.remaining}</b> still open · score {r.score}/100
      </p>

      <div className="row between mt-12">
        <div>
          <div className="lbl">Change how many you need</div>
          <p className="note">
            {r.committed + r.delivered > 0
              ? `${r.committed + r.delivered} already covered — pickups adjust themselves.`
              : `Waited ${r.parts.hoursWaiting < 1 ? `${Math.round(r.parts.hoursWaiting * 60)}m` : `${r.parts.hoursWaiting}h`} so far.`}
          </p>
        </div>
        <Stepper value={draft} min={1} max={500} onChange={setQtyDraft} label={item} disabled={busy !== null} />
      </div>

      {draft !== r.qtyNeeded ? (
        <ProgressButton
          className="btn primary sm"
          disabled={busy !== null}
          onClick={() => save({ qtyNeeded: draft }, `${r.requestId}:qty`)}
          loadingLabel="Saving…"
          successLabel="Saved"
        >
          {`Save new need of ${draft}`}
        </ProgressButton>
      ) : null}

      <div className="btn-row">
        {r.urgency === 'urgent' ? (
          <button
            type="button"
            className="btn ghost sm"
            disabled={busy !== null}
            onClick={() => save({ urgency: 'normal' }, `${r.requestId}:urg`)}
          >
            Mark normal
          </button>
        ) : (
          <button
            type="button"
            className="btn outline sm"
            disabled={busy !== null}
            onClick={() => save({ urgency: 'urgent' }, `${r.requestId}:urg`)}
          >
            <Icon name="alert" /> Mark urgent
          </button>
        )}
        <button type="button" className="btn danger sm" disabled={busy !== null} onClick={() => setConfirmCancel(true)}>
          Cancel request
        </button>
      </div>

      <Sheet open={confirmCancel} onClose={() => setConfirmCancel(false)} tone="warn" title="Cancel this request?">
        <p className="lead">
          {plural(r.qtyNeeded, item)} for {r.shelterName} will be withdrawn.
        </p>
        <ul className="bullets">
          <li>Pickups claimed but not yet collected are released back to the collection point and the board.</li>
          <li>Items a volunteer is already carrying become surplus they can hand to another shelter.</li>
          {r.delivered > 0 ? <li>{r.delivered} already delivered stay recorded.</li> : null}
        </ul>
        <div className="btn-row">
          <button type="button" className="btn ghost" onClick={() => setConfirmCancel(false)}>
            Keep request
          </button>
          <HoldButton
            className="btn danger-solid"
            holdMs={850}
            confirmLabel="Keep holding to cancel…"
            disabled={busy !== null}
            onConfirm={() => void cancel()}
          >
            {busy === `${r.requestId}:cancel` ? 'Cancelling…' : 'Hold to cancel request'}
          </HoldButton>
        </div>
        <p className="form-note center">Hold the button for a moment so nobody cancels a shelter request by accident.</p>
      </Sheet>
    </article>
  );
}

/* ------------------------------- Arrivals -------------------------------- */

function claimBadge(c: ClaimDTO): { text: string; tone: 'hot' | 'green' | 'grey' } {
  if (c.status === 'CLAIMED') return { text: 'Reserved', tone: 'grey' };
  if (c.status === 'COLLECTED') return { text: 'On the way', tone: 'green' };
  if (c.status === 'DELIVERED') return { text: 'Confirm receipt', tone: 'hot' };
  if (c.status === 'CONFIRMED') return { text: 'Confirmed', tone: 'green' };
  if (c.releaseReason === 'EXPIRED') return { text: 'Lease expired', tone: 'grey' };
  if (c.releaseReason === 'RETURNED_TO_POINT') return { text: 'Returned to point', tone: 'grey' };
  return { text: 'Released', tone: 'grey' };
}

function ShelterArrivals({ data, userId, clock, refresh, notify }: ShelterBaseProps) {
  const myShelterId = data.me.shelterId ?? '';
  const mine = data.claims.filter((c) => c.shelterId === myShelterId && !c.isSurplus);
  const toConfirm = mine.filter((c) => c.status === 'DELIVERED');
  const onTheWay = mine.filter((c) => c.status === 'CLAIMED' || c.status === 'COLLECTED');
  const [busy, setBusy] = useState<string | null>(null);

  async function confirm(c: ClaimDTO) {
    setBusy(c.claimId);
    try {
      await client.confirm(c.claimId);
      notify(`Receipt confirmed for ${plural(c.qtyForRequest, c.itemLabel.toLowerCase())}. Thank you!`, 'good');
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not confirm receipt', 'bad');
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <h1>Arrivals</h1>
      <p className="sub">{data.me.shelterName ?? 'Your shelter'} · confirm what actually arrived.</p>

      {toConfirm.length === 0 && onTheWay.length === 0 ? (
        <div className="mt-16">
          <EmptyState
            icon="truck"
            title="No pickups promised yet"
            hint="When a volunteer claims a pickup for one of your requests, it shows up here."
          />
        </div>
      ) : null}

      {toConfirm.length > 0 ? (
        <div className="stack">
          {toConfirm.map((c) => {
            const item = c.itemLabel.toLowerCase();
            const badge = claimBadge(c);
            return (
              <article key={c.claimId} className="card feature">
                <div className="row between">
                  <Badge tone={badge.tone}>{badge.text}</Badge>
                  <span className="by">
                    <Icon name="clock" size={16} />
                    {timeAgo(c.deliveredAt ?? c.updatedAt, clock)}
                  </span>
                </div>
                <h3>
                  {plural(c.qtyForRequest || c.qty, item)} from {c.volunteerName}
                </h3>
                <div className="meta">
                  <Icon name="pin" size={16} />
                  <span>
                    Picked up from <b>{c.pointName}</b>
                  </span>
                </div>
                <div className="meta">
                  <Icon name="home" size={16} />
                  <span>
                    Marked delivered by <b>{c.volunteerName}</b>
                    {c.surplus > 0 ? ` · ${c.surplus} extra re-routed elsewhere` : ''}
                  </span>
                </div>
                <Magnetic block>
                  <LiquidButton
                    variant="solid"
                    onClick={() => void confirm(c)}
                    busy={busy === c.claimId}
                    busyLabel="Confirming…"
                    disabled={busy !== null}
                  >
                    Confirm receipt
                  </LiquidButton>
                </Magnetic>
              </article>
            );
          })}
        </div>
      ) : null}

      {onTheWay.length > 0 ? (
        <>
          <h2 className="sec">On the way</h2>
          <div className="stack">
            {onTheWay.map((c) => {
              const item = c.itemLabel.toLowerCase();
              const badge = claimBadge(c);
              const info = routeForClaim(c, data);
              const req = data.requests.find((r) => r.shelterId === c.shelterId && r.requestId === c.requestId);
              const hasLoc =
                typeof c.locationAt === 'number' &&
                typeof c.volunteerLat === 'number' &&
                typeof c.volunteerLng === 'number';
              // A ping older than two minutes means the phone stopped sharing (tab closed, GPS lost).
              const fresh = hasLoc && clock - c.locationAt! < 120_000;
              const fix: GeoFix | null = fresh
                ? { lat: c.volunteerLat!, lng: c.volunteerLng!, accuracyM: c.locationAccuracyM ?? 0, at: c.locationAt! }
                : null;
              const kmAway = fix && req ? round1(haversineKm(fix.lat, fix.lng, req.lat, req.lng)) : null;
              const ageSec = hasLoc ? Math.max(0, Math.round((clock - c.locationAt!) / 1000)) : 0;
              return (
                <article key={c.claimId} className="card">
                  <div className="row between">
                    <Badge tone={badge.tone}>{badge.text}</Badge>
                    <span className="by">
                      <Icon name="clock" size={16} />
                      {c.status === 'CLAIMED'
                        ? `Lease ${formatCountdown(Math.max(0, c.expiresAt - clock))} left`
                        : `Collected ${timeAgo(c.collectedAt ?? c.updatedAt, clock)}`}
                    </span>
                  </div>
                  <h3>
                    {plural(c.qtyForRequest, item)} with {c.volunteerName}
                  </h3>
                  <div className="meta">
                    <Icon name="pin" size={16} />
                    <span>
                      {c.status === 'CLAIMED' ? (
                        <>
                          Reserved at <b>{c.pointName}</b> · waiting for pickup
                        </>
                      ) : (
                        <>
                          Picked up from <b>{c.pointName}</b> · heading to {c.shelterName}
                        </>
                      )}
                    </span>
                  </div>
                  {info ? (
                    <ClaimRoutePreview
                      info={info}
                      progress={c.status === 'CLAIMED' ? 0 : 0.5}
                      fix={fix}
                      fixLabel={fix ? `${c.volunteerName.split(' ')[0]} · live` : undefined}
                      height={156}
                    />
                  ) : null}
                  {fix && kmAway !== null ? (
                    <p className="live-line">
                      <span className="live-state">
                        <i className="live-dot" />
                        Live location
                      </span>{' '}
                      <b>{kmAway} km away</b> · updated {ageSec < 5 ? 'just now' : `${ageSec}s ago`}
                    </p>
                  ) : hasLoc ? (
                    <p className="live-line muted">
                      <Icon name="pin" size={14} /> Last seen {timeAgo(c.locationAt!, clock)} · sharing is off now
                    </p>
                  ) : c.status === 'COLLECTED' ? (
                    <p className="live-line muted">
                      Live location not shared. The map follows the pickup status and updates when they mark delivered.
                    </p>
                  ) : null}
                </article>
              );
            })}
          </div>
        </>
      ) : null}

      <p className="foot">
        Live dots come from the volunteer's browser GPS while they keep sharing; the map preview always shows the road route from real
        coordinates. Confirming receipt marks the pickup delivered on the impact dashboard — the last step of the claim → delivered
        measure.
      </p>
    </div>
  );
}

/* -------------------------------- History -------------------------------- */

function ShelterHistory({ data, clock }: { data: ViewProps['data']; clock: number }) {
  const myShelterId = data.me.shelterId ?? '';
  const myRequests = data.requests.filter((r) => r.shelterId === myShelterId);
  const closedRequests = myRequests
    .filter((r) => r.status !== 'OPEN')
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const mine = data.claims.filter((c) => c.shelterId === myShelterId && !c.isSurplus);
  const history = mine
    .filter((c) => c.status === 'CONFIRMED' || c.status === 'RELEASED')
    .sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div>
      <h1>History</h1>
      <p className="sub">{data.me.shelterName ?? 'Your shelter'} · closed requests and confirmed deliveries.</p>

      <h2 className="sec">Closed requests</h2>
      {closedRequests.length === 0 ? (
        <div className="mt-12">
          <EmptyState icon="list" title="Nothing closed yet" hint="Fulfilled and cancelled requests will be kept here." />
        </div>
      ) : (
        <div className="stack">
          {closedRequests.map((r) => {
            const item = r.itemLabel.toLowerCase();
            const cancelled = r.status === 'CANCELLED';
            return (
              <article key={r.requestId} className={`card${cancelled ? ' done' : ''}`}>
                <div className="row between">
                  <Badge tone={cancelled ? 'grey' : 'green'} icon={cancelled ? undefined : 'check'}>
                    {cancelled ? 'Cancelled' : 'Fulfilled'}
                  </Badge>
                  <span className="by">
                    <Icon name="clock" size={16} />
                    {timeAgo(r.updatedAt, clock)}
                  </span>
                </div>
                <h3>{plural(r.qtyNeeded, item)}</h3>
                <div className="meta">
                  <Icon name={cancelled ? 'x' : 'check'} size={16} />
                  <span>
                    {cancelled
                      ? `${r.delivered} delivered before it was withdrawn.`
                      : `All ${r.qtyNeeded} delivered and confirmed by the shelter.`}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <h2 className="sec">Pickups</h2>
      {history.length === 0 ? (
        <div className="mt-12">
          <EmptyState icon="clock" title="No finished pickups yet" hint="Confirmed and released pickups appear here." />
        </div>
      ) : (
        <div className="card flat mt-12">
          <div className="list">
            {history.map((c) => {
              const badge = claimBadge(c);
              const item = c.itemLabel.toLowerCase();
              return (
                <div key={c.claimId} className="list-row">
                  <div className="lr-main">
                    <strong>
                      {plural(c.qtyForRequest || c.qty, item)} · {c.volunteerName}
                    </strong>
                    <span className="lr-sub">
                      {c.status === 'CONFIRMED'
                        ? `Confirmed ${timeAgo(c.confirmedAt ?? c.updatedAt, clock)} · from ${c.pointName}`
                        : `Released ${timeAgo(c.releasedAt ?? c.updatedAt, clock)}${
                            c.releaseReason ? ` · ${c.releaseReason.replaceAll('_', ' ').toLowerCase()}` : ''
                          }`}
                    </span>
                  </div>
                  <Badge tone={badge.tone}>{badge.text}</Badge>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <p className="foot">History keeps every pickup the shelter confirmed or that lapsed back to the board.</p>
    </div>
  );
}
