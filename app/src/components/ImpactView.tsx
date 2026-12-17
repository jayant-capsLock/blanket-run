import { formatMinutes, ITEM_OPTIONS, plural, timeAgo } from '../format';
import type { Bootstrap, EventRow, User } from '../types';
import { Icon, Pill } from './ui';

export function ImpactView({ data, clock, people }: { data: Bootstrap; clock: number; people: User[] }) {
  const d = data.dashboard;
  const names = new Map(people.map((u) => [u.userId, u.name]));
  const catLabel = (category?: string, size?: string) => {
    const found = ITEM_OPTIONS.find((o) => o.category === category && (!size || o.size === size));
    return found ? found.short.toLowerCase() : 'items';
  };
  const breakdown = Object.entries(d.deliveredTonightByCategory);

  return (
    <div className="stack">
      <section className="board-head">
        <div>
          <p className="eyebrow">Impact tonight</p>
          <h2 className="display">Warmth that actually arrived</h2>
        </div>
        <Pill tone="good" icon="check">
          Updated live
        </Pill>
      </section>

      <div className="stat-grid">
        <div className="card stat stat-warm">
          <span className="stat-label">Delivered tonight</span>
          <strong className="stat-num">{d.deliveredTonight}</strong>
          <span className="stat-sub">items marked delivered since midnight IST</span>
          {breakdown.length > 0 ? (
            <div className="row wrap gap-6 mt-8">
              {breakdown.map(([cat, n]) => (
                <span key={cat} className="chip">
                  {n} {catLabel(cat).replace(/s$/, '')}
                  {n === 1 ? '' : 's'}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div className="card stat stat-cold">
          <span className="stat-label">Still unmet tonight</span>
          <strong className="stat-num">{d.unmetRequests}</strong>
          <span className="stat-sub">
            {plural(d.unmetRequests, 'open requests')} · {d.urgentUnmetRequests} urgent · {plural(d.unmetUnits, 'items')} still needed
          </span>
          {d.unmetUnits > 0 ? (
            <div className="mt-8">
              <div className="needbar" aria-hidden="true">
                <span className="needbar-remaining" style={{ width: '100%' }} />
              </div>
            </div>
          ) : null}
        </div>

        <div className="card stat">
          <span className="stat-label">Median claim → delivered</span>
          <strong className="stat-num">{formatMinutes(d.medianClaimToDeliveredMinutes)}</strong>
          <span className="stat-sub">from the moment a volunteer claims to the moment it is marked delivered</span>
        </div>

        <div className="card stat">
          <span className="stat-label">Pickups in motion</span>
          <strong className="stat-num">{d.activePickups}</strong>
          <span className="stat-sub">
            {d.claimedNotCollected} claimed · {d.inTransit} collected · {d.awaitingConfirmation} awaiting shelter confirmation
          </span>
        </div>
      </div>

      <div className="two-col">
        <section className="card soft">
          <h3 className="section-title">Delivery pipeline</h3>
          <div className="pipeline">
            <div>
              <span>Claimed</span>
              <strong>{d.claimedNotCollected}</strong>
            </div>
            <Icon name="chevron" size={16} />
            <div>
              <span>Collected</span>
              <strong>{d.inTransit}</strong>
            </div>
            <Icon name="chevron" size={16} />
            <div>
              <span>Delivered</span>
              <strong>{d.awaitingConfirmation}</strong>
            </div>
            <Icon name="chevron" size={16} />
            <div>
              <span>Confirmed</span>
              <strong>{d.confirmedPickups}</strong>
            </div>
          </div>
          <div className="legend mt-12">
            <span>Confirmed tonight: {d.confirmedTonight}</span>
            <span>Released back: {d.releasedPickups}</span>
            <span>
              Lifetime: {plural(d.deliveredLifetime.units, 'items')} in {plural(d.deliveredLifetime.pickups, 'pickups')}
            </span>
          </div>
          <p className="hint mt-12">
            We measure claim → delivered because collection piles are logged in aggregate. Every delivery is confirmed by the shelter that received it.
          </p>
        </section>

        <section className="card soft">
          <h3 className="section-title">Live activity</h3>
          {data.activity.length === 0 ? (
            <p className="hint">Nothing has happened yet tonight.</p>
          ) : (
            <ul className="feed">
              {data.activity.slice(0, 14).map((ev) => (
                <li key={ev.eventId}>
                  <span className={`feed-dot feed-${ev.change.toLowerCase()}`} />
                  <div>
                    <span>{describeEvent(ev, names, catLabel)}</span>
                    <time>{timeAgo(ev.time, clock)}</time>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function describeEvent(ev: EventRow, names: Map<string, string>, catLabel: (c?: string, s?: string) => string): string {
  const who = names.get(ev.actor) ?? (ev.actor === 'system' ? 'System' : 'Someone');
  const item = catLabel(ev.category, ev.size);
  const qty = ev.qty ?? 0;
  switch (ev.change) {
    case 'CLAIMED':
      return `${who} claimed ${qty} ${item} for pickup`;
    case 'COLLECTED':
      return `${who} collected ${qty} ${item} from the point`;
    case 'DELIVERED':
      return `${who} delivered ${qty} ${item} to the shelter`;
    case 'CONFIRMED':
      return `${who} confirmed receipt of ${plural(qty, 'items')}`;
    case 'RELEASED':
      return ev.meta === 'EXPIRED'
        ? `A lease expired — ${qty} reserved items went back to the board`
        : `Pickup for ${qty} items was released (${ev.meta?.replaceAll('_', ' ').toLowerCase() ?? 'released'})`;
    case 'CLAIM_SHRUNK':
      return `Pickup reduced by ${qty} after the shelter changed its ask`;
    case 'SURPLUS_CREATED':
      return `${qty} ${item} became surplus when a request was cut mid-route`;
    case 'REROUTED':
      return `Surplus of ${qty} items re-routed to another shelter`;
    case 'RETURNED':
      return `Surplus of ${qty} items returned to a collection point`;
    case 'REQUEST_POSTED':
      return `${who} posted a new request for ${qty} ${item}`;
    case 'REQUEST_EDITED':
      return `${who} updated a request`;
    case 'REQUEST_CANCELLED':
      return `${who} cancelled a request`;
    case 'STOCK_ADDED':
      return `${who} logged ${qty} new ${item} at a collection point`;
    default:
      return `${who}: ${ev.change.toLowerCase()}`;
  }
}
