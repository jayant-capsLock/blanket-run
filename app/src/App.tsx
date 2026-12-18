import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, client, eventsUrl } from './api';
import type { Bootstrap, Role, User } from './types';
import { VolunteerView } from './components/VolunteerView';
import { ShelterView } from './components/ShelterView';
import { KeeperView } from './components/KeeperView';
import { OrganiserView } from './components/OrganiserView';
import { Avatar, Icon, Sheet, Spinner } from './components/ui';

type Toast = { id: number; message: string; tone: 'info' | 'good' | 'warn' | 'bad' };
type LiveState = 'connecting' | 'live' | 'offline';

const ROLE_ORDER: Role[] = ['volunteer', 'shelter', 'keeper', 'organiser'];

const ROLE_SHORT: Record<Role, string> = {
  volunteer: 'Volunteer',
  shelter: 'Shelter',
  keeper: 'Point keeper',
  organiser: 'Organiser',
};

const ROLE_TITLES: Record<Role, string> = {
  volunteer: 'Volunteers',
  shelter: 'Shelter coordinators',
  keeper: 'Collection-point keepers',
  organiser: 'Organiser',
};

function personaLine(p: User): string {
  if (p.role === 'shelter') return p.shelterName ? `${p.shelterName} · coordinator` : 'Shelter coordinator';
  if (p.role === 'keeper') return 'Collection-point keeper';
  if (p.role === 'organiser') return 'Read-only overview of the whole night';
  return 'Volunteer · can claim pickups';
}

function tabsFor(role: Role, data: Bootstrap): { id: string; label: string; icon: string; badge?: number }[] {
  if (role === 'volunteer') {
    const active = data.claims.filter((c) => c.volunteerId === data.me.userId && c.isActive).length;
    return [
      { id: 'pickups', label: 'Pickups', icon: 'list' },
      { id: 'claims', label: 'My claims', icon: 'hand', badge: active || undefined },
      { id: 'stock', label: 'Stock', icon: 'box' },
    ];
  }
  if (role === 'shelter') {
    const toConfirm = data.claims.filter((c) => c.shelterId === data.me.shelterId && c.status === 'DELIVERED').length;
    return [
      { id: 'requests', label: 'Requests', icon: 'list' },
      { id: 'arrivals', label: 'Arrivals', icon: 'truck', badge: toConfirm || undefined },
      { id: 'history', label: 'History', icon: 'clock' },
    ];
  }
  if (role === 'keeper') {
    const reserved = data.claims.filter((c) => c.pointId === data.me.pointId && c.status === 'CLAIMED').length;
    return [
      { id: 'intake', label: 'Intake', icon: 'camera' },
      { id: 'handovers', label: 'Handovers', icon: 'hand', badge: reserved || undefined },
      { id: 'stock', label: 'Stock', icon: 'box' },
    ];
  }
  return [
    { id: 'overview', label: 'Overview', icon: 'chart' },
    { id: 'shelters', label: 'Shelters', icon: 'home' },
    { id: 'volunteers', label: 'Volunteers', icon: 'people' },
  ];
}

