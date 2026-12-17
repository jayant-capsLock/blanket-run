import { useMemo, useState } from 'react';
import { ClaimConflictError, client, newClientToken } from '../api';
import {
  formatClock,
  formatCountdown,
  formatNeededBy,
  haversineKm,
  plural,
  round1,
  timeAgo,
} from '../format';
import type { Alternative, ClaimDTO, ConflictInfo, Point, RequestDTO, StockRow } from '../types';
import type { ViewProps } from './props';
import { EmptyState, Icon, NeedBar, Pill, ScoreRing, Sheet } from './ui';

export function VolunteerView({ data, userId, clock, refresh, notify, goTab, tab }: ViewProps & { tab: string }) {
  if (tab === 'pickups') return <MyPickups data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} goTab={goTab} />;
  return <TonightBoard data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} goTab={goTab} />;
}

/* ----------------------------- Tonight board ----------------------------- */

function pickupOptions(req: RequestDTO, points: Point[]) {
  const options: { point: Point; stock: StockRow; distanceKm: number }[] = [];
  for (const p of points) {
    for (const s of p.stock) {
      if (s.sku === req.sku && s.available > 0) {
        options.push({ point: p, stock: s, distanceKm: round1(haversineKm(p.lat, p.lng, req.lat, req.lng)) });
      }
    }
  }
  return options.sort((a, b) => a.distanceKm - b.distanceKm);
}

