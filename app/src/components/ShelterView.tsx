import { useState } from 'react';
import { client } from '../api';
import {
  ITEM_OPTIONS,
  formatClock,
  formatCountdown,
  formatNeededBy,
  plural,
  skuOf,
  timeAgo,
} from '../format';
import type { Bootstrap, ClaimDTO, RequestDTO } from '../types';
import type { ViewProps } from './props';
import { EmptyState, Icon, NeedBar, Pill, Sheet } from './ui';

const HOUR = 3_600_000;

export function ShelterView({ data, userId, clock, refresh, notify, goTab, tab }: ViewProps & { tab: string }) {
  if (tab === 'pickups') return <ShelterPickups data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} goTab={goTab} />;
  return <ShelterRequests data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} goTab={goTab} />;
}

function NeededBySelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const options = [
    { label: 'Tonight (within 3 hours)', ms: 3 * HOUR },
    { label: 'Tomorrow morning (12 hours)', ms: 12 * HOUR },
    { label: 'Within 2 days', ms: 36 * HOUR },
  ];
  const active = options.find((o) => Math.abs(value - o.ms) < 1000) ?? options[0];
  return (
    <div className="segmented">
      {options.map((o) => (
        <button
          type="button"
          key={o.ms}
          className={active.ms === o.ms ? 'is-active' : ''}
          onClick={() => onChange(o.ms)}
        >
          {o.label.split(' (')[0]}
        </button>
      ))}
    </div>
  );
}

