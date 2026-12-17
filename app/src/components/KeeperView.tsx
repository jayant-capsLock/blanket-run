import { useMemo, useState } from 'react';
import { client } from '../api';
import { ITEM_OPTIONS, formatClock, formatCountdown, itemOption, plural, timeAgo } from '../format';
import type { StockRow } from '../types';
import type { ViewProps } from './props';
import { EmptyState, Icon, Pill } from './ui';

function stockLabel(s: StockRow): string {
  return itemOption(s.sku)?.short ?? `${s.category} ${s.size}`;
}

export function KeeperView({ data, userId, clock, refresh, notify, tab }: ViewProps & { tab: string }) {
  const myPoint = data.points.find((p) => p.pointId === data.me.pointId);
  const [itemIdx, setItemIdx] = useState(0);
  const [qty, setQty] = useState(5);
  const [busy, setBusy] = useState(false);

  const atMyPoint = useMemo(
    () => data.claims.filter((c) => c.pointId === data.me.pointId),
    [data.claims, data.me.pointId],
  );
  const reserved = atMyPoint.filter((c) => c.status === 'CLAIMED');
  const pickedUp = atMyPoint.filter((c) => c.status === 'COLLECTED' && c.collectedAt && clock - c.collectedAt < 12 * 3_600_000);

  if (!myPoint) {
    return <EmptyState icon="home" title="No collection point linked" hint="This keeper account is not linked to a point." />;
  }

  async function logArrival() {
    const opt = ITEM_OPTIONS[itemIdx];
    setBusy(true);
    try {
      await client.addStock(userId, { pointId: myPoint!.pointId, category: opt.category, size: opt.size, qty });
      notify(`Logged ${plural(qty, opt.short.toLowerCase())} at ${myPoint!.name}.`, 'good');
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not log stock', 'bad');
    } finally {
      setBusy(false);
    }
  }

  if (tab === 'pickups') {
    return (
      <div className="stack">
        <section className="board-head">
          <div>
            <p className="eyebrow">{myPoint.name}</p>
            <h2 className="display">What is promised and what has left</h2>
          </div>
        </section>

        <section className="card soft">
          <h3 className="section-title">Reserved — do not release to walk-ins</h3>
          {reserved.length === 0 ? (
            <p className="hint">Nothing is reserved right now. Everything on the shelf is free to claim.</p>
          ) : (
            <div className="mini-list">
              {reserved.map((c) => (
                <div key={c.claimId} className="mini-row">
                  <div className="mini-row-text">
                    <strong>
                      {plural(c.qtyForRequest, c.itemLabel.toLowerCase())} for {c.shelterName}
                    </strong>
                    <span className="muted">
                      {c.volunteerName} claimed it · collect by {formatClock(c.expiresAt)} · {formatCountdown(Math.max(0, c.expiresAt - clock))} left
                    </span>
                  </div>
                  <Pill tone="warm" icon="clock">
                    Reserved
                  </Pill>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card soft">
          <h3 className="section-title">Picked up in the last 12 hours</h3>
          {pickedUp.length === 0 ? (
            <p className="hint">No pickups have left this point yet today.</p>
          ) : (
            <div className="mini-list">
              {pickedUp.map((c) => (
                <div key={c.claimId} className="mini-row">
                  <div className="mini-row-text">
                    <strong>
                      {plural(c.qty, c.itemLabel.toLowerCase())} → {c.shelterName}
                    </strong>
                    <span className="muted">
                      {c.volunteerName} · collected {timeAgo(c.collectedAt ?? c.updatedAt, clock)} · {c.status.toLowerCase()}
                    </span>
                  </div>
                  <Pill tone="cool" icon="truck">
                    Left point
                  </Pill>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="stack">
      <section className="board-head">
        <div>
          <p className="eyebrow">
            {myPoint.area} · {myPoint.openHours}
          </p>
          <h2 className="display">{myPoint.name}</h2>
        </div>
      </section>

      <div className="two-col">
        <section className="card soft">
          <h3 className="section-title">On the shelf right now</h3>
          {myPoint.stock.length === 0 ? (
            <EmptyState icon="box" title="Nothing logged yet" hint="Log the first drop-off with the form." />
          ) : (
            <div className="stock-list">
              {myPoint.stock.map((s) => (
                <div key={s.sku} className={`stock-row ${s.available === 0 ? 'is-empty' : ''}`}>
                  <div>
                    <strong>{stockLabel(s)}</strong>
                    <span className="muted small">
                      {s.reserved > 0 ? `${s.reserved} reserved for pickup` : 'none reserved'}
                      {s.available === 0 && s.reserved > 0 ? ' · shelf empty' : ''}
                    </span>
                  </div>
                  <div className="stock-counts">
                    <span className="stock-avail" title="Free to claim">
                      {s.available}
                    </span>
                    <span className="stock-reserved" title="Reserved by volunteers">
                      {s.reserved}
                    </span>
                  </div>
                </div>
              ))}
              <div className="legend">
                <span>
                  <i className="dot dot-avail" /> free to claim
                </span>
                <span>
                  <i className="dot dot-reserved" /> reserved
                </span>
              </div>
            </div>
          )}
        </section>

        <section className="card">
          <h3 className="section-title">Log a drop-off</h3>
          <p className="hint">Count what arrived. It is instantly claimable by volunteers.</p>
          <div className="form-grid">
            <label className="field">
              <span>What arrived?</span>
              <select value={itemIdx} onChange={(e) => setItemIdx(Number(e.target.value))}>
                {ITEM_OPTIONS.map((o, i) => (
                  <option key={i} value={i}>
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
                <button className="step-btn" type="button" onClick={() => setQty((q) => Math.min(300, q + 1))} aria-label="More">
                  +
                </button>
              </div>
            </label>
            <button className="btn btn-warm btn-lg" disabled={busy} onClick={logArrival}>
              {busy ? 'Logging…' : `Log ${plural(qty, ITEM_OPTIONS[itemIdx].short.toLowerCase())}`}
            </button>
          </div>
        </section>
      </div>

      <section className="card soft">
        <h3 className="section-title">
          Reserved pickups <span className="count-chip">{reserved.length}</span>
        </h3>
        {reserved.length === 0 ? (
          <p className="hint">No volunteer has reserved stock here right now.</p>
        ) : (
          <div className="mini-list">
            {reserved.map((c) => (
              <div key={c.claimId} className="mini-row">
                <div className="mini-row-text">
                  <strong>
                    {plural(c.qtyForRequest, c.itemLabel.toLowerCase())} · {c.volunteerName}
                  </strong>
                  <span className="muted">
                    for {c.shelterName} · collect by {formatClock(c.expiresAt)} ({formatCountdown(Math.max(0, c.expiresAt - clock))} left)
                  </span>
                </div>
                <Pill tone="warm" icon="clock">
                  Reserved
                </Pill>
              </div>
            ))}
          </div>
        )}
        <div className="row gap-8 mt-12">
          <Icon name="alert" size={14} />
          <span className="hint">Reserved stock is already counted out of “free”. If the lease lapses it returns to the shelf automatically.</span>
        </div>
      </section>
    </div>
  );
}