function TonightBoard({ data, userId, clock, refresh, notify, goTab }: ViewProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [selectedPoint, setSelectedPoint] = useState<Record<string, string>>({});
  const [qtyByReq, setQtyByReq] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ info: ConflictInfo; itemLabel: string } | null>(null);

  const open = data.requests.filter((r) => r.status === 'OPEN' && r.remaining > 0);
  const inMotion = data.requests.filter((r) => r.status === 'OPEN' && r.remaining === 0);
  const pointsById = useMemo(() => new Map(data.points.map((p) => [p.pointId, p])), [data.points]);

  async function doClaim(input: {
    shelterId: string;
    requestId: string;
    pointId: string;
    sku: string;
    qty: number;
    itemLabel: string;
    pointName: string;
  }) {
    const key = `${input.requestId}|${input.pointId}`;
    setBusy(key);
    try {
      const res = await client.claim(userId, {
        shelterId: input.shelterId,
        requestId: input.requestId,
        pointId: input.pointId,
        sku: input.sku,
        qty: input.qty,
        clientToken: newClientToken(),
      });
      setConflict(null);
      notify(
        `Claimed ${plural(res.claim.qtyForRequest, input.itemLabel.toLowerCase())} from ${input.pointName}. Collect before ${formatClock(res.claim.expiresAt)}.`,
        'good',
      );
      await refresh();
      goTab('pickups');
    } catch (err) {
      if (err instanceof ClaimConflictError) {
        setConflict({ info: err.info, itemLabel: input.itemLabel });
        await refresh();
      } else {
        notify(err instanceof Error ? err.message : 'Could not claim this pickup', 'bad');
      }
    } finally {
      setBusy(null);
    }
  }

  async function claimAlternative(alt: Alternative) {
    await doClaim({
      shelterId: alt.request.shelterId,
      requestId: alt.request.requestId,
      pointId: alt.point.pointId,
      sku: alt.sku,
      qty: alt.qty,
      itemLabel: alt.itemLabel,
      pointName: alt.point.name,
    });
  }

  async function claimAlternativeQty(alt: Alternative, qty: number) {
    await doClaim({
      shelterId: alt.request.shelterId,
      requestId: alt.request.requestId,
      pointId: alt.point.pointId,
      sku: alt.sku,
      qty,
      itemLabel: alt.itemLabel,
      pointName: alt.point.name,
    });
  }

  return (
    <div className="stack">
      <section className="board-head">
        <div>
          <p className="eyebrow">Tonight · ranked by cold-night urgency</p>
          <h2 className="display">Where the cold hurts most first</h2>
        </div>
        <p className="formula" title="Score = 40% cold + 25% unmet gap + 20% waiting time + 15% urgent flag">
          <Icon name="spark" size={14} /> 40% tonight's low · 25% unmet gap · 20% hours waiting · 15% urgent
        </p>
      </section>

      {open.length === 0 ? (
        <EmptyState icon="check" title="Every open request is covered for now" hint="New shelter needs will appear here the moment they are posted." />
      ) : (
        <div className="request-list">
          {open.map((r) => {
            const expanded = openId === r.requestId;
            const options = expanded ? pickupOptions(r, data.points) : [];
            const chosenPoint = selectedPoint[r.requestId] ?? options[0]?.point.pointId ?? '';
            const chosen = options.find((o) => o.point.pointId === chosenPoint) ?? options[0];
            const maxQty = chosen ? Math.min(chosen.stock.available, r.remaining) : 0;
            const qty = Math.max(1, Math.min(qtyByReq[r.requestId] ?? maxQty, maxQty || 1));
            const key = chosen ? `${r.requestId}|${chosen.point.pointId}` : '';
            return (
              <article key={r.requestId} className={`card request-card ${r.urgency === 'urgent' ? 'is-urgent' : ''}`}>
                <div className="request-top">
                  <ScoreRing score={r.score} />
                  <div className="request-main">
                    <div className="row wrap gap-6">
                      {r.urgency === 'urgent' ? (
                        <Pill tone="hot" icon="flame">
                          Urgent
                        </Pill>
                      ) : (
                        <Pill tone="cool">Normal</Pill>
                      )}
                      <span className="pill pill-muted" title={`Weather: ${r.parts.weatherSource}`}>
                        <Icon name="pin" size={13} /> {r.shelterName}
                      </span>
                    </div>
                    <h3>
                      {plural(r.remaining, r.itemLabel.toLowerCase())} needed
                      {r.remaining < r.qtyNeeded ? <span className="muted"> · {r.qtyNeeded} asked</span> : null}
                    </h3>
                    <div className="meta-row">
                      <span>
                        <Icon name="clock" size={14} /> {formatNeededBy(r.neededBy, clock)}
                      </span>
                      <span>
                        <Icon name="flame" size={14} /> {r.parts.forecastLowC}°C low {r.parts.weatherSource === 'estimate' ? '(est.)' : ''}
                      </span>
                      <span>waited {r.parts.hoursWaiting < 1 ? `${Math.round(r.parts.hoursWaiting * 60)}m` : `${r.parts.hoursWaiting}h`}</span>
                    </div>
                  </div>
                </div>

                {r.note ? <p className="note">“{r.note}”</p> : null}

                <div className="progress-row">
                  <div className="progress-labels">
                    <span>{r.delivered} delivered</span>
                    {r.committed > 0 ? <span>{r.committed} on the way</span> : null}
                    <span>{r.remaining} still needed</span>
                  </div>
                  <NeedBar delivered={r.delivered} committed={r.committed} needed={r.qtyNeeded} />
                </div>

                <details className="score-details">
                  <summary>Why this score? {r.score}/100</summary>
                  <div className="score-parts">
                    <span>Cold {r.parts.cold}/40 ({r.parts.forecastLowC}°C)</span>
                    <span>Gap {r.parts.gap}/25</span>
                    <span>Wait {r.parts.wait}/20</span>
                    <span>Urgent {r.parts.urgent}/15</span>
                  </div>
                </details>

                <div className="card-actions">
                  <button
                    className={`btn ${expanded ? 'btn-ghost' : 'btn-primary'}`}
                    onClick={() => {
                      setOpenId(expanded ? null : r.requestId);
                      setQtyByReq((q) => ({ ...q, [r.requestId]: undefined as any }));
                    }}
                  >
                    {expanded ? 'Close' : 'Find a pickup'} <Icon name="arrow" size={16} />
                  </button>
                </div>

                {expanded ? (
                  <div className="pickup-picker">
                    <p className="picker-label">Pick a pile nearby</p>
                    {options.length === 0 ? (
                      <p className="hint">No collection point currently has {r.itemLabel.toLowerCase()} free. Check back or choose another request.</p>
                    ) : (
                      <>
                        <div className="option-list">
                          {options.map((o) => (
                            <label key={o.point.pointId} className={`option ${chosenPoint === o.point.pointId ? 'is-selected' : ''}`}>
                              <input
                                type="radio"
                                name={`point-${r.requestId}`}
                                checked={chosenPoint === o.point.pointId}
                                onChange={() => {
                                  setSelectedPoint((s) => ({ ...s, [r.requestId]: o.point.pointId }));
                                  setQtyByReq((q) => ({ ...q, [r.requestId]: Math.min(o.stock.available, r.remaining) }));
                                }}
                              />
                              <div className="option-body">
                                <strong>{o.point.name}</strong>
                                <span className="muted">
                                  {o.point.area} · {o.stock.available} free{o.stock.reserved ? `, ${o.stock.reserved} reserved` : ''} · {o.distanceKm} km to shelter
                                </span>
                                <span className="muted small">{o.point.openHours}</span>
                              </div>
                            </label>
                          ))}
                        </div>
                        {chosen ? (
                          <div className="claim-row">
                            <div className="stepper" aria-label="Quantity">
                              <button
                                className="step-btn"
                                disabled={qty <= 1}
                                onClick={() => setQtyByReq((q) => ({ ...q, [r.requestId]: Math.max(1, qty - 1) }))}
                                aria-label="Less"
                              >
                                −
                              </button>
                              <output>{qty}</output>
                              <button
                                className="step-btn"
                                disabled={qty >= maxQty}
                                onClick={() => setQtyByReq((q) => ({ ...q, [r.requestId]: Math.min(maxQty, qty + 1) }))}
                                aria-label="More"
                              >
                                +
                              </button>
                            </div>
                            <button
                              className="btn btn-warm grow"
                              disabled={busy !== null}
                              onClick={() =>
                                doClaim({
                                  shelterId: r.shelterId,
                                  requestId: r.requestId,
                                  pointId: chosen.point.pointId,
                                  sku: r.sku,
                                  qty,
                                  itemLabel: r.itemLabel,
                                  pointName: chosen.point.name,
                                })
                              }
                            >
                              {busy === key ? 'Claiming…' : `Claim ${plural(qty, r.itemLabel.toLowerCase())}`}
                            </button>
                          </div>
                        ) : null}
                        {maxQty < r.remaining ? (
                          <p className="hint">This point has {maxQty} of the {r.remaining} needed — claim what is free and another volunteer can cover the rest.</p>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      {inMotion.length > 0 ? (
        <section className="card soft">
          <h3 className="section-title">Covered by pickups in motion</h3>
          <div className="mini-list">
            {inMotion.map((r) => (
              <div key={r.requestId} className="mini-row">
                <NeedBar delivered={r.delivered} committed={r.committed} needed={r.qtyNeeded} />
                <div className="mini-row-text">
                  <strong>{r.shelterName}</strong>
                  <span className="muted">
                    {plural(r.qtyNeeded, r.itemLabel.toLowerCase())} · {r.committed} claimed{r.delivered ? `, ${r.delivered} delivered` : ''}
                  </span>
                </div>
                <Pill tone="cool" icon="truck">
                  In motion
                </Pill>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <ConflictSheet
        conflict={conflict}
        pointsById={pointsById}
        clock={clock}
        busy={busy}
        onClose={() => setConflict(null)}
        onClaimAlternative={claimAlternative}
        onClaimAlternativeQty={claimAlternativeQty}
      />
    </div>
  );
}

/* -------------------------- Conflict explanation -------------------------- */

function ConflictSheet({
  conflict,
  pointsById,
  clock,
  busy,
  onClose,
  onClaimAlternative,
  onClaimAlternativeQty,
}: {
  conflict: { info: ConflictInfo; itemLabel: string } | null;
  pointsById: Map<string, Point>;
  clock: number;
  busy: string | null;
  onClose: () => void;
  onClaimAlternative: (alt: Alternative) => void;
  onClaimAlternativeQty: (alt: Alternative, qty: number) => void;
}) {
  const [qtyOverride, setQtyOverride] = useState<Record<string, number>>({});
  if (!conflict) return null;
  const { info, itemLabel } = conflict;
  const item = itemLabel.toLowerCase();
  return (
    <Sheet
      open
      onClose={onClose}
      tone="warn"
      title={
        <span className="sheet-title">
          <span className="warn-badge">
            <Icon name="alert" size={18} />
          </span>
          Just missed it
        </span>
      }
    >
      <p className="conflict-message">{info.message}</p>

      <div className="conflict-facts">
        <div>
          <span className="fact-label">At this point</span>
          <strong>{info.details.stockAvailable} free</strong>
        </div>
        <div>
          <span className="fact-label">Shelter still needs</span>
          <strong>
            {info.details.request.status === 'CANCELLED'
              ? 'request cancelled'
              : info.details.request.remaining > 0
                ? `${info.details.request.remaining} of ${info.details.request.qtyNeeded}`
                : `covered (${info.details.request.committed} claimed, ${info.details.request.delivered} delivered)`}
          </strong>
        </div>
        <div>
          <span className="fact-label">Held by</span>
          <strong>
            {info.details.heldBy
              ? `${info.details.heldBy.volunteerName} · ${info.details.heldBy.status.toLowerCase()}${info.details.heldBy.status === 'CLAIMED' ? ` · until ${formatClock(info.details.heldBy.expiresAt)}` : ''}`
              : '—'}
          </strong>
        </div>
      </div>
      <p className="conflict-why">
        Nothing was double-booked: the stock, the request and your claim were checked and written as one transaction. Your claim was rejected cleanly.
      </p>

      <h3 className="alt-title">Next best pickups</h3>
      {info.alternatives.length === 0 ? (
        <p className="hint">No other open pickup for {item} right now. Try another item or check the board again in a minute.</p>
      ) : (
        <div className="alt-list">
          {info.alternatives.map((alt) => {
            const key = `${alt.request.shelterId}|${alt.request.requestId}|${alt.point.pointId}`;
            const qty = Math.max(1, Math.min(qtyOverride[key] ?? alt.qty, alt.qty));
            return (
              <div className="alt-card" key={key}>
                <div className="alt-head">
                  <ScoreRing score={alt.request.score} size={42} />
                  <div>
                    <strong>
                      {plural(alt.qty, item)} for {alt.request.shelterName}
                    </strong>
                    <span className="muted">
                      {alt.request.urgency === 'urgent' ? 'Urgent · ' : ''}
                      needs {alt.request.remaining} · {formatNeededBy(alt.request.neededBy, clock)}
                    </span>
                  </div>
                </div>
                <p className="alt-point">
                  <Icon name="box" size={14} /> {alt.point.name}, {alt.point.area} · {alt.available} free · {alt.point.distanceKm} km to shelter
                </p>
                <div className="claim-row">
                  {alt.qty > 1 ? (
                    <div className="stepper" aria-label="Quantity">
                      <button
                        className="step-btn"
                        disabled={qty <= 1}
                        onClick={() => setQtyOverride((q) => ({ ...q, [key]: qty - 1 }))}
                        aria-label="Less"
                      >
                        −
                      </button>
                      <output>{qty}</output>
                      <button
                        className="step-btn"
                        disabled={qty >= alt.qty}
                        onClick={() => setQtyOverride((q) => ({ ...q, [key]: qty + 1 }))}
                        aria-label="More"
                      >
                        +
                      </button>
                    </div>
                  ) : null}
                  <button
                    className="btn btn-warm grow"
                    disabled={busy !== null}
                    onClick={() => (qty === alt.qty ? onClaimAlternative(alt) : onClaimAlternativeQty(alt, qty))}
                  >
                    {busy ? 'Claiming…' : `Claim this pickup`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Sheet>
  );
}

/* ------------------------------ My pickups ------------------------------ */

function claimStatusLabel(c: ClaimDTO): { text: string; tone: 'hot' | 'warm' | 'good' | 'cool' | 'muted' } {
  if (c.status === 'CLAIMED') return { text: 'Claimed · collect now', tone: 'warm' };
  if (c.status === 'COLLECTED') return { text: c.isSurplus ? 'Surplus · needs a shelter' : 'Collected · deliver', tone: c.isSurplus ? 'hot' : 'cool' };
  if (c.status === 'DELIVERED') return { text: 'Delivered · awaiting confirmation', tone: 'cool' };
  if (c.status === 'CONFIRMED') return { text: 'Confirmed by shelter', tone: 'good' };
  if (c.releaseReason === 'EXPIRED') return { text: 'Released · lease expired', tone: 'muted' };
  if (c.releaseReason === 'RETURNED_TO_POINT') return { text: 'Returned to collection point', tone: 'muted' };
  return { text: 'Released', tone: 'muted' };
}

function MyPickups({ data, userId, clock, refresh, notify }: ViewProps) {
  const mine = data.claims.filter((c) => c.volunteerId === userId);
  const surplus = mine.filter((c) => c.status === 'COLLECTED' && c.isSurplus);
  const active = mine.filter((c) => c.status === 'CLAIMED' || (c.status === 'COLLECTED' && !c.isSurplus));
  const history = mine.filter((c) => ['DELIVERED', 'CONFIRMED', 'RELEASED'].includes(c.status));
  const [busy, setBusy] = useState<string | null>(null);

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
    <div className="stack">
      <section className="board-head">
        <div>
          <p className="eyebrow">My pickups</p>
          <h2 className="display">Carry it, deliver it, get it confirmed</h2>
        </div>
      </section>

      {surplus.map((c) => (
        <SurplusCard key={c.claimId} claim={c} data={data} clock={clock} busy={busy} act={act} />
      ))}

      {active.length === 0 && surplus.length === 0 ? (
        <EmptyState icon="truck" title="No active pickups" hint="Claim a pickup from the Tonight board and it will show up here." />
      ) : null}

      {active.map((c) => {
        const label = claimStatusLabel(c);
        const expired = c.status === 'CLAIMED' && c.expiresAt <= clock;
        const point = data.points.find((p) => p.pointId === c.pointId);
        const targetReq = data.requests.find((r) => r.shelterId === c.shelterId && r.requestId === c.requestId);
        return (
          <article key={c.claimId} className="card pickup-card">
            <div className="pickup-head">
              <div>
                <Pill tone={label.tone}>{label.text}</Pill>
                <h3>
                  {plural(c.qtyForRequest || c.qty, c.itemLabel.toLowerCase())}
                  {c.status === 'CLAIMED' ? ' waiting at' : ' for'} {c.status === 'CLAIMED' ? c.pointName : c.shelterName}
                </h3>
              </div>
              {c.status === 'CLAIMED' ? (
                <div className={`lease ${expired ? 'lease-expired' : ''}`}>
                  <span className="fact-label">Lease</span>
                  <strong>{expired ? 'expiring…' : formatCountdown(c.expiresAt - clock)}</strong>
                </div>
              ) : null}
            </div>

            {c.status === 'CLAIMED' ? (
              <>
                <p className="muted">
                  Pick up from <strong>{c.pointName}</strong>
                  {point ? ` · ${point.area} · ${point.openHours}` : ''}. For <strong>{c.shelterName}</strong>
                  {targetReq ? ` (${formatNeededBy(targetReq.neededBy, clock)})` : ''}.
                </p>
                <p className="hint">If you do not collect before {formatClock(c.expiresAt)}, this pickup releases itself back to the board for another volunteer.</p>
                <div className="card-actions">
                  <button
                    className="btn btn-warm"
                    disabled={busy !== null || expired}
                    onClick={() => act(c.claimId, () => client.collect(userId, c.claimId), `Collected ${plural(c.qty, c.itemLabel.toLowerCase())}. Head to ${c.shelterName}.`)}
                  >
                    {busy === c.claimId ? 'Saving…' : expired ? 'Lease ending…' : 'Mark collected'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted">
                  {c.isSurplus
                    ? 'These were collected for a request that changed. Attach them to another shelter below.'
                    : (
                      <>
                        Deliver to <strong>{c.shelterName}</strong>. {targetReq && targetReq.status === 'CANCELLED' ? 'The request was cancelled.' : targetReq && targetReq.delivered + c.qtyForRequest >= targetReq.qtyNeeded ? 'This completes their ask.' : `They still need ${targetReq?.remaining ?? '—'} more after this.`}
                      </>
                    )}
                </p>
                {!c.isSurplus ? (
                  <div className="card-actions">
                    <button
                      className="btn btn-warm"
                      disabled={busy !== null}
                      onClick={() => act(c.claimId, () => client.deliver(userId, c.claimId), `Marked delivered to ${c.shelterName}. They will confirm receipt.`)}
                    >
                      {busy === c.claimId ? 'Saving…' : 'Mark delivered'}
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </article>
        );
      })}

      {history.length > 0 ? (
        <section className="card soft">
          <h3 className="section-title">Recent</h3>
          <div className="mini-list">
            {history.map((c) => {
              const label = claimStatusLabel(c);
              return (
                <div key={c.claimId} className="mini-row">
                  <div className="mini-row-text">
                    <strong>
                      {plural(c.qtyForRequest || c.qty, c.itemLabel.toLowerCase())} → {c.shelterName}
                    </strong>
                    <span className="muted">
                      {c.releaseReason === 'EXPIRED'
                        ? 'Lease lapsed before pickup; stock went back to the board'
                        : c.releaseReason === 'REQUEST_SHRUNK' || c.releaseReason === 'REQUEST_CANCELLED'
                          ? `Closed when ${c.shelterName} changed their request`
                          : `${timeAgo(c.updatedAt, clock)}`}
                    </span>
                  </div>
                  <Pill tone={label.tone}>{label.text}</Pill>
                </div>
              );
            })}
          </div>
        </section>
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
  const targets = data.requests
    .filter((r) => r.status === 'OPEN' && r.remaining >= claim.surplus && r.category === claim.category && r.size === claim.size)
    .sort((a, b) => b.score - a.score);
  return (
    <article className="card surplus-card">
      <div className="pickup-head">
        <div>
          <Pill tone="hot" icon="alert">
            Surplus · request changed mid-route
          </Pill>
          <h3>
            {plural(claim.surplus, claim.itemLabel.toLowerCase())} are no longer needed by {claim.shelterName}
          </h3>
        </div>
      </div>
      <p className="muted">
        You are carrying {plural(claim.qty, claim.itemLabel.toLowerCase())}. {claim.shelterName} cut their ask, so{' '}
        {plural(claim.surplus, claim.itemLabel.toLowerCase())} can go to the next shelter that needs them — no trip wasted.
      </p>
      {targets.length > 0 ? (
        <div className="alt-list">
          {targets.slice(0, 2).map((t) => (
            <div key={t.requestId} className="alt-row">
              <div>
                <strong>
                  {t.shelterName} needs {plural(t.remaining, t.itemLabel.toLowerCase())}
                </strong>
                <span className="muted">
                  {t.urgency === 'urgent' ? 'Urgent · ' : ''}score {t.score} · {formatNeededBy(t.neededBy, clock)}
                </span>
              </div>
              <button
                className="btn btn-warm"
                disabled={busy !== null}
                onClick={() =>
                  act(
                    claim.claimId,
                    () => client.reroute(claim.volunteerId, claim.claimId, t.shelterId, t.requestId),
                    `Attached ${plural(claim.surplus, claim.itemLabel.toLowerCase())} to ${t.shelterName}. Deliver when you arrive.`,
                  )
                }
              >
                {busy === claim.claimId ? 'Saving…' : `Attach to ${t.shelterName}`}
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="hint">No open shelter needs this many {claim.itemLabel.toLowerCase()} right now. You can return them to {claim.pointName}.</p>
      )}
      <div className="card-actions">
        <button
          className="btn btn-ghost"
          disabled={busy !== null}
          onClick={() =>
            act(
              claim.claimId,
              () => client.returnToPoint(claim.volunteerId, claim.claimId),
              `Returned ${plural(claim.surplus, claim.itemLabel.toLowerCase())} to ${claim.pointName}.`,
            )
          }
        >
          Return to {claim.pointName}
        </button>
      </div>
    </article>
  );
}
