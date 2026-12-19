import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, client, eventsUrl, setAuthToken, setUnauthorizedHandler } from './api';
import type { AuthResult, Bootstrap, Role, User } from './types';
import { AuthScreen } from './components/AuthScreen';
import { DonorView } from './components/DonorView';
import { SetupView } from './components/SetupView';
import { VolunteerView } from './components/VolunteerView';
import { ShelterView } from './components/ShelterView';
import { KeeperView } from './components/KeeperView';
import { OrganiserView } from './components/OrganiserView';
import {
  Avatar,
  BoardSkeleton,
  GlideTabs,
  HoldButton,
  Icon,
  Sheet,
} from './components/ui';

type Toast = { id: number; message: string; tone: 'info' | 'good' | 'warn' | 'bad' };
type LiveState = 'connecting' | 'live' | 'offline';

const TOKEN_KEY = 'blanketrun.token';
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

// The raw session token is read once at module load so the very first API call can use it.
const initialToken = typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null;
setAuthToken(initialToken);

function personaLine(p: User): string {
  if (p.role === 'shelter') return p.shelterName ? `${p.shelterName} · coordinator` : 'Shelter coordinator';
  if (p.role === 'keeper') return p.area ? `Collection-point keeper · ${p.area}` : 'Collection-point keeper';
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

function ToastStack({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.tone}`} role="status">
          <Icon name={t.tone === 'good' ? 'check' : t.tone === 'bad' || t.tone === 'warn' ? 'alert' : 'info'} size={17} />
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const [personas, setPersonas] = useState<User[]>([]);
  const [personasLoading, setPersonasLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [mode, setMode] = useState<string>('local');
  const [token, setToken] = useState<string | null>(initialToken);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [data, setData] = useState<Bootstrap | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingBoard, setLoadingBoard] = useState<boolean>(!!initialToken);
  const [view, setView] = useState<'auth' | 'donor'>(() => {
    if (typeof window === 'undefined') return 'auth';
    return new URLSearchParams(window.location.search).get('donate') === '1' ? 'donor' : 'auth';
  });
  const [tab, setTab] = useState<string>('');
  const [routeFocusId, setRouteFocusId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuOrigin, setMenuOrigin] = useState<{ x: number; y: number } | null>(null);
  const [editingSetup, setEditingSetup] = useState(false);
  const [demoBusy, setDemoBusy] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [live, setLive] = useState<LiveState>('connecting');
  const [clock, setClock] = useState<number>(() => Date.now());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);
  const refreshTimer = useRef<number | null>(null);

  const notify = useCallback((message: string, tone: Toast['tone'] = 'info') => {
    const id = ++toastSeq.current;
    setToasts((t) => [...t.slice(-2), { id, message, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'bad' ? 6500 : 4500);
  }, []);

  // A revoked or expired session (any 401 on a call that sent a token) drops us back to sign-in.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      localStorage.removeItem(TOKEN_KEY);
      setAuthToken(null);
      setToken(null);
      setData(null);
      setLoadingBoard(false);
      setEditingSetup(false);
      setMenuOpen(false);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Public personas + deployment mode once.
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
        setBootError(null);
      } catch (err) {
        if (!cancelled) setBootError(err instanceof Error ? err.message : 'Could not reach the API server');
      } finally {
        if (!cancelled) setPersonasLoading(false);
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
    if (!token) return;
    try {
      const d = await client.bootstrap();
      setData(d);
      setLoadError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        setAuthToken(null);
        setToken(null);
        setData(null);
      } else {
        setLoadError(err instanceof Error ? err.message : 'Could not load the board');
      }
    } finally {
      setLoadingBoard(false);
    }
  }, [token]);

  // Initial load + live updates whenever the session changes.
  useEffect(() => {
    if (!token) {
      setData(null);
      setLoadingBoard(false);
      return;
    }
    let cancelled = false;
    setData(null);
    setLoadError(null);
    setLoadingBoard(true);
    void refresh();

    const scheduleRefresh = () => {
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        if (!cancelled) void refresh();
      }, 120);
    };

    const es = new EventSource(eventsUrl(token));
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
      if (!cancelled) void refresh();
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !cancelled) void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      es.close();
      window.clearInterval(poll);
      window.clearTimeout(refreshTimer.current ?? undefined);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, sessionEpoch, refresh]);

  // Keep the active tab valid for the current role / data.
  const tabs = useMemo(() => (data ? tabsFor(data.me.role, data) : []), [data]);
  useEffect(() => {
    if (tabs.length === 0) return;
    if (!tabs.some((t) => t.id === tab)) {
      setTab(tabs[0]!.id);
      setRouteFocusId(null);
    }
  }, [tabs, tab]);

  function onAuthed(result: AuthResult) {
    localStorage.setItem(TOKEN_KEY, result.token);
    setAuthToken(result.token);
    setTab('');
    setRouteFocusId(null);
    setData(null);
    setLoadError(null);
    setEditingSetup(false);
    setMenuOpen(false);
    setToasts([]);
    setView('auth');
    setLoadingBoard(true);
    setToken(result.token);
    setSessionEpoch((e) => e + 1);
    window.scrollTo(0, 0);
  }

  async function signOut() {
    setMenuOpen(false);
    try {
      await client.auth.logout();
    } catch {
      /* session may already be gone */
    }
    localStorage.removeItem(TOKEN_KEY);
    setAuthToken(null);
    setToken(null);
    setData(null);
    setTab('');
    setRouteFocusId(null);
    setToasts([]);
    setEditingSetup(false);
    setLoadingBoard(false);
    window.scrollTo(0, 0);
  }

  async function switchDemo(userId: string) {
    if (demoBusy) return;
    setDemoBusy(userId);
    try {
      const res = await client.auth.demo(userId);
      // Revoke the session we are leaving, then adopt the demo persona's new session.
      await client.auth.logout().catch(() => {});
      onAuthed(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not open that demo account', 'bad');
    } finally {
      setDemoBusy(null);
    }
  }

  function goTab(id: string, focusClaimId?: string) {
    setRouteFocusId(focusClaimId ?? null);
    setTab(id);
    window.scrollTo(0, 0);
  }

  function selectTab(id: string) {
    goTab(id);
  }

  async function sweepNow() {
    try {
      const res = await client.sweep();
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
    setMenuOpen(false);
    setResetting(true);
    try {
      await client.reset();
      notify('Demo board reset to the start of the night. Real accounts and keeper points were kept.', 'good');
      await refresh();
      setRouteFocusId(null);
      setTab('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Reset failed', 'bad');
    } finally {
      setResetting(false);
    }
  }

  /* ----------------------------- early screens ----------------------------- */

  if (bootError) {
    return (
      <div className="login">
        <div className="login-brand">
          <span className="logo big">
            <img className="logo-img" src="/logo.png" alt="" />
          </span>
          Blanket <span className="brand-run">Run</span>
        </div>
        <h1>The board could not reach the API</h1>
        <p className="lead">{bootError}</p>
        <button className="btn primary mt-16" onClick={() => window.location.reload()}>
          Try again
        </button>
        <p className="login-foot">
          Start both servers with <code>npm run dev</code> from the project root, then reload this page.
        </p>
      </div>
    );
  }

  if (view === 'donor') {
    return (
      <>
        <DonorView onBack={() => setView('auth')} backLabel={token ? 'Back to board' : 'Sign in'} />
        <ToastStack toasts={toasts} />
      </>
    );
  }

  if (!token) {
    return (
      <>
        <AuthScreen
          personas={personas}
          personasLoading={personasLoading}
          mode={mode}
          onAuthed={onAuthed}
          onDonor={() => {
            setView('donor');
            window.scrollTo(0, 0);
          }}
        />
        <ToastStack toasts={toasts} />
      </>
    );
  }

  if (!data) {
    if (loadError) {
      return (
        <div className="login">
          <div className="login-brand">
            <span className="logo big">
              <img className="logo-img" src="/logo.png" alt="" />
            </span>
            Blanket <span className="brand-run">Run</span>
          </div>
          <h1>Could not load the board</h1>
          <p className="lead">{loadError}</p>
          <button className="btn primary mt-16" onClick={() => void refresh()}>
            Try again
          </button>
          <button className="btn outline" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      );
    }
    return (
      <>
        {loadingBoard ? (
          <BoardSkeleton label="Loading live stock, requests and pickups" />
        ) : (
          <div className="login">
            <div className="login-brand">
              <span className="logo big">
                <img className="logo-img" src="/logo.png" alt="" />
              </span>
              Blanket <span className="brand-run">Run</span>
            </div>
            <h1>Warming up the board…</h1>
            <p className="lead">Fetching your session’s live picture.</p>
            <button className="btn primary mt-16" onClick={() => void refresh()}>
              Reload
            </button>
          </div>
        )}
        <ToastStack toasts={toasts} />
      </>
    );
  }

  const role = data.me.role;
  const isPlaceRole = role === 'keeper' || role === 'shelter';
  const needsSetup =
    (role === 'keeper' && !data.me.pointId) || (role === 'shelter' && !data.me.shelterId);

  if (needsSetup) {
    return (
      <>
        <SetupView
          key={`${data.me.userId}-setup`}
          data={data}
          editing={false}
          notify={notify}
          onDone={async () => {
            await refresh();
            setTab('');
            window.scrollTo(0, 0);
          }}
          onSignOut={() => void signOut()}
        />
        <ToastStack toasts={toasts} />
      </>
    );
  }

  if (editingSetup && isPlaceRole) {
    return (
      <>
        <SetupView
          key={`${data.me.userId}-edit`}
          data={data}
          editing
          notify={notify}
          onDone={async () => {
            await refresh();
            setEditingSetup(false);
            window.scrollTo(0, 0);
          }}
          onCancel={() => {
            setEditingSetup(false);
            window.scrollTo(0, 0);
          }}
          onSignOut={() => void signOut()}
        />
        <ToastStack toasts={toasts} />
      </>
    );
  }

  const activeTab = tabs.some((t) => t.id === tab) ? tab : (tabs[0]?.id ?? '');
  const people = data.people ?? personas;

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
            <img className="logo-img" src="/logo.png" alt="" />
            <i className={live === 'live' ? 'live' : live === 'offline' ? 'offline' : ''} />
          </span>
          Blanket <span className="brand-run">Run</span>
        </div>
        <button
          type="button"
          className="role"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenuOrigin({ x: r.left + r.width / 2, y: r.bottom });
            setMenuOpen(true);
          }}
          aria-label={`Signed in as ${data.me.name}, ${ROLE_SHORT[role]}${data.me.demo ? ', demo account' : ', real account'}. Open account menu`}
        >
          {ROLE_SHORT[role]}
          <Icon name="down" size={14} />
        </button>
      </header>

      <main className="screen">
        <div key={`${role}:${activeTab}`} className="handoff-in">
          {role === 'organiser' ? (
            <OrganiserView data={data} clock={clock} people={people.length ? people : [data.me]} tab={activeTab} />
          ) : role === 'volunteer' ? (
            <VolunteerView
              data={data}
              userId={data.me.userId}
              clock={clock}
              refresh={refresh}
              notify={notify}
              goTab={goTab}
              routeFocusId={routeFocusId}
              tab={activeTab}
            />
          ) : role === 'shelter' ? (
            <ShelterView
              data={data}
              userId={data.me.userId}
              clock={clock}
              refresh={refresh}
              notify={notify}
              goTab={goTab}
              tab={activeTab}
            />
          ) : (
            <KeeperView
              data={data}
              userId={data.me.userId}
              clock={clock}
              refresh={refresh}
              notify={notify}
              goTab={goTab}
              tab={activeTab}
            />
          )}
        </div>
      </main>

      <GlideTabs
        tabs={tabs}
        value={activeTab}
        onChange={selectTab}
        ariaLabel="Main"
        className="tabs"
        pillInset={10}
      />

      <Sheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title="Account"
        subtitle={`${data.me.name} · ${ROLE_SHORT[role]}`}
        origin={menuOrigin}
      >
        <div className="menu-acct">
          <Avatar name={data.me.name} size="lg" />
          <div className="pt">
            <strong>{data.me.name}</strong>
            <span>{data.me.email ?? (data.me.demo ? 'Demo persona — no email' : 'Signed in')}</span>
            <span className="menu-tags">
              {ROLE_SHORT[role]} · {data.me.demo ? 'Demo account' : 'Real account'}
              {data.me.area && isPlaceRole ? ` · ${data.me.area}` : ''}
            </span>
          </div>
        </div>

        {isPlaceRole ? (
          <div className="menu-row">
            <span>
              <strong>{role === 'keeper' ? 'Edit collection point' : 'Edit shelter'}</strong>
              <span className="lr-sub">Name, area, hours and map pin</span>
            </span>
            <button
              type="button"
              className="btn outline sm auto"
              onClick={() => {
                setMenuOpen(false);
                setEditingSetup(true);
                window.scrollTo(0, 0);
              }}
            >
              <Icon name="edit" size={15} /> Edit
            </button>
          </div>
        ) : null}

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

        {role === 'organiser' ? (
          <div className="menu-row">
            <span>
              <strong>Release expired leases</strong>
              <span className="lr-sub">Free any pickup whose 45-minute lease has lapsed</span>
            </span>
            <button type="button" className="btn outline sm auto" onClick={() => void sweepNow()}>
              Release
            </button>
          </div>
        ) : null}

        {mode === 'local' && role === 'organiser' && data.me.demo ? (
          <div className="menu-row">
            <span>
              <strong>Reset demo data</strong>
              <span className="lr-sub">Demo board back to the start of the night. Hold to confirm.</span>
            </span>
            <HoldButton
              className="btn ghost sm auto"
              holdMs={800}
              confirmLabel="Keep holding…"
              disabled={resetting}
              onConfirm={() => void resetDemo()}
            >
              Reset
            </HoldButton>
          </div>
        ) : null}

        <button type="button" className="btn outline full mt-12" onClick={() => void signOut()}>
          <Icon name="logout" size={16} /> Sign out
        </button>

        <div className="role-group-label">Switch to a demo account (one tap)</div>
        <p className="menu-note mt-0">
          Demo personas are simulated Delhi accounts. Switching creates a real server session for the persona you pick — real sign-ups
          are never listed here.
        </p>
        {ROLE_ORDER.map((r) => {
          const list = personas.filter((p) => p.role === r);
          if (list.length === 0) return null;
          return (
            <div key={r}>
              <div className="role-group-label">{ROLE_TITLES[r]}</div>
              <div className="role-list">
                {list.map((p) => {
                  const on = p.userId === data.me.userId;
                  return (
                    <button
                      key={p.userId}
                      type="button"
                      className={`role-item${on ? ' on' : ''}`}
                      disabled={demoBusy !== null}
                      onClick={() => {
                        if (on) {
                          setMenuOpen(false);
                          return;
                        }
                        void switchDemo(p.userId);
                      }}
                    >
                      <Avatar name={p.name} />
                      <span className="pt">
                        <strong>
                          {p.name} <span className="demo-tag">Demo</span>
                        </strong>
                        <span>{personaLine(p)}</span>
                      </span>
                      {demoBusy === p.userId ? (
                        <span className="pb-spin dark" aria-hidden="true" />
                      ) : on ? (
                        <Icon name="check" size={18} className="tick" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        <div className="menu-foot">
          <p className="menu-note">
            State is stored{' '}
            {mode === 'dynamo'
              ? 'in Amazon DynamoDB (7 tables, single-region ap-south-1).'
              : 'in the local DynamoDB-compatible transaction store — the same rules run on Amazon DynamoDB.'}{' '}
            Seeded collection points and shelters are simulated demo data; real accounts you create persist on the server.
          </p>
        </div>
      </Sheet>

      <ToastStack toasts={toasts} />
    </div>
  );
}