function ShelterRequests({ data, userId, clock, refresh, notify }: ViewProps) {
  const myShelterId = data.me.shelterId ?? '';
  const mine = data.requests
    .filter((r) => r.shelterId === myShelterId)
    .sort((a, b) => {
      const rank = (r: RequestDTO) => (r.status === 'OPEN' ? 0 : 1);
      return rank(a) - rank(b) || b.score - a.score || b.updatedAt - a.updatedAt;
    });

  const [showNew, setShowNew] = useState(false);
  const [itemIdx, setItemIdx] = useState(0);
  const [qty, setQty] = useState(10);
  const [urgency, setUrgency] = useState<'urgent' | 'normal'>('urgent');
  const [neededIn, setNeededIn] = useState(3 * HOUR);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  async function create() {
    const opt = ITEM_OPTIONS[itemIdx];
    setBusy('new');
    try {
      await client.createRequest(userId, {
        category: opt.category,
        size: opt.size,
        qtyNeeded: qty,
        urgency,
        neededBy: clock + neededIn,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setShowNew(false);
      setNote('');
      setQty(10);
      notify('Request posted. Volunteers can now claim pickups for it.', 'good');
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not post request', 'bad');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      <section className="board-head">
        <div>
          <p className="eyebrow">{data.me.shelterName ?? 'Shelter'} · {data.me.name}</p>
          <h2 className="display">Tell volunteers what tonight needs</h2>
        </div>
        <button className="btn btn-warm" onClick={() => setShowNew(true)}>
          + New request
        </button>
      </section>

      {mine.length === 0 ? (
        <EmptyState icon="home" title="No requests yet" hint="Post what your shelter needs tonight — blankets, jackets, caps or socks." />
      ) : (
        <div className="stack">
          {mine.map((r) => (
            <ShelterRequestCard key={r.requestId} request={r} userId={userId} clock={clock} refresh={refresh} notify={notify} busy={busy} setBusy={setBusy} />
          ))}
        </div>
      )}

      <Sheet
        open={showNew}
        onClose={() => setShowNew(false)}
        title={
          <span className="sheet-title">
            <span className="good-badge">
              <Icon name="home" size={18} />
            </span>
            Post a request
          </span>
        }
      >
        <div className="form-grid">
          <label className="field">
            <span>What do you need?</span>
            <select value={itemIdx} onChange={(e) => setItemIdx(Number(e.target.value))}>
              {ITEM_OPTIONS.map((o, i) => (
                <option key={skuOf(o.category, o.size)} value={i}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>How many?</span>
            <div className="stepper wide">
              <button className="step-btn" type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Less">
                −
              </button>
              <output>{qty}</output>
              <button className="step-btn" type="button" onClick={() => setQty((q) => Math.min(100, q + 1))} aria-label="More">
                +
              </button>
            </div>
          </label>
          <div className="field">
            <span>How soon?</span>
            <NeededBySelect value={neededIn} onChange={setNeededIn} />
          </div>
          <div className="field">
            <span>Priority</span>
            <div className="segmented">
              <button type="button" className={urgency === 'urgent' ? 'is-active is-urgent' : ''} onClick={() => setUrgency('urgent')}>
                Urgent
              </button>
              <button type="button" className={urgency === 'normal' ? 'is-active' : ''} onClick={() => setUrgency('normal')}>
                Normal
              </button>
            </div>
          </div>
          <label className="field">
            <span>Note for volunteers (optional)</span>
            <textarea rows={2} maxLength={180} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Elderly men on the first floor; blankets before midnight." />
          </label>
          <button className="btn btn-warm btn-lg" disabled={busy === 'new'} onClick={create}>
            {busy === 'new' ? 'Posting…' : `Post ${plural(qty, ITEM_OPTIONS[itemIdx].short.toLowerCase())}`}
          </button>
        </div>
      </Sheet>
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

  async function save(patch: { qtyNeeded?: number; urgency?: 'urgent' | 'normal' }, key: string) {
    setBusy(key);
    try {
      const res = await client.editRequest(userId, r.requestId, { shelterId: r.shelterId, ...patch });
      const parts: string[] = [];
      if (res.surplusClaimIds.length > 0) {
        parts.push(`a volunteer already carrying ${res.surplusClaimIds.length > 1 ? 'extras' : 'extra'} can now re-route the surplus to another shelter`);
      }
      if (res.affectedClaimIds.length > 0) {
        parts.push(`${res.affectedClaimIds.length} pickup${res.affectedClaimIds.length === 1 ? '' : 's'} adjusted automatically`);
      }
      notify(parts.length ? `Request updated — ${parts.join('; ')}.` : 'Request updated.', 'good');
      setQtyDraft(null);
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update request', 'bad');
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    setBusy(`${r.requestId}:cancel`);
    try {
      const res = await client.cancelRequest(userId, r.requestId, r.shelterId);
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

  const isClosed = r.status === 'CANCELLED';
  const isFulfilled = r.status === 'FULFILLED';

  return (
    <article className={`card request-card ${r.urgency === 'urgent' && !isClosed && !isFulfilled ? 'is-urgent' : ''} ${isClosed ? 'is-cancelled' : ''}`}>
      <div className="request-top">
        <div className="request-main">
          <div className="row wrap gap-6">
            {isClosed ? (
              <Pill tone="muted">Cancelled</Pill>
            ) : isFulfilled ? (
              <Pill tone="good" icon="check">
                Fulfilled
              </Pill>
            ) : r.urgency === 'urgent' ? (
              <Pill tone="hot" icon="flame">
                Urgent
              </Pill>
            ) : (
              <Pill tone="cool">Normal</Pill>
            )}
            <Pill tone="muted" icon="clock">
              {isClosed ? `closed ${timeAgo(r.updatedAt, clock)}` : formatNeededBy(r.neededBy, clock)}
            </Pill>
            {!isClosed ? <span className="muted small">waited {r.parts.hoursWaiting < 1 ? `${Math.round(r.parts.hoursWaiting * 60)}m` : `${r.parts.hoursWaiting}h`}</span> : null}
          </div>
          <h3>
            {plural(r.qtyNeeded, r.itemLabel.toLowerCase())}
            {!isClosed ? <span className="muted"> · {r.delivered} delivered · {r.committed} on the way · {r.remaining} open</span> : null}
          </h3>
          {r.note ? <p className="note">“{r.note}”</p> : null}
        </div>
        {!isClosed && !isFulfilled ? <span className="score-chip">score {r.score}</span> : null}
      </div>

      {!isClosed ? (
        <div className="progress-row">
          <NeedBar delivered={r.delivered} committed={r.committed} needed={r.qtyNeeded} />
        </div>
      ) : null}

      {!isClosed ? (
        <div className="editor-row">
          <div className="field-inline">
            <span className="fact-label">Need</span>
            <div className="stepper">
              <button className="step-btn" type="button" disabled={draft <= 1} onClick={() => setQtyDraft(Math.max(1, draft - 1))} aria-label="Less">
                −
              </button>
              <output>{draft}</output>
              <button className="step-btn" type="button" disabled={draft >= 100} onClick={() => setQtyDraft(Math.min(100, draft + 1))} aria-label="More">
                +
              </button>
            </div>
            <button
              className="btn btn-primary btn-sm"
              disabled={draft === r.qtyNeeded || busy !== null}
              onClick={() => save({ qtyNeeded: draft }, `${r.requestId}:qty`)}
            >
              {busy === `${r.requestId}:qty` ? 'Saving…' : draft === r.qtyNeeded ? 'Saved' : `Save ${draft}`}
            </button>
          </div>
          <div className="editor-actions">
            {r.urgency === 'urgent' ? (
              <button
                className="btn btn-ghost btn-sm"
                disabled={busy !== null}
                onClick={() => save({ urgency: 'normal' }, `${r.requestId}:urg`)}
              >
                Mark normal
              </button>
            ) : (
              <button
                className="btn btn-ghost btn-sm"
                disabled={busy !== null}
                onClick={() => save({ urgency: 'urgent' }, `${r.requestId}:urg`)}
              >
                <Icon name="flame" size={14} /> Mark urgent
              </button>
            )}
            {r.status === 'OPEN' ? (
              <button className="btn btn-danger-ghost btn-sm" disabled={busy !== null} onClick={() => setConfirmCancel(true)}>
                Cancel request
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <Sheet
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        tone="warn"
        title={
          <span className="sheet-title">
            <span className="warn-badge">
              <Icon name="alert" size={18} />
            </span>
            Cancel this request?
          </span>
        }
      >
        <p className="conflict-message">
          {plural(r.qtyNeeded, r.itemLabel.toLowerCase())} for {dataShelterName(r)} will be withdrawn.
        </p>
        <ul className="plain-list">
          <li>Pickups claimed but not yet collected are released back to the collection point and the board.</li>
          <li>Items a volunteer is already carrying become surplus they can hand to another shelter.</li>
          {r.delivered > 0 ? <li>{r.delivered} already delivered stay recorded.</li> : null}
        </ul>
        <div className="sheet-actions">
          <button className="btn btn-ghost" onClick={() => setConfirmCancel(false)}>
            Keep request
          </button>
          <button className="btn btn-danger" disabled={busy !== null} onClick={cancel}>
            {busy === `${r.requestId}:cancel` ? 'Cancelling…' : 'Yes, cancel request'}
          </button>
        </div>
      </Sheet>
    </article>
  );
}

function dataShelterName(r: RequestDTO): string {
  return r.shelterName;
}

function shelterClaimTone(c: ClaimDTO): { text: string; tone: 'hot' | 'warm' | 'good' | 'cool' | 'muted' } {
  if (c.status === 'CLAIMED') return { text: 'Claimed · not collected yet', tone: 'warm' };
  if (c.status === 'COLLECTED') return { text: 'Collected · on the way', tone: 'cool' };
  if (c.status === 'DELIVERED') return { text: 'Delivered · confirm receipt', tone: 'warm' };
  if (c.status === 'CONFIRMED') return { text: 'Confirmed', tone: 'good' };
  return { text: `Released${c.releaseReason ? ` · ${c.releaseReason.replaceAll('_', ' ').toLowerCase()}` : ''}`, tone: 'muted' };
}

function ShelterPickups({ data, userId, clock, refresh, notify }: ViewProps) {
  const myShelterId = data.me.shelterId ?? '';
  const mine = data.claims.filter((c) => c.shelterId === myShelterId && !c.isSurplus);
  const toConfirm = mine.filter((c) => c.status === 'DELIVERED');
  const onTheWay = mine.filter((c) => c.status === 'CLAIMED' || c.status === 'COLLECTED');
  const history = mine.filter((c) => c.status === 'CONFIRMED' || c.status === 'RELEASED');
  const [busy, setBusy] = useState<string | null>(null);

  async function confirm(c: ClaimDTO) {
    setBusy(c.claimId);
    try {
      await client.confirm(userId, c.claimId);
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
    <div className="stack">
      <section className="board-head">
        <div>
          <p className="eyebrow">Incoming pickups</p>
          <h2 className="display">Confirm what actually arrived</h2>
        </div>
      </section>

      {toConfirm.length === 0 && onTheWay.length === 0 ? (
        <EmptyState icon="truck" title="No pickups promised yet" hint="When a volunteer claims a pickup for your request, it appears here." />
      ) : null}

      {toConfirm.map((c) => (
        <article key={c.claimId} className="card pickup-card confirm-card">
          <div className="pickup-head">
            <div>
              <Pill tone="warm" icon="box">
                Delivered · confirm receipt
              </Pill>
              <h3>
                {plural(c.qtyForRequest, c.itemLabel.toLowerCase())} from {c.volunteerName}
              </h3>
              <p className="muted">
                Pickup at {c.pointName} · marked delivered {timeAgo(c.deliveredAt ?? c.updatedAt, clock)}
              </p>
            </div>
            <button className="btn btn-warm" disabled={busy !== null} onClick={() => confirm(c)}>
              {busy === c.claimId ? 'Confirming…' : 'Confirm receipt'}
            </button>
          </div>
        </article>
      ))}

      {onTheWay.length > 0 ? (
        <section className="card soft">
          <h3 className="section-title">On the way</h3>
          <div className="mini-list">
            {onTheWay.map((c) => {
              const st = shelterClaimTone(c);
              return (
                <div key={c.claimId} className="mini-row">
                  <div className="mini-row-text">
                    <strong>
                      {plural(c.qtyForRequest, c.itemLabel.toLowerCase())} · {c.volunteerName}
                    </strong>
                    <span className="muted">
                      {st.text}
                      {c.status === 'CLAIMED' ? ` · lease ${formatCountdown(Math.max(0, c.expiresAt - clock))} · ${c.pointName}` : ` · collected ${timeAgo(c.collectedAt ?? c.updatedAt, clock)}`}
                    </span>
                  </div>
                  <Pill tone={st.tone}>{c.status === 'CLAIMED' ? 'Claimed' : 'On the way'}</Pill>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {history.length > 0 ? (
        <section className="card soft">
          <h3 className="section-title">Recent</h3>
          <div className="mini-list">
            {history.map((c) => {
              const st = shelterClaimTone(c);
              return (
                <div key={c.claimId} className="mini-row">
                  <div className="mini-row-text">
                    <strong>
                      {plural(c.qtyForRequest || c.qty, c.itemLabel.toLowerCase())} · {c.volunteerName}
                    </strong>
                    <span className="muted">
                      {c.status === 'CONFIRMED'
                        ? `Confirmed ${timeAgo(c.confirmedAt ?? c.updatedAt, clock)}`
                        : `Released ${timeAgo(c.releasedAt ?? c.updatedAt, clock)}`}
                    </span>
                  </div>
                  <Pill tone={st.tone}>{st.text}</Pill>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function _unusedBootstrap(_b: Bootstrap) {
  /* keep type import used */
}
