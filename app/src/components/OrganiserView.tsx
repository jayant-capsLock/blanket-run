import { useMemo } from 'react';
import { formatMinutes, formatNeededBy, ITEM_OPTIONS, plural, timeAgo } from '../format';
import type { EventRow, RequestDTO, User } from '../types';
import type { ViewProps } from './props';
import { Avatar, Badge, EmptyState, Icon, Track } from './ui';

export function OrganiserView({ data, clock, people, tab }: { data: ViewProps['data']; clock: number; people: User[]; tab: string }) {
  if (tab === 'shelters') return <SheltersTab data={data} clock={clock} />;
  if (tab === 'volunteers') return <VolunteersTab data={data} clock={clock} people={people} />;
  return <OverviewTab data={data} clock={clock} people={people} />;
}

/* -------------------------------- Helpers -------------------------------- */

const CAT_LABEL = (category?: string, size?: string) => {
  const found = ITEM_OPTIONS.find((o) => o.category === category && (!size || o.size === size));
  return found ? found.short.toLowerCase() : 'items';
};

function pct(covered: number, needed: number): number {
  return needed > 0 ? (covered / needed) * 100 : 0;
}

function shortDuration(mins: number | null): string {
  if (mins === null) return '—';
  if (mins < 1) return '<1m';
  if (mins < 60) return `${Math.round(mins)}m`;
  return `${(mins / 60).toFixed(1)}h`;
}

function eventTone(change: string): string {
  if (change === 'RELEASED' || change === 'REQUEST_CANCELLED' || change === 'SURPLUS_CREATED') return ' fd warn';
  if (change === 'STOCK_ADDED' || change === 'REQUEST_EDITED') return ' fd off';
  return ' fd';
}

/* ------------------------------- Overview -------------------------------- */

