import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, client, eventsUrl } from './api';
import type { Bootstrap, Role, User } from './types';
import { VolunteerView } from './components/VolunteerView';
import { ShelterView } from './components/ShelterView';
import { KeeperView } from './components/KeeperView';
import { ImpactView } from './components/ImpactView';
import { Icon, Spinner } from './components/ui';

type Toast = { id: number; message: string; tone: 'info' | 'good' | 'warn' | 'bad' };
type LiveState = 'connecting' | 'live' | 'offline';

const ROLE_META: Record<Role, { title: string; icon: string; desc: string }> = {
  volunteer: { title: 'Volunteers', icon: 'truck', desc: 'See what shelters need most tonight, claim a pile nobody else can take, carry it, deliver it.' },
  shelter: { title: 'Shelter coordinators', icon: 'home', desc: 'Post what you need, change it when the night shifts, and confirm what actually arrives.' },
  keeper: { title: 'Collection-point keepers', icon: 'box', desc: 'Log drop-offs in seconds and see exactly what is reserved for pickup.' },
};

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

function roleLabel(role: Role): string {
  return role === 'volunteer' ? 'Volunteer' : role === 'shelter' ? 'Shelter coordinator' : 'Point keeper';
}

function tabsFor(role: Role, data: Bootstrap): { id: string; label: string; icon: string; badge?: number }[] {
  if (role === 'volunteer') {
    const active = data.claims.filter((c) => c.volunteerId === data.me.userId && c.isActive).length;
    return [
      { id: 'tonight', label: 'Tonight', icon: 'flame' },
      { id: 'pickups', label: 'My pickups', icon: 'truck', badge: active || undefined },
      { id: 'impact', label: 'Impact', icon: 'spark' },
    ];
  }
  if (role === 'shelter') {
    const toConfirm = data.claims.filter((c) => c.shelterId === data.me.shelterId && c.status === 'DELIVERED').length;
    return [
      { id: 'requests', label: 'Our requests', icon: 'home' },
      { id: 'pickups', label: 'Pickups', icon: 'truck', badge: toConfirm || undefined },
      { id: 'impact', label: 'Impact', icon: 'spark' },
    ];
  }
  const reserved = data.claims.filter((c) => c.pointId === data.me.pointId && c.status === 'CLAIMED').length;
  return [
    { id: 'point', label: 'Our point', icon: 'box' },
    { id: 'pickups', label: 'Reserved pickups', icon: 'truck', badge: reserved || undefined },
    { id: 'impact', label: 'Impact', icon: 'spark' },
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
  const [live, setLive] = useState<LiveState>('connecting');
  const [clock, setClock] = useState<number>(() => Date.now());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [resetting, setResetting] = useState(false);
  const toastSeq = useRef(0);
  const refreshTimer = useRef<number | null>(null);

  const notify = useCallback((message: string, tone: Toast['tone'] = 'info') => {
    const id = ++toastSeq.current;
    setToasts((t) => [...t.slice(-3), { id, message, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'bad' ? 6500 : 4500);
  }, []);

  // Load personas + mode once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [p, h] = await Promise.all([client.personas(), client.health().catch(() => ({ mode: 'local', time: Date.now() }))]);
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
    if (!tabs.some((t) => t.id === tab)) setTab(tabs[0].id);
  }, [tabs, tab]);

  function pickUser(id: string) {
    localStorage.setItem('blanketrun.userId', id);
    setTab('');
    setData(null);
    setUserId(id);
  }

  function switchUser() {
    localStorage.removeItem('blanketrun.userId');
    setUserId(null);
    setData(null);
    setTab('');
  }

  async function sweepNow() {
    if (!userId) return;
    try {
      const res = await client.sweep(userId);
      notify(res.released.length ? `Released ${res.released.length} expired pickup${res.released.length === 1 ? '' : 's'} back to the board.` : 'No expired leases to release right now.', res.released.length ? 'good' : 'info');
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sweep failed', 'bad');
    }
  }

  async function resetDemo() {
    if (!userId) return;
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
          <div className="login-hero">
            <div className="brand-mark big">
              <Icon name="flame" size={28} />
            </div>
            <h1>The board could not reach the API</h1>
            <p className="lead">{personaError}</p>
            <p className="login-foot">
              Start both servers with <code>npm run dev</code> from the project root, then reload this page.
            </p>
          </div>
        </div>
      );
    }
    if (userId && !loadError) {
      return (
        <div className="login">
          <div className="login-hero">
            <div className="brand-mark big">
              <Icon name="flame" size={28} />
            </div>
            <h1>Warming up the board…</h1>
            <Spinner label="Loading live stock, requests and pickups" />
          </div>
        </div>
      );
    }
    if (userId && loadError) {
      return (
        <div className="login">
          <div className="login-hero">
            <div className="brand-mark big">
              <Icon name="flame" size={28} />
            </div>
            <h1>Could not load the board</h1>
            <p className="lead">{loadError}</p>
            <div className="row gap-8 center mt-16">
              <button className="btn btn-warm" onClick={() => refresh()}>
                Try again
              </button>
              <button className="btn btn-ghost" onClick={switchUser}>
                Pick a different user
              </button>
            </div>
          </div>
        </div>
      );
    }
    return <Login personas={personas} onPick={pickUser} />;
  }

  const role = data.me.role;
  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id ?? '';
  const isImpact = activeTab === 'impact';

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark">
              <Icon name="flame" size={20} />
            </div>
            <div>
              <div className="brand-name">Blanket Run</div>
              <div className="brand-sub">Winter Hacks ’26 · Delhi demo</div>
            </div>
          </div>
          <div className="top-right">
            <span className={`live-pill ${live === 'live' ? 'is-live' : live === 'offline' ? 'is-offline' : ''}`} title={live === 'live' ? 'Live updates connected' : 'Reconnecting to live updates'}>
              <i className="live-dot" />
              <span className="live-text">{live === 'live' ? 'Live' : live === 'offline' ? 'Reconnecting' : 'Connecting'}</span>
            </span>
            <button className="user-chip" onClick={switchUser} title="Switch demo user">
              <span className="avatar">{initials(data.me.name)}</span>
              <span className="user-chip-text">
                <strong>{data.me.name}</strong>
                <span>{roleLabel(role)}</span>
              </span>
              <Icon name="refresh" size={14} />
            </button>
          </div>
        </div>
      </header>

      <div className="tabs-wrap">
        <nav className="tabs" aria-label="Sections">
          {tabs.map((t) => (
            <button key={t.id} className={`tab ${activeTab === t.id ? 'is-active' : ''}`} onClick={() => setTab(t.id)}>
              <Icon name={t.icon} size={15} />
              {t.label}
              {t.badge ? <span className="tab-badge">{t.badge}</span> : null}
            </button>
          ))}
        </nav>
      </div>

      <main className="container">
        {isImpact ? (
          <ImpactView data={data} clock={clock} people={personas ?? [data.me]} />
        ) : role === 'volunteer' ? (
          <VolunteerView data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} goTab={setTab} tab={activeTab} />
        ) : role === 'shelter' ? (
          <ShelterView data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} goTab={setTab} tab={activeTab} />
        ) : (
          <KeeperView data={data} userId={userId} clock={clock} refresh={refresh} notify={notify} goTab={setTab} tab={activeTab} />
        )}

        <footer className="footer">
          <span>
            Blanket Run · simulated Delhi collection points &amp; shelters for a hackathon demo · state stored {mode === 'dynamo' ? 'in Amazon DynamoDB' : 'in the local DynamoDB-compatible transaction store'}.
          </span>
          {mode === 'local' ? (
            <div className="demo-controls">
              <button className="btn btn-ghost btn-sm" onClick={sweepNow} title="Release expired leases now">
                <Icon name="clock" size={13} /> Release expired leases
              </button>
              <button className="btn btn-ghost btn-sm" onClick={resetDemo} disabled={resetting}>
                <Icon name="refresh" size={13} /> {resetting ? 'Resetting…' : 'Reset demo data'}
              </button>
            </div>
          ) : null}
        </footer>
      </main>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            <Icon name={t.tone === 'good' ? 'check' : t.tone === 'bad' || t.tone === 'warn' ? 'alert' : 'spark'} size={16} />
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Login({ personas, onPick }: { personas: User[] | null; onPick: (id: string) => void }) {
  const roles: Role[] = ['volunteer', 'shelter', 'keeper'];
  return (
    <div className="login">
      <div className="login-hero">
        <div className="login-brand">
          <div className="brand-mark big">
            <Icon name="flame" size={26} />
          </div>
          <span>Blanket Run</span>
        </div>
        <h1>
          Warmth shouldn’t wait
          <br />
          on a <span className="warm-text">group chat</span>.
        </h1>
        <p className="lead">
          Donated blankets pile up across the city while shelters ask for specific things. Blanket Run gives volunteers, shelters and
          collection points one live picture — and makes sure two volunteers can never claim the same pickup.
        </p>
      </div>

      {!personas ? (
        <Spinner label="Loading demo people…" />
      ) : (
        <div className="persona-grid">
          {roles.map((role) => {
            const meta = ROLE_META[role];
            const people = personas.filter((p) => p.role === role);
            return (
              <section className={`persona-col persona-${role}`} key={role}>
                <h3>
                  <span className="persona-icon">
                    <Icon name={meta.icon} size={18} />
                  </span>
                  {meta.title}
                </h3>
                <p className="persona-desc">{meta.desc}</p>
                {people.map((p) => (
                  <button key={p.userId} className="persona-btn" onClick={() => onPick(p.userId)}>
                    <span className="avatar lg">{initials(p.name)}</span>
                    <span className="persona-text">
                      <strong>{p.name}</strong>
                      <span>
                        {p.role === 'keeper'
                          ? 'Collection point keeper'
                          : p.role === 'shelter'
                            ? p.shelterName
                            : 'Volunteer · can claim pickups'}
                      </span>
                    </span>
                    <Icon name="chevron" size={16} />
                  </button>
                ))}
              </section>
            );
          })}
        </div>
      )}

      <p className="login-foot">
        Demo data only — simulated Delhi collection points and shelters. Tip: open two browser windows as two volunteers to watch the
        claim race live. Runs locally against the same transaction rules used on Amazon DynamoDB.
      </p>
    </div>
  );
}