export default function App() {
  const [personas, setPersonas] = useState<User[] | null>(null);
  const [personaError, setPersonaError] = useState<string | null>(null);
  const [mode, setMode] = useState<string>('local');
  const [userId, setUserId] = useState<string | null>(() => localStorage.getItem('blanketrun.userId'));
  const [data, setData] = useState<Bootstrap | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<string>('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [live, setLive] = useState<LiveState>('connecting');
  const [clock, setClock] = useState<number>(() => Date.now());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [resetting, setResetting] = useState(false);
  const toastSeq = useRef(0);
  const refreshTimer = useRef<number | null>(null);

  const notify = useCallback((message: string, tone: Toast['tone'] = 'info') => {
    const id = ++toastSeq.current;
    setToasts((t) => [...t.slice(-2), { id, message, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'bad' ? 6500 : 4500);
  }, []);

  // Load personas + mode once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [p, h] = await Promise.all([
          client.personas(),
          client.health().catch(() => ({ mode: 'local', time: Date.now() })),
        ]);
        if (cancelled) return;
        setPersonas(p.personas);
        setMode(h.mode);
        const stored = localStorage.getItem('blanketrun.userId');
        if (stored && !p.personas.some((u) => u.userId === stored)) {
          localStorage.removeItem('blanketrun.userId');
          setUserId(null);
        }
      } catch (err) {
        if (!cancelled) setPersonaError(err instanceof Error ? err.message : 'Could not reach the API server');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Tick the clock once a second so leases and "needed by" stay live.
  useEffect(() => {
    const t = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      const d = await client.bootstrap(userId);
      setData(d);
      setLoadError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        localStorage.removeItem('blanketrun.userId');
        setUserId(null);
        setData(null);
      } else {
        setLoadError(err instanceof Error ? err.message : 'Could not load the board');
      }
    }
  }, [userId]);

  // Initial load + live updates whenever the demo user changes.
  useEffect(() => {
    if (!userId) {
      setData(null);
      return;
    }
    let cancelled = false;
    setData((prev) => (prev && prev.me.userId === userId ? prev : null));
    refresh();

    const scheduleRefresh = () => {
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        if (!cancelled) refresh();
      }, 120);
    };

    const es = new EventSource(eventsUrl(userId));
    setLive('connecting');
    es.onopen = () => {
      if (!cancelled) setLive('live');
    };
    es.onerror = () => {
      if (!cancelled) setLive('offline');
    };
    es.addEventListener('change', scheduleRefresh);
    es.addEventListener('hello', scheduleRefresh);

    const poll = window.setInterval(() => {
      if (!cancelled) refresh();
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !cancelled) refresh();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      es.close();
      window.clearInterval(poll);
      window.clearTimeout(refreshTimer.current ?? undefined);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId, refresh]);

  // Keep the active tab valid for the current role / data.
  const tabs = useMemo(() => (data ? tabsFor(data.me.role, data) : []), [data]);
  useEffect(() => {
    if (tabs.length === 0) return;
    if (!tabs.some((t) => t.id === tab)) setTab(tabs[0]!.id);
  }, [tabs, tab]);

  function pickUser(id: string) {
    localStorage.setItem('blanketrun.userId', id);
    setTab('');
    setData(null);
    setUserId(id);
    setToasts([]);
    window.scrollTo(0, 0);
  }

  function switchUser() {
    localStorage.removeItem('blanketrun.userId');
    setUserId(null);
    setData(null);
    setTab('');
    setToasts([]);
    setMenuOpen(false);
  }

  function selectTab(id: string) {
    setTab(id);
    window.scrollTo(0, 0);
  }

  async function sweepNow() {
    if (!userId) return;
    try {
      const res = await client.sweep(userId);
      notify(
        res.released.length
          ? `Released ${res.released.length} expired pickup${res.released.length === 1 ? '' : 's'} back to the board.`
          : 'No expired leases to release right now.',
        res.released.length ? 'good' : 'info',
      );
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sweep failed', 'bad');
    }
  }

  async function resetDemo() {
    if (!userId) return;
    setMenuOpen(false);
    setResetting(true);
    try {
      await client.reset(userId);
      notify('Demo data reset to the start of the night.', 'good');
      await refresh();
      setTab('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Reset failed', 'bad');
    } finally {
      setResetting(false);
    }
  }

  if (!userId || !data) {
    if (personaError) {
      return (
        <div className="login">
          <div className="login-brand">
            <span className="logo big">
              <Icon name="blanket" size={22} />
            </span>
            Blanket Run
          </div>
          <h1>The board could not reach the API</h1>
          <p className="lead">{personaError}</p>
          <p className="login-foot">
            Start both servers with <code>npm run dev</code> from the project root, then reload this page.
          </p>
        </div>
      );
    }
    if (userId && !loadError) {
      return (
        <div className="login">
          <div className="login-brand">
            <span className="logo big">
              <Icon name="blanket" size={22} />
            </span>
            Blanket Run
          </div>
          <h1>Warming up the board…</h1>
          <div className="mt-16">
            <Spinner label="Loading live stock, requests and pickups" />
          </div>
        </div>
      );
    }
    if (userId && loadError) {
      return (
        <div className="login">
          <div className="login-brand">
            <span className="logo big">
              <Icon name="blanket" size={22} />
            </span>
            Blanket Run
          </div>
          <h1>Could not load the board</h1>
          <p className="lead">{loadError}</p>
          <button className="btn primary" onClick={() => refresh()}>
            Try again
          </button>
          <button className="btn outline" onClick={switchUser}>
            Pick a different user
          </button>
        </div>
      );
    }
    return <Login personas={personas} onPick={pickUser} />;
  }

  const role = data.me.role;
  const activeTab = tabs.some((t) => t.id === tab) ? tab : (tabs[0]?.id ?? '');

  return (
    <div className="app">
      <header className="bar">
        <div className="brand">
          <span
            className="logo"
            title={
              live === 'live'
                ? 'Live updates connected'
                : live === 'offline'
                  ? 'Reconnecting to live updates'
                  : 'Connecting to live updates'
            }
          >
            <Icon name="blanket" size={18} />
            <i className={live === 'live' ? 'live' : live === 'offline' ? 'offline' : ''} />
          </span>
          Blanket Run
        </div>
        <button
          type="button"
          className="role"
          onClick={() => setMenuOpen(true)}
          aria-label={`Signed in as ${data.me.name}, ${ROLE_SHORT[role]}. Switch demo user`}
        >
          {ROLE_SHORT[role]}
          <Icon name="down" size={14} />
        </button>
      </header>

      <main className="screen">
        {role === 'organiser' ? (
          <OrganiserView data={data} clock={clock} people={personas ?? [data.me]} tab={activeTab} />
        ) : role === 'volunteer' ? (
          <VolunteerView data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} goTab={setTab} tab={activeTab} />
        ) : role === 'shelter' ? (
          <ShelterView data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} goTab={setTab} tab={activeTab} />
        ) : (
          <KeeperView data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} goTab={setTab} tab={activeTab} />
        )}
      </main>

      <nav className="tabs" aria-label="Main">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tab${activeTab === t.id ? ' on' : ''}`}
            onClick={() => selectTab(t.id)}
            aria-current={activeTab === t.id ? 'page' : undefined}
          >
            <Icon name={t.icon} />
            <span>{t.label}</span>
            {t.badge ? <span className="count">{t.badge}</span> : null}
          </button>
        ))}
      </nav>

      <Sheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title="Switch demo user"
        subtitle={`${data.me.name} · ${ROLE_SHORT[role]}`}
      >
        {ROLE_ORDER.map((r) => {
          const people = (personas ?? []).filter((p) => p.role === r);
          if (people.length === 0) return null;
          return (
            <div key={r}>
              <div className="role-group-label">{ROLE_TITLES[r]}</div>
              <div className="role-list">
                {people.map((p) => {
                  const on = p.userId === data.me.userId;
                  return (
                    <button
                      key={p.userId}
                      type="button"
                      className={`role-item${on ? ' on' : ''}`}
                      onClick={() => {
                        setMenuOpen(false);
                        if (!on) pickUser(p.userId);
                      }}
                    >
                      <Avatar name={p.name} />
                      <span className="pt">
                        <strong>{p.name}</strong>
                        <span>{personaLine(p)}</span>
                      </span>
                      {on ? <Icon name="check" size={18} className="tick" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        <div className="menu-foot">
          <div className="menu-row">
            <span>
              <strong>Live updates</strong>
              <span className="lr-sub">
                {live === 'live'
                  ? 'Connected — the board refreshes as claims move'
                  : live === 'offline'
                    ? 'Reconnecting…'
                    : 'Connecting…'}
              </span>
            </span>
            <span className={`live-dot ${live}`} aria-hidden="true" />
          </div>
          {mode === 'local' ? (
            <>
              <div className="menu-row">
                <span>
                  <strong>Release expired leases</strong>
                  <span className="lr-sub">Free any pickup whose 45-minute lease has lapsed</span>
                </span>
                <button type="button" className="btn outline sm auto" onClick={sweepNow}>
                  Release
                </button>
              </div>
              <div className="menu-row">
                <span>
                  <strong>Reset demo data</strong>
                  <span className="lr-sub">Back to the start of the night</span>
                </span>
                <button type="button" className="btn ghost sm auto" onClick={resetDemo} disabled={resetting}>
                  {resetting ? 'Resetting…' : 'Reset'}
                </button>
              </div>
            </>
          ) : null}
          <p className="menu-note">
            State is stored{' '}
            {mode === 'dynamo'
              ? 'in Amazon DynamoDB (6 tables, single-region ap-south-1).'
              : 'in the local DynamoDB-compatible transaction store — the same rules run on Amazon DynamoDB.'}{' '}
            Simulated Delhi collection points and shelters, demo data only.
          </p>
        </div>
      </Sheet>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`} role="status">
            <Icon name={t.tone === 'good' ? 'check' : t.tone === 'bad' || t.tone === 'warn' ? 'alert' : 'info'} size={17} />
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Login({ personas, onPick }: { personas: User[] | null; onPick: (id: string) => void }) {
  return (
    <div className="login">
      <div className="login-brand">
        <span className="logo big">
          <Icon name="blanket" size={22} />
        </span>
        Blanket Run
      </div>
      <h1>Warmth shouldn’t wait on a group chat.</h1>
      <p className="lead">
        Donated blankets pile up across the city while shelters ask for specific things. Blanket Run gives volunteers, shelters,
        collection points and organisers one live picture — and makes sure two volunteers can never claim the same pickup.
      </p>

      {!personas ? (
        <div className="mt-16">
          <Spinner label="Loading demo people…" />
        </div>
      ) : (
        ROLE_ORDER.map((role) => {
          const people = personas.filter((p) => p.role === role);
          if (people.length === 0) return null;
          return (
            <section className="persona-group" key={role}>
              <h2>{ROLE_TITLES[role]}</h2>
              <div>
                {people.map((p) => (
                  <button key={p.userId} type="button" className="persona-btn" onClick={() => onPick(p.userId)}>
                    <Avatar name={p.name} size="lg" />
                    <span className="pt">
                      <strong>{p.name}</strong>
                      <span>{personaLine(p)}</span>
                    </span>
                    <Icon name="chevron" size={18} />
                  </button>
                ))}
              </div>
            </section>
          );
        })
      )}

      <p className="login-foot">
        Demo data only — simulated Delhi collection points and shelters. Tip: open two browser windows as two volunteers to watch the
        claim race live. Pick a persona to enter the board.
      </p>
    </div>
  );
}