function OverviewTab({ data, clock, people }: { data: ViewProps['data']; clock: number; people: User[] }) {
  const d = data.dashboard;
  const names = useMemo(() => new Map(people.map((u) => [u.userId, u.name])), [people]);
  const unmet = data.requests
    .filter((r) => r.status === 'OPEN' && r.remaining > 0)
    .sort((a, b) => b.score - a.score || a.neededBy - b.neededBy);
  const breakdown = Object.entries(d.deliveredTonightByCategory);

  return (
    <div>
      <h1>Tonight at a glance</h1>
      <p className="sub">A live picture across every shelter, collection point and volunteer.</p>

      <div className="tiles">
        <div className="tile">
          <b>{d.deliveredTonight}</b>
          <span>delivered tonight</span>
        </div>
        <div className="tile">
          <b>{shortDuration(d.medianClaimToDeliveredMinutes)}</b>
          <span>median claim → delivered</span>
        </div>
        <div className={`tile${d.unmetRequests > 0 ? ' warn' : ''}`}>
          <b>{d.unmetRequests}</b>
          <span>unmet requests{d.urgentUnmetRequests > 0 ? ` · ${d.urgentUnmetRequests} urgent` : ''}</span>
        </div>
      </div>

      {breakdown.length > 0 ? (
        <p className="foot">
          Delivered tonight:{' '}
          {breakdown.map(([cat, n], i) => (
            <span key={cat}>
              {i > 0 ? ' · ' : ''}
              {plural(n, CAT_LABEL(cat))}
            </span>
          ))}
          .
        </p>
      ) : (
        <p className="foot">Nothing delivered yet tonight — confirmed and unconfirmed deliveries both count once marked delivered.</p>
      )}

      <h2 className="sec">Unmet requests, most urgent first</h2>
      {unmet.length === 0 ? (
        <div className="mt-12">
          <EmptyState icon="check" title="Every open request is covered" hint="New or edited shelter requests show up here immediately." />
        </div>
      ) : (
        <div className="card mt-12">
          <div className="bars">
            {unmet.map((r) => {
              const covered = r.delivered + r.committed;
              return (
                <div key={r.requestId}>
                  <div className="row between">
                    <strong className="grow" style={{ fontSize: 15, lineHeight: '20px' }}>
                      {plural(r.qtyNeeded, r.itemLabel.toLowerCase())} · {r.shelterName}
                    </strong>
                    <Badge tone={r.urgency === 'urgent' ? 'hot' : 'grey'}>
                      {r.urgency === 'urgent' ? 'Urgent' : `Score ${r.score}`}
                    </Badge>
                  </div>
                  <Track
                    pct={pct(covered, r.qtyNeeded)}
                    warn={r.urgency === 'urgent'}
                    label={`${covered} of ${r.qtyNeeded} covered`}
                  />
                  <p className="bar-sub">
                    {covered} of {r.qtyNeeded} covered · <b className="ink">{r.remaining}</b> still needed ·{' '}
                    {formatNeededBy(r.neededBy, clock)} · score {r.score}/100
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <h2 className="sec">Pickups in motion</h2>
      <div className="card mt-12">
        <div className="pipe">
          <div>
            <strong>{d.claimedNotCollected}</strong>
            <span>Claimed</span>
          </div>
          <div>
            <strong>{d.inTransit}</strong>
            <span>Collected</span>
          </div>
          <div>
            <strong>{d.awaitingConfirmation}</strong>
            <span>Delivered</span>
          </div>
          <div>
            <strong>{d.confirmedPickups}</strong>
            <span>Confirmed</span>
          </div>
        </div>
        <p className="bar-sub">
          {plural(d.activePickups, 'active pickups')} · {d.confirmedTonight} confirmed tonight · {plural(d.releasedPickups, 'pickups')}{' '}
          released back
        </p>
        <p className="note mt-8">
          Lifetime: {plural(d.deliveredLifetime.units, 'items')} in {plural(d.deliveredLifetime.pickups, 'pickups')}. Claim → delivered is
          measured from the moment a volunteer claims to the moment they mark it delivered; every delivery is confirmed by the shelter.
        </p>
      </div>

      <h2 className="sec">Live activity</h2>
      <div className="card mt-12">
        {data.activity.length === 0 ? (
          <p className="note">Nothing has happened yet tonight.</p>
        ) : (
          <ul className="feed">
            {data.activity.slice(0, 14).map((ev) => (
              <li key={ev.eventId}>
                <span className={eventTone(ev.change)} aria-hidden="true" />
                <div>
                  <span>{describeEvent(ev, names)}</span>
                  <time>{timeAgo(ev.time, clock)}</time>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="foot">Median claim → delivered: {formatMinutes(d.medianClaimToDeliveredMinutes)} across completed deliveries tonight.</p>
    </div>
  );
}

/* ------------------------------- Shelters -------------------------------- */

function SheltersTab({ data, clock }: { data: ViewProps['data']; clock: number }) {
  const groups = useMemo(() => {
    const map = new Map<string, { shelterId: string; name: string; requests: RequestDTO[] }>();
    for (const r of data.requests) {
      let g = map.get(r.shelterId);
      if (!g) {
        g = { shelterId: r.shelterId, name: r.shelterName, requests: [] };
        map.set(r.shelterId, g);
      }
      g.requests.push(r);
    }
    const list = [...map.values()].map((g) => {
      const reqs = [...g.requests].sort((a, b) => {
        const rank = (r: RequestDTO) => (r.status === 'OPEN' && r.remaining > 0 ? 0 : r.status === 'OPEN' ? 1 : 2);
        return rank(a) - rank(b) || b.score - a.score || b.updatedAt - a.updatedAt;
      });
      const open = reqs.filter((r) => r.status === 'OPEN' && r.remaining > 0);
      const inMotion = reqs.filter((r) => r.status === 'OPEN' && r.remaining === 0);
      return {
        ...g,
        requests: reqs,
        openCount: open.length,
        inMotionCount: inMotion.length,
        urgentCount: open.filter((r) => r.urgency === 'urgent').length,
        unmetUnits: open.reduce((n, r) => n + r.remaining, 0),
        topScore: open.reduce((n, r) => Math.max(n, r.score), 0),
      };
    });
    return list.sort((a, b) => b.urgentCount - a.urgentCount || b.topScore - a.topScore || a.name.localeCompare(b.name));
  }, [data.requests]);

  return (
    <div>
      <h1>Shelters</h1>
      <p className="sub">Who still needs what tonight, shelter by shelter.</p>

      {groups.length === 0 ? (
        <div className="mt-16">
          <EmptyState icon="home" title="No requests yet" hint="Shelter requests will appear here as soon as they are posted." />
        </div>
      ) : (
        <div className="stack">
          {groups.map((g) => (
            <article key={g.shelterId} className="card">
              <div className="row between">
                <h3>{g.name}</h3>
                {g.urgentCount > 0 ? (
                  <Badge tone="hot">{g.urgentCount} urgent</Badge>
                ) : g.openCount > 0 ? (
                  <Badge tone="grey">{g.openCount} open</Badge>
                ) : g.inMotionCount > 0 ? (
                  <Badge tone="green" icon="truck">
                    On the way
                  </Badge>
                ) : (
                  <Badge tone="green" icon="check">
                    Covered
                  </Badge>
                )}
              </div>
              <div className="meta">
                <Icon name="home" size={16} />
                <span>
                  {g.openCount > 0
                    ? `${plural(g.openCount, 'open requests')} · ${plural(g.unmetUnits, 'items')} still needed`
                    : g.inMotionCount > 0
                      ? `${plural(g.inMotionCount, 'pickups')} on the way · awaiting delivery`
                      : 'Nothing open right now.'}
                </span>
              </div>

              <div className="bars" style={{ marginTop: 16 }}>
                {g.requests.map((r) => {
                  const open = r.status === 'OPEN' && r.remaining > 0;
                  const inMotion = r.status === 'OPEN' && r.remaining === 0;
                  const covered = r.delivered + r.committed;
                  const status =
                    r.status === 'CANCELLED'
                      ? 'Cancelled'
                      : r.status === 'FULFILLED'
                        ? 'Fulfilled and delivered'
                        : inMotion
                          ? `${plural(r.committed, 'items')} on the way · awaiting delivery`
                          : `${r.delivered} delivered · ${r.committed} on the way · ${r.remaining} still needed · ${formatNeededBy(r.neededBy, clock)}`;
                  return (
                    <div key={r.requestId}>
                      <div className="row between">
                        <strong className="grow" style={{ fontSize: 14.5, lineHeight: '20px' }}>
                          {plural(r.qtyNeeded, r.itemLabel.toLowerCase())}
                          {r.urgency === 'urgent' && open ? ' · urgent' : ''}
                        </strong>
                        {open ? (
                          <Badge tone={r.urgency === 'urgent' ? 'hot' : 'grey'}>Score {r.score}</Badge>
                        ) : inMotion ? (
                          <Badge tone="green" icon="truck">
                            On the way
                          </Badge>
                        ) : r.status === 'FULFILLED' ? (
                          <Badge tone="green" icon="check">
                            Fulfilled
                          </Badge>
                        ) : (
                          <Badge tone="grey">Cancelled</Badge>
                        )}
                      </div>
                      <Track pct={pct(covered, r.qtyNeeded)} warn={open && r.urgency === 'urgent'} />
                      <p className="bar-sub">{status}</p>
                    </div>
                  );
                })}
              </div>
            </article>
          ))}
        </div>
      )}
      <p className="foot">Bars show delivered + committed against the original ask. Urgent requests use the warm bar.</p>
    </div>
  );
}

/* ------------------------------- Volunteers ------------------------------ */

function VolunteersTab({ data, clock, people }: { data: ViewProps['data']; clock: number; people: User[] }) {
  const rows = useMemo(() => {
    type Row = {
      userId: string;
      name: string;
      claimed: number;
      confirmed: number;
      confirmedUnits: number;
      delivered: number;
      active: number;
      lastAt: number;
    };
    const map = new Map<string, Row>();
    const ensure = (userId: string, name: string): Row => {
      let r = map.get(userId);
      if (!r) {
        r = { userId, name, claimed: 0, confirmed: 0, confirmedUnits: 0, delivered: 0, active: 0, lastAt: 0 };
        map.set(userId, r);
      }
      if (name) r.name = name;
      return r;
    };
    for (const p of people) {
      if (p.role === 'volunteer') ensure(p.userId, p.name);
    }
    for (const c of data.claims) {
      const r = ensure(c.volunteerId, c.volunteerName);
      r.claimed += 1;
      r.lastAt = Math.max(r.lastAt, c.updatedAt);
      if (c.status === 'CONFIRMED') {
        r.confirmed += 1;
        r.confirmedUnits += c.qty;
      }
      if (c.status === 'DELIVERED') r.delivered += 1;
      if (c.status === 'CLAIMED' || c.status === 'COLLECTED' || c.status === 'DELIVERED') r.active += 1;
    }
    return [...map.values()].sort(
      (a, b) => b.confirmedUnits - a.confirmedUnits || b.active - a.active || b.claimed - a.claimed || a.name.localeCompare(b.name),
    );
  }, [data.claims, people]);

  const activeTonight = rows.filter((r) => r.claimed > 0).length;
  const activeVols = rows.filter((r) => r.active > 0).length;
  const unitsConfirmed = rows.reduce((n, r) => n + r.confirmedUnits, 0);

  return (
    <div>
      <h1>Volunteers</h1>
      <p className="sub">Who is carrying pickups and who has finished deliveries tonight.</p>

      <div className="tiles">
        <div className="tile">
          <b>{activeTonight}</b>
          <span>{activeTonight === 1 ? 'volunteer active tonight' : 'volunteers active tonight'}</span>
        </div>
        <div className="tile">
          <b>{activeVols}</b>
          <span>with a pickup in hand</span>
        </div>
        <div className="tile">
          <b>{unitsConfirmed}</b>
          <span>items confirmed delivered</span>
        </div>
      </div>

      <h2 className="sec">Everyone on the board</h2>
      <div className="card flat mt-12">
        <div className="list">
          {rows.map((r) => (
            <div key={r.userId} className="list-row">
              <div className="row grow">
                <Avatar name={r.name} />
                <div className="lr-main">
                  <strong>{r.name}</strong>
                  <span className="lr-sub">
                    {r.claimed === 0
                      ? 'No pickups claimed yet'
                      : `${r.confirmed > 0 ? `${plural(r.confirmed, 'confirmed pickups')} · ${plural(r.confirmedUnits, 'items')} confirmed` : 'No confirmed pickups yet'}${
                          r.delivered > 0 ? ` · ${plural(r.delivered, 'pickups')} awaiting confirmation` : ''
                        }${r.lastAt ? ` · last move ${timeAgo(r.lastAt, clock)}` : ''}`}
                  </span>
                </div>
              </div>
              {r.active > 0 ? (
                <Badge tone="green" icon="hand">
                  {r.active} active
                </Badge>
              ) : (
                <Badge tone="grey">Idle</Badge>
              )}
            </div>
          ))}
        </div>
      </div>
      <p className="foot">Confirmed pickups are counted after the shelter confirms receipt. Active means claimed, collected or awaiting confirmation.</p>
    </div>
  );
}

/* ------------------------------ Event copy ------------------------------- */

function describeEvent(ev: EventRow, names: Map<string, string>): string {
  const who = names.get(ev.actor) ?? (ev.actor === 'system' ? 'System' : 'Someone');
  const item = CAT_LABEL(ev.category, ev.size);
  const qty = ev.qty ?? 0;
  switch (ev.change) {
    case 'CLAIMED':
      return `${who} claimed ${plural(qty, item)} for pickup`;
    case 'COLLECTED':
      return `${who} collected ${plural(qty, item)} from the point`;
    case 'DELIVERED':
      return `${who} delivered ${plural(qty, item)} to the shelter`;
    case 'CONFIRMED':
      return `${who} confirmed receipt of ${plural(qty, 'items')}`;
    case 'RELEASED':
      return ev.meta === 'EXPIRED'
        ? `A lease expired — ${plural(qty, 'reserved items')} went back to the board`
        : `Pickup for ${plural(qty, 'items')} was released (${ev.meta?.replaceAll('_', ' ').toLowerCase() ?? 'released'})`;
    case 'CLAIM_SHRUNK':
      return `Pickup reduced by ${qty} after the shelter changed its ask`;
    case 'SURPLUS_CREATED':
      return `${plural(qty, item)} became surplus when a request was cut mid-route`;
    case 'REROUTED':
      return `Surplus of ${plural(qty, 'items')} re-routed to another shelter`;
    case 'RETURNED':
      return `Surplus of ${plural(qty, 'items')} returned to a collection point`;
    case 'REQUEST_POSTED':
      return `${who} posted a new request for ${plural(qty, item)}`;
    case 'REQUEST_EDITED':
      return `${who} updated a request`;
    case 'REQUEST_CANCELLED':
      return `${who} cancelled a request`;
    case 'STOCK_ADDED':
      return `${who} logged ${plural(qty, item)} at a collection point`;
    case 'USER_JOINED':
      return `${who} joined Blanket Run as ${ev.meta ? ev.meta.replaceAll('_', ' ') : 'a member'}`;
    case 'POINT_OPENED':
    case 'POINT_UPDATED': {
      const name = metaName(ev.meta);
      return ev.change === 'POINT_OPENED'
        ? `${who} opened collection point${name ? ` ${name}` : ''}`
        : `${who} updated collection point${name ? ` ${name}` : ''}`;
    }
    case 'SHELTER_JOINED':
    case 'SHELTER_UPDATED': {
      const name = metaName(ev.meta);
      return ev.change === 'SHELTER_JOINED'
        ? `${who} set up ${name || 'a shelter'} on the board`
        : `${who} updated ${name || 'shelter'} details`;
    }
    default:
      return `${who}: ${ev.change.toLowerCase()}`;
  }
}

function metaName(meta?: string): string {
  if (!meta) return '';
  if (meta.startsWith('{')) {
    try {
      const parsed = JSON.parse(meta) as { name?: string; shelterName?: string };
      return parsed.name ?? parsed.shelterName ?? '';
    } catch {
      return '';
    }
  }
  return meta;
}
