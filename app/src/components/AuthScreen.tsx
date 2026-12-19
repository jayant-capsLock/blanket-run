import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { client } from '../api';
import type { AuthResult, Role, User } from '../types';
import { Avatar, GlideTabs, Icon, LiquidButton, Magnetic, ProgressButton, Skeleton } from './ui';

const ROLE_ORDER: Role[] = ['volunteer', 'shelter', 'keeper', 'organiser'];
const ROLE_TAB: Record<Role, string> = {
  volunteer: 'Volunteer',
  shelter: 'Shelter',
  keeper: 'Keeper',
  organiser: 'Organiser',
};
const ROLE_TITLES: Record<Role, string> = {
  volunteer: 'Volunteers',
  shelter: 'Shelter coordinators',
  keeper: 'Collection-point keepers',
  organiser: 'Organiser',
};
const ROLE_BLURB: Record<Role, string> = {
  volunteer: 'Claim pickups, collect from a point and deliver to the shelter.',
  shelter: 'Set up your shelter and pin, then post what you need tonight.',
  keeper: 'Set up your collection point and log donated stock.',
  organiser: 'See the whole night: deliveries, unmet need and everyone on the board.',
};
function personaCardLine(p: User): string {
  if (p.role === 'shelter') return p.shelterName ?? p.area ?? 'Shelter coordinator';
  if (p.role === 'keeper') return p.area ?? 'Collection point';
  if (p.role === 'organiser') return 'Read-only overview';
  return 'Can claim pickups';
}

type Mode = 'signin' | 'signup';
type Panel = 'account' | 'demo';
const PANEL_TABS: { id: Panel; label: string }[] = [
  { id: 'account', label: 'Account' },
  { id: 'demo', label: 'Demo accounts' },
];

