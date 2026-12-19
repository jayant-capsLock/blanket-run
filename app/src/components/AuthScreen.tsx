import { useRef, useState } from 'react';
import { client } from '../api';
import type { AuthResult, Role, User } from '../types';
import { Avatar, GlideTabs, Icon, LiquidButton, Magnetic, ProgressButton, Skeleton } from './ui';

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
const ROLE_BLURB: Record<Role, string> = {
  volunteer: 'Claim pickups, collect from a point and deliver to the shelter.',
  shelter: 'Set up your shelter and pin, then post what you need tonight.',
  keeper: 'Set up your collection point and log donated stock.',
  organiser: 'See the whole night: deliveries, unmet need and everyone on the board.',
};
const ROLE_ACTION: Record<Role, string> = {
  volunteer: 'Volunteer · can claim pickups',
  shelter: 'Shelter coordinator',
  keeper: 'Collection-point keeper',
  organiser: 'Read-only overview of the whole night',
};

function personaLine(p: User): string {
  if (p.role === 'shelter') return p.shelterName ? `${p.shelterName} · ${p.area ?? 'coordinator'}` : 'Shelter coordinator';
  if (p.role === 'keeper') return p.area ? `Collection-point keeper · ${p.area}` : 'Collection-point keeper';
  if (p.role === 'organiser') return ROLE_ACTION.organiser;
  return ROLE_ACTION.volunteer;
}

type Mode = 'signin' | 'signup';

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
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [demoBusy, setDemoBusy] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  function switchMode(next: Mode) {
    setAuthMode(next);
    setError(null);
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
        ...(phone.trim() ? { phone: phone.trim() } : {}),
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
      <div className="login-brand">
        <span className="logo big">
          <Icon name="blanket" size={22} />
        </span>
        Blanket Run
        <span className="mode-pill" title="Where this board is stored">
          {mode === 'dynamo' ? 'AWS · DynamoDB' : 'Local dev'}
        </span>
      </div>
      <h1>Warmth shouldn’t wait on a group chat.</h1>
      <p className="lead">
        Donated blankets pile up across the city while shelters ask for specific things. Blanket Run gives volunteers, shelters,
        collection points and organisers one live picture — and makes sure two volunteers can never claim the same pickup.
      </p>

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
              as a volunteer, shelter, keeper or organiser.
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
                tabs={ROLE_ORDER.map((r) => ({ id: r, label: ROLE_SHORT[r] }))}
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
            <label className="field">
              <span className="lbl">
                Phone <span className="opt-tag">optional</span>
              </span>
              <input
                className="inp"
                type="tel"
                name="phone"
                autoComplete="tel"
                inputMode="tel"
                placeholder="+91 …"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
            <Magnetic block>
              <ProgressButton onClick={submitSignup} loadingLabel="Creating account…" successLabel="Account created">
                {role === 'volunteer' || role === 'organiser' ? 'Create account' : role === 'shelter' ? 'Create account & set up shelter' : 'Create account & set up point'}
              </ProgressButton>
            </Magnetic>
            <p className="form-note">
              Passwords are salted and hashed with scrypt on the server; sessions are opaque tokens stored hashed. We never show your
              credentials back to anyone.
            </p>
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

      <section className="demo-section" aria-label="Demo accounts">
        <div className="demo-head">
          <h2>Demo accounts — one tap</h2>
          <p>
            Simulated Delhi personas for trying each role. Tapping one still creates a real session on the server — they are clearly
            labelled demo accounts, not real people.
          </p>
        </div>
        {personasLoading ? (
          <div className="demo-skel" role="status" aria-label="Loading demo personas">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="demo-skel-row">
                <Skeleton width={38} height={38} radius={999} />
                <div className="grow">
                  <Skeleton width="42%" height={14} />
                  <div className="mt-6">
                    <Skeleton width="64%" height={12} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="handoff-in">
            {ROLE_ORDER.map((r) => {
              const people = personas.filter((p) => p.role === r);
              if (people.length === 0) return null;
              return (
                <div className="persona-group" key={r}>
                  <h2>{ROLE_TITLES[r]}</h2>
                  <div>
                    {people.map((p) => (
                      <button
                        key={p.userId}
                        type="button"
                        className="persona-btn"
                        disabled={demoBusy !== null}
                        onClick={() => void demoLogin(p.userId)}
                      >
                        <Avatar name={p.name} size="lg" />
                        <span className="pt">
                          <strong>
                            {p.name} <span className="demo-tag">Demo</span>
                          </strong>
                          <span>{personaLine(p)}</span>
                        </span>
                        {demoBusy === p.userId ? <span className="pb-spin dark" aria-hidden="true" /> : <Icon name="chevron" size={18} />}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <p className="login-foot">
        Real accounts persist{' '}
        {mode === 'dynamo' ? 'in Amazon DynamoDB on AWS' : 'in the local DTO-compatible store (the same rules run on DynamoDB)'}. Tip:
        open two browser windows as two volunteers to watch the claim race live.
      </p>
    </div>
  );
}
