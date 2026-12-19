import { useMemo, useState } from 'react';
import { client } from '../api';
import { formatClock, formatCountdown, ITEM_OPTIONS, itemOption, plural, skuOf, timeAgo } from '../format';
import type { StockRow } from '../types';
import type { ViewProps } from './props';
import { Badge, EmptyState, Icon, Magnetic, ProgressButton, Stepper } from './ui';

function stockLabel(s: StockRow): string {
  return itemOption(s.sku)?.short ?? `${s.category} ${s.size}`;
}

export function KeeperView({ data, userId, clock, refresh, notify, tab }: ViewProps & { tab: string }) {
  const myPoint = data.points.find((p) => p.pointId === data.me.pointId);
  if (!myPoint) {
    return <EmptyState icon="home" title="No collection point linked" hint="This keeper account is not linked to a point." />;
  }
  if (tab === 'handovers') return <KeeperHandovers data={data} clock={clock} pointId={myPoint.pointId} pointName={myPoint.name} />;
  if (tab === 'stock') return <KeeperStock data={data} clock={clock} pointId={myPoint.pointId} />;
  return <KeeperIntake data={data} userId={userId} refresh={refresh} notify={notify} />;
}

/* -------------------------------- Intake --------------------------------- */

function KeeperIntake({ data, userId, refresh, notify }: Pick<ViewProps, 'data' | 'userId' | 'refresh' | 'notify'>) {
  const myPoint = data.points.find((p) => p.pointId === data.me.pointId)!;
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);

  const total = ITEM_OPTIONS.reduce((n, o) => n + (counts[skuOf(o.category, o.size)] ?? 0), 0);

  async function save(): Promise<boolean> {
    const chosen = ITEM_OPTIONS.map((o) => ({
      o,
      sku: skuOf(o.category, o.size),
      qty: counts[skuOf(o.category, o.size)] ?? 0,
    })).filter((x) => x.qty > 0);
    if (chosen.length === 0) {
      notify('Add a count to at least one item first.', 'warn');
      return false;
    }
    setBusy(true);
    let savedQty = 0;
    try {
      for (const { o, qty } of chosen) {
        await client.addStock({ pointId: myPoint.pointId, category: o.category, size: o.size, qty });
        savedQty += qty;
      }
      notify(`Saved ${plural(savedQty, 'items')} to ${myPoint.name}. Volunteers can claim them now.`, 'good');
      setCounts({});
      await refresh();
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save stock', 'bad');
      if (savedQty > 0) {
        setCounts({});
        await refresh();
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h1>Log donations</h1>
      <p className="sub">
        {myPoint.name} · {myPoint.area}. Count what arrived and save it to stock.
      </p>

      <section className="panel">
        <div className="row between">
          <div>
            <div className="lbl">Count what arrived</div>
            <p className="note">Blankets, jackets, caps and socks.</p>
          </div>
          {total > 0 ? <Badge tone="green">{plural(total, 'items')}</Badge> : null}
        </div>

        <div>
          {ITEM_OPTIONS.map((o, i) => {
            const sku = skuOf(o.category, o.size);
            const v = counts[sku] ?? 0;
            return (
              <div key={sku} className={`step${i === 0 ? ' first' : ''}`}>
                <span>{o.short}</span>
                <Stepper
                  value={v}
                  min={0}
                  max={300}
                  onChange={(n) => setCounts((c) => ({ ...c, [sku]: n }))}
                  label={o.short}
                  disabled={busy}
                />
              </div>
            );
          })}
        </div>

        <Magnetic block>
          <ProgressButton
            onClick={save}
            disabled={busy || total === 0}
            loadingLabel="Saving…"
            successLabel="Saved to stock"
          >
            {total > 0 ? `Confirm and save ${plural(total, 'items')} to stock` : 'Confirm and save to stock'}
          </ProgressButton>
        </Magnetic>
      </section>

      <p className="foot">
        Saved stock becomes claimable by volunteers straight away. Reserved items stay counted out of “free” until a volunteer collects
        them, or the 45-minute lease lapses.
      </p>
    </div>
  );
}

/* ------------------------------- Handovers ------------------------------- */

function KeeperHandovers({ data, clock, pointId, pointName }: { data: ViewProps['data']; clock: number; pointId: string; pointName: string }) {
  const atMyPoint = useMemo(() => data.claims.filter((c) => c.pointId === pointId), [data.claims, pointId]);
  const reserved = atMyPoint.filter((c) => c.status === 'CLAIMED');
  const pickedUp = atMyPoint
    .filter((c) => c.status === 'COLLECTED' && c.collectedAt && clock - c.collectedAt < 12 * 3_600_000)
    .sort((a, b) => (b.collectedAt ?? 0) - (a.collectedAt ?? 0));

  return (
    <div>
      <h1>Handovers</h1>
      <p className="sub">{pointName} · what is promised and what has left the point.</p>

      <h2 className="sec">Reserved — do not release to walk-ins</h2>
      {reserved.length === 0 ? (
        <p className="note-box">Nothing is reserved right now. Everything on the shelf is free to claim.</p>
      ) : (
        <div className="card flat mt-12">
          <div className="list">
            {reserved.map((c) => (
              <div key={c.claimId} className="list-row">
                <div className="lr-main">
                  <strong>
                    {plural(c.qtyForRequest, c.itemLabel.toLowerCase())} for {c.shelterName}
                  </strong>
                  <span className="lr-sub">
                    {c.volunteerName} · collect by {formatClock(c.expiresAt)} ({formatCountdown(Math.max(0, c.expiresAt - clock))} left)
                  </span>
                </div>
                <Badge tone="hot" icon="clock">
                  Reserved
                </Badge>
              </div>
            ))}
          </div>
        </div>
      )}

      <h2 className="sec">Picked up in the last 12 hours</h2>
      {pickedUp.length === 0 ? (
        <p className="note-box">No pickups have left this point yet today.</p>
      ) : (
        <div className="card flat mt-12">
          <div className="list">
            {pickedUp.map((c) => (
              <div key={c.claimId} className="list-row">
                <div className="lr-main">
                  <strong>
                    {plural(c.qty, c.itemLabel.toLowerCase())} → {c.shelterName}
                  </strong>
                  <span className="lr-sub">
                    {c.volunteerName} · collected {timeAgo(c.collectedAt ?? c.updatedAt, clock)} ·{' '}
                    {c.status === 'CONFIRMED' ? 'confirmed by shelter' : c.status === 'DELIVERED' ? 'delivered' : 'on the way'}
                  </span>
                </div>
                <Badge tone="green" icon="truck">
                  Left point
                </Badge>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="foot">
        Reserved stock is already counted out of “free”. If the volunteer does not collect in time, the lease lapses and the stock returns
        to the shelf automatically.
      </p>
    </div>
  );
}

/* --------------------------------- Stock --------------------------------- */

function KeeperStock({ data, clock, pointId }: { data: ViewProps['data']; clock: number; pointId: string }) {
  const myPoint = data.points.find((p) => p.pointId === pointId)!;
  const free = myPoint.stock.reduce((n, s) => n + s.available, 0);
  const reservedTotal = myPoint.stock.reduce((n, s) => n + s.reserved, 0);
  const rows = myPoint.stock.filter((s) => s.available > 0 || s.reserved > 0);
  const reservedClaims = data.claims.filter((c) => c.pointId === pointId && c.status === 'CLAIMED');

  return (
    <div>
      <h1>Stock</h1>
      <p className="sub">
        {myPoint.name} · {myPoint.area} · {myPoint.openHours}.
      </p>

      <div className="tiles">
        <div className="tile">
          <b>{free}</b>
          <span>free to claim</span>
        </div>
        <div className="tile">
          <b>{reservedTotal}</b>
          <span>reserved for pickup</span>
        </div>
        <div className="tile">
          <b>{reservedClaims.length}</b>
          <span>active claims</span>
        </div>
      </div>

      <h2 className="sec">On the shelf right now</h2>
      {rows.length === 0 ? (
        <div className="mt-12">
          <EmptyState icon="box" title="Nothing logged yet" hint="Count the first drop-off on the Intake tab." />
        </div>
      ) : (
        <div className="card mt-12">
          {rows.map((s) => (
            <div key={s.sku} className="stock-line">
              <div>
                <strong>{stockLabel(s)}</strong>
                <span className="sm">
                  {s.available === 0 && s.reserved > 0
                    ? `${s.reserved} reserved · shelf empty`
                    : s.reserved > 0
                      ? `${s.reserved} reserved for pickup`
                      : `none reserved · logged ${timeAgo(s.updatedAt, clock)}`}
                </span>
              </div>
              <div className="stock-nums">
                <b>{s.available}</b>
                <span>free</span>
                {s.reserved > 0 ? (
                  <>
                    <b className="res">{s.reserved}</b>
                    <span>reserved</span>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      {reservedClaims.length > 0 ? (
        <>
          <h2 className="sec">Reserved pickups</h2>
          <div className="card flat mt-12">
            <div className="list">
              {reservedClaims.map((c) => (
                <div key={c.claimId} className="list-row">
                  <div className="lr-main">
                    <strong>
                      {plural(c.qtyForRequest, c.itemLabel.toLowerCase())} · {c.volunteerName}
                    </strong>
                    <span className="lr-sub">
                      for {c.shelterName} · collect by {formatClock(c.expiresAt)} ({formatCountdown(Math.max(0, c.expiresAt - clock))} left)
                    </span>
                  </div>
                  <Badge tone="hot" icon="clock">
                    Reserved
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}

      <p className="foot">
        <Icon name="info" size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
        Reserved stock is already counted out of “free”. If the lease lapses it returns to the shelf automatically.
      </p>
    </div>
  );
}