export function AuthScreen({
  personas,
  personasLoading,
  mode,
  onAuthed,
  onDonor,
}: {
  personas: User[];
  personasLoading: boolean;
  mode: string;
  onAuthed: (result: AuthResult) => void;
  onDonor: () => void;
}) {
  const [authMode, setAuthMode] = useState<Mode>('signin');
  const [role, setRole] = useState<Role>('volunteer');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [demoBusy, setDemoBusy] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const [panel, setPanel] = useState<Panel>('account');
  const [drag, setDrag] = useState(0);
  const [dragging, setDragging] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const accountPaneRef = useRef<HTMLElement>(null);
  const demoPaneRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{ id: number; x: number; y: number; axis: 'x' | 'y' | null } | null>(null);
  const lastDragAt = useRef(0);

  useEffect(() => {
    document.body.classList.add('auth-lock');
    return () => document.body.classList.remove('auth-lock');
  }, []);

  useEffect(() => {
    const account = accountPaneRef.current as (HTMLElement & { inert?: boolean }) | null;
    const demo = demoPaneRef.current as (HTMLElement & { inert?: boolean }) | null;
    if (account) account.inert = panel !== 'account';
    if (demo) demo.inert = panel !== 'demo';
  }, [panel]);

  function switchMode(next: Mode) {
    setAuthMode(next);
    setError(null);
  }

  function goPanel(next: Panel) {
    if (next === panel) return;
    setError(null);
    setDrag(0);
    setDragging(false);
    setPanel(next);
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select')) {
      dragRef.current = null;
      return;
    }
    dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null };
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      d.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
      if (d.axis === 'x') {
        setDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Pointer capture is best-effort (synthetic pointers / older browsers).
        }
      }
    }
    if (d.axis !== 'x') return;
    const width = viewportRef.current?.clientWidth ?? 360;
    const atEdge = (panel === 'account' && dx > 0) || (panel === 'demo' && dx < 0);
    const offset = atEdge ? dx * 0.25 : dx;
    setDrag(Math.max(-width, Math.min(width, offset)));
  }

  function onPointerEnd(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.axis === 'x') {
      lastDragAt.current = Date.now();
      const dx = e.clientX - d.x;
      const width = viewportRef.current?.clientWidth ?? 360;
      const threshold = Math.min(64, width * 0.16);
      setDrag(0);
      if (dx <= -threshold && panel === 'account') goPanel('demo');
      else if (dx >= threshold && panel === 'demo') goPanel('account');
    } else {
      setDrag(0);
    }
  }

  async function submitSignin(): Promise<boolean> {
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return false;
    }
    try {
      const res = await client.auth.signin({ email: email.trim(), password });
      onAuthed(res);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.');
      return false;
    }
  }

  async function submitSignup(): Promise<boolean> {
    setError(null);
    if (!name.trim()) {
      setError('Tell us your name so coordinators know who is coming.');
      return false;
    }
    if (!email.trim()) {
      setError('Enter your email address.');
      return false;
    }
    if (password.length < 8) {
      setError('Use a password with at least 8 characters.');
      return false;
    }
    try {
      const res = await client.auth.signup({
        email: email.trim(),
        password,
        name: name.trim(),
        role,
      });
      onAuthed(res);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the account.');
      return false;
    }
  }

  async function demoLogin(userId: string) {
    if (demoBusy) return;
    setError(null);
    setDemoBusy(userId);
    try {
      const res = await client.auth.demo(userId);
      onAuthed(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open that demo account.');
    } finally {
      setDemoBusy(null);
    }
  }

  return (
    <div className="login auth-screen">
      <div className="auth-top">
        <div className="login-brand">
          <span className="logo big">
            <img className="logo-img" src="/logo.png" alt="" />
          </span>
          Blanket <span className="brand-run">Run</span>
          <span className="mode-pill" title="Where this board is stored">
            {mode === 'dynamo' ? 'AWS · DynamoDB' : 'Local dev'}
          </span>
        </div>
        <GlideTabs<Panel>
          tabs={PANEL_TABS}
          value={panel}
          onChange={goPanel}
          ariaLabel="Account or demo accounts"
          className="glide-panels"
          pillInset={3}
        />
      </div>

      <div
        ref={viewportRef}
        className="auth-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={(e) => {
          if (dragRef.current?.id === e.pointerId) {
            dragRef.current = null;
            setDragging(false);
            setDrag(0);
            if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onClickCapture={(e) => {
          if (Date.now() - lastDragAt.current < 300) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <div
          className={`auth-track${dragging ? ' dragging' : ''}`}
          style={{ transform: `translate3d(${panel === 'demo' ? -100 : 0}%, 0, 0) translate3d(${drag}px, 0, 0)` }}
        >
          <section
            ref={accountPaneRef}
            className={`auth-pane auth-pane-account${authMode === 'signup' ? ' auth-pane-signup' : ''}`}
            aria-label="Account"
            aria-hidden={panel !== 'account'}
          >
            <div className="auth-intro">
              <h1>{authMode === 'signin' ? 'Warmth shouldn’t wait.' : 'Create your account.'}</h1>
              {authMode === 'signin' ? (
                <p className="auth-sub">One live board for donors, volunteers, shelters and collection points across Delhi.</p>
              ) : null}
            </div>

            <section className="auth-card" aria-label="Account">
        <GlideTabs
          tabs={[
            { id: 'signin', label: 'Sign in' },
            { id: 'signup', label: 'Create account' },
          ]}
          value={authMode}
          onChange={switchMode}
          ariaLabel="Account mode"
          className="glide-mode"
          pillInset={3}
        />

        {error ? (
          <div className="form-err" role="alert">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </div>
        ) : null}

        {authMode === 'signin' ? (
          <form
            ref={formRef}
            className="auth-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              formRef.current?.querySelector<HTMLButtonElement>('button.progress-btn')?.click();
            }}
          >
            <label className="field">
              <span className="lbl">Email</span>
              <input
                className="inp"
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
            <label className="field">
              <span className="lbl">Password</span>
              <input
                className="inp"
                type="password"
                name="password"
                autoComplete="current-password"
                placeholder="Your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
            <Magnetic block>
              <ProgressButton onClick={submitSignin} loadingLabel="Signing in…" successLabel="Signed in">
                Sign in
              </ProgressButton>
            </Magnetic>
            <p className="form-note">
              New here?{' '}
              <button type="button" className="link-btn" onClick={() => switchMode('signup')}>
                Create a real account
              </button>{' '}
              for your role.
            </p>
          </form>
        ) : (
          <form
            ref={formRef}
            className="auth-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              formRef.current?.querySelector<HTMLButtonElement>('button.progress-btn')?.click();
            }}
          >
            <div>
              <div className="lbl">I’m joining as</div>
              <GlideTabs
                tabs={ROLE_ORDER.map((r) => ({ id: r, label: ROLE_TAB[r] }))}
                value={role}
                onChange={setRole}
                ariaLabel="Role"
                className="glide-roles"
                pillInset={3}
              />
              <p className="role-hint">{ROLE_BLURB[role]}</p>
            </div>
            <label className="field">
              <span className="lbl">Full name</span>
              <input
                className="inp"
                type="text"
                name="name"
                autoComplete="name"
                placeholder="e.g. Asha Verma"
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={2}
                required
              />
            </label>
            <label className="field">
              <span className="lbl">Email</span>
              <input
                className="inp"
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
            <label className="field">
              <span className="lbl">Password</span>
              <input
                className="inp"
                type="password"
                name="new-password"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                required
              />
            </label>
            <Magnetic block>
              <ProgressButton onClick={submitSignup} loadingLabel="Creating account…" successLabel="Account created">
                {role === 'volunteer' || role === 'organiser' ? 'Create account' : role === 'shelter' ? 'Create account & set up shelter' : 'Create account & set up point'}
              </ProgressButton>
            </Magnetic>
            <p className="form-note">Hashed with scrypt — never shown to anyone.</p>
          </form>
        )}

        <div className="auth-divider">
          <span>or</span>
        </div>
        <Magnetic block>
          <LiquidButton variant="outline" onClick={onDonor}>
            <Icon name="pin" size={17} />
            Donate without an account
          </LiquidButton>
        </Magnetic>
        <p className="form-note center">No sign-up: see collection points on a street map and how to reach them.</p>
            </section>

            {authMode === 'signin' ? (
              <p className="auth-swipe">
                Just looking?{' '}
                <button type="button" className="link-btn" onClick={() => goPanel('demo')}>
                  Slide to demo accounts
                </button>
              </p>
            ) : null}
          </section>

          <section
            ref={demoPaneRef}
            className="auth-pane auth-pane-demo"
            aria-label="Demo accounts"
            aria-hidden={panel !== 'demo'}
          >
            <div className="demo-head">
              <h2>Demo accounts — one tap</h2>
              <p>Simulated Delhi personas for each role. Tapping one still creates a real session on the server.</p>
            </div>
            {error ? (
              <div className="form-err" role="alert">
                <Icon name="alert" size={16} />
                <span>{error}</span>
              </div>
            ) : null}
            {personasLoading ? (
              <div className="demo-skel" role="status" aria-label="Loading demo personas">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="demo-skel-row">
                    <Skeleton width={34} height={34} radius={999} />
                    <div className="grow">
                      <Skeleton width="42%" height={13} />
                      <div className="mt-6">
                        <Skeleton width="64%" height={11} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="demo-grid handoff-in">
                {ROLE_ORDER.map((r) => {
                  const people = personas.filter((p) => p.role === r);
                  if (people.length === 0) return null;
                  return (
                    <div className="persona-group" key={r}>
                      <h2>
                        {ROLE_TITLES[r]} <span className="demo-tag">Demo</span>
                      </h2>
                      <div className="persona-grid">
                        {people.map((p) => (
                          <button
                            key={p.userId}
                            type="button"
                            className="persona-btn"
                            disabled={demoBusy !== null}
                            onClick={() => void demoLogin(p.userId)}
                          >
                            <Avatar name={p.name} />
                            <span className="pt">
                              <strong>{p.name}</strong>
                              <span>{personaCardLine(p)}</span>
                            </span>
                            {demoBusy === p.userId ? <span className="pb-spin dark" aria-hidden="true" /> : null}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
