import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { TxCanceledError, type TxOp } from '../store.js';
import type { PointRow, Role, SessionRow, UserRow } from '../types.js';
import type { DomainCtx } from './context.js';
import { AppError, eventItem, randomHex, sha256 } from './util.js';

const scrypt = promisify(scryptCb) as (password: string, salt: string, keylen: number) => Promise<Buffer>;

export const ROLES: Role[] = ['volunteer', 'shelter', 'keeper', 'organiser'];
export const SESSION_TTL_MS = 30 * 24 * 3_600_000;
const SCRYPT_KEY_LEN = 64;

/**
 * A user record safe to leave the server. Credentials are never present at runtime; the type
 * keeps the named fields (UserRow has an index signature, so Omit would collapse them).
 */
export type PublicUser = UserRow;

/** Strip credentials before a user record ever leaves the server. */
export function sanitizeUser(user: UserRow): PublicUser {
  const { passwordHash, passwordSalt, ...safe } = user;
  return safe as PublicUser;
}

export function normalizeEmail(email: unknown): string {
  return String(email ?? '').trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/**
 * Deterministic user id from the email address. The Users table's primary key is the
 * uniqueness constraint for email, so two people cannot register the same address even
 * under a simultaneous double-submit.
 */
export function userIdForEmail(email: string): string {
  return `usr_${sha256(normalizeEmail(email)).slice(0, 16)}`;
}

export function tokenFromAuthorization(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1]!.trim() : undefined;
}

async function derivePassword(password: string, saltHex: string): Promise<Buffer> {
  return (await scrypt(password, saltHex, SCRYPT_KEY_LEN)) as Buffer;
}

async function verifyPassword(password: string, user: UserRow): Promise<boolean> {
  if (!user.passwordHash || !user.passwordSalt) return false;
  const actual = await derivePassword(password, user.passwordSalt);
  const expected = Buffer.from(user.passwordHash, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function newSession(userId: string, now: number): { token: string; row: SessionRow } {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    row: {
      sessionId: sha256(token),
      userId,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    },
  };
}

export interface SignupInput {
  email: unknown;
  password: unknown;
  name: unknown;
  phone?: unknown;
  role: unknown;
  languagePref?: unknown;
}

/** Create a real account (email + password) and sign the person in. */
export async function signupUser(ctx: DomainCtx, input: SignupInput): Promise<{ token: string; user: UserRow }> {
  const email = normalizeEmail(input.email);
  if (!isValidEmail(email)) throw new AppError(400, 'BAD_EMAIL', 'Enter a valid email address, like you@example.com');
  const password = String(input.password ?? '');
  if (password.length < 8) throw new AppError(400, 'WEAK_PASSWORD', 'Use at least 8 characters for your password');
  if (password.length > 128) throw new AppError(400, 'WEAK_PASSWORD', 'Passwords can be at most 128 characters');
  const name = String(input.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
  if (name.length < 2) throw new AppError(400, 'BAD_NAME', 'Tell us your name so people know who is helping');
  const role = String(input.role ?? '') as Role;
  if (!ROLES.includes(role)) throw new AppError(400, 'BAD_ROLE', 'Choose how you want to help');
  const phoneRaw = String(input.phone ?? '').trim().slice(0, 24);
  const languagePref = String(input.languagePref ?? 'en') === 'hi' ? 'hi' : 'en';

  const userId = userIdForEmail(email);
  const salt = randomBytes(16).toString('hex');
  const hash = await derivePassword(password, salt);
  const now = ctx.now();
  const user: UserRow = {
    userId,
    role,
    name,
    email,
    ...(phoneRaw ? { phone: phoneRaw } : {}),
    languagePref,
    passwordHash: hash.toString('hex'),
    passwordSalt: salt,
    createdAt: now,
  };
  const { token, row: session } = newSession(userId, now);

  const ops: TxOp[] = [
    { kind: 'put', table: 'Users', item: user, conds: [{ attr: 'userId', op: 'notExists' }] },
    { kind: 'put', table: 'Sessions', item: session, conds: [{ attr: 'sessionId', op: 'notExists' }] },
    { kind: 'put', table: 'Events', item: eventItem(now, 'USERS', 'USER_JOINED', userId, { meta: role }) },
  ];
  try {
    await ctx.store.transact(ops);
  } catch (err) {
    if (err instanceof TxCanceledError) {
      throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Sign in instead.');
    }
    throw err;
  }
  return { token, user };
}

/** Email + password sign-in. Returns a fresh bearer token. */
export async function signinUser(ctx: DomainCtx, input: { email: unknown; password: unknown }): Promise<{ token: string; user: UserRow }> {
  const email = normalizeEmail(input.email);
  const password = String(input.password ?? '');
  if (!email || !password) throw new AppError(400, 'MISSING_FIELDS', 'Enter your email and password');
  const userId = userIdForEmail(email);
  const user = (await ctx.store.get('Users', { userId })) as UserRow | undefined;
  const entered = password.slice(0, 128);
  const ok = user ? await verifyPassword(entered, user) : false;
  // Burn a comparable hash for unknown emails or demo personas (which have no password)
  // so timing does not reveal which accounts exist.
  if (!user || !user.passwordHash) await derivePassword(entered, 'blanket-run-dummy-salt');
  if (!user || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  const now = ctx.now();
  const { token, row: session } = newSession(userId, now);
  await ctx.store.transact([{ kind: 'put', table: 'Sessions', item: session, conds: [{ attr: 'sessionId', op: 'notExists' }] }]);
  return { token, user };
}

/** One-tap sign-in for seeded demo personas only; real accounts always need their password. */
export async function demoLogin(ctx: DomainCtx, userId: unknown): Promise<{ token: string; user: UserRow }> {
  const id = String(userId ?? '');
  const user = id ? ((await ctx.store.get('Users', { userId: id })) as UserRow | undefined) : undefined;
  if (!user || user.demo !== true) {
    throw new AppError(401, 'DEMO_UNAVAILABLE', 'That demo account is not available. Pick one from the list.');
  }
  const now = ctx.now();
  const { token, row: session } = newSession(user.userId, now);
  await ctx.store.transact([{ kind: 'put', table: 'Sessions', item: session, conds: [{ attr: 'sessionId', op: 'notExists' }] }]);
  return { token, user };
}

/** Resolve a bearer token to its user; expired sessions are deleted on sight. */
export async function userForToken(ctx: DomainCtx, token: string | undefined): Promise<UserRow | undefined> {
  if (!token) return undefined;
  const sessionId = sha256(token);
  const session = (await ctx.store.get('Sessions', { sessionId })) as SessionRow | undefined;
  if (!session) return undefined;
  if (session.expiresAt <= ctx.now()) {
    await ctx.store.transact([{ kind: 'delete', table: 'Sessions', key: { sessionId } }]).catch(() => {});
    return undefined;
  }
  return (await ctx.store.get('Users', { userId: session.userId })) as UserRow | undefined;
}

export async function signoutSession(ctx: DomainCtx, token: string | undefined): Promise<void> {
  if (!token) return;
  await ctx.store.transact([{ kind: 'delete', table: 'Sessions', key: { sessionId: sha256(token) } }]);
}

export interface SetupInput {
  pointName?: unknown;
  shelterName?: unknown;
  area?: unknown;
  address?: unknown;
  openHours?: unknown;
  phone?: unknown;
  lat?: unknown;
  lng?: unknown;
}

/**
 * Role onboarding / editing:
 *  - keeper creates (or edits) their collection point and gets linked to it
 *  - shelter creates (or edits) their shelter profile and receives a shelterId + map coordinates
 * Real people sign up first, then place themselves on the map here; nothing is geo-guessed.
 */
export async function setupProfile(
  ctx: DomainCtx,
  actor: UserRow,
  input: SetupInput,
): Promise<{ user: UserRow; point?: PointRow }> {
  if (actor.role !== 'keeper' && actor.role !== 'shelter') {
    throw new AppError(403, 'FORBIDDEN', 'Only shelter coordinators and collection-point keepers have a place to set up');
  }
  const now = ctx.now();
  const area = String(input.area ?? '').trim().slice(0, 80);
  if (area.length < 2) throw new AppError(400, 'BAD_AREA', 'Add the area or neighbourhood');
  const address = String(input.address ?? '').trim().slice(0, 160);
  const phone = String(input.phone ?? '').trim().slice(0, 24);
  const lat = Number(input.lat);
  const lng = Number(input.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new AppError(400, 'BAD_LOCATION', 'Place your pin on the map so volunteers and donors can find you');
  }

  if (actor.role === 'keeper') {
    const pointName = String(input.pointName ?? '').trim().slice(0, 80);
    if (pointName.length < 2) throw new AppError(400, 'BAD_POINT_NAME', 'Give the collection point a name');
    const openHours = String(input.openHours ?? '').trim().slice(0, 60);
    if (openHours.length < 2) throw new AppError(400, 'BAD_HOURS', 'Tell donors when the point is open, e.g. 8 AM – 10 PM');
    const existing = actor.pointId
      ? ((await ctx.store.get('Points', { pointId: actor.pointId })) as PointRow | undefined)
      : undefined;

    if (existing) {
      const ops: TxOp[] = [
        {
          kind: 'update',
          table: 'Points',
          key: { pointId: existing.pointId },
          conds: [{ attr: 'keeperId', op: '=', value: actor.userId }],
          set: { name: pointName, area, address, lat, lng, openHours },
        },
        {
          kind: 'update',
          table: 'Users',
          key: { userId: actor.userId },
          conds: [{ attr: 'userId', op: 'exists' }],
          set: { area, ...(address ? { address } : {}), ...(phone ? { phone } : {}) },
        },
        {
          kind: 'put',
          table: 'Events',
          item: eventItem(now, `POINT#${existing.pointId}`, 'POINT_UPDATED', actor.userId, {
            pointId: existing.pointId,
            meta: JSON.stringify({ name: pointName, area }),
          }),
        },
      ];
      await ctx.store.transact(ops);
      const user = (await ctx.store.get('Users', { userId: actor.userId })) as UserRow;
      const point = (await ctx.store.get('Points', { pointId: existing.pointId })) as PointRow;
      return { user, point };
    }

    const pointId = `pt_${randomHex(5)}`;
    const point: PointRow = {
      pointId,
      name: pointName,
      area,
      address,
      lat,
      lng,
      keeperId: actor.userId,
      openHours,
      createdAt: now,
    };
    await ctx.store.transact([
      { kind: 'put', table: 'Points', item: point, conds: [{ attr: 'pointId', op: 'notExists' }] },
      {
        kind: 'update',
        table: 'Users',
        key: { userId: actor.userId },
        conds: [{ attr: 'userId', op: 'exists' }, { attr: 'role', op: '=', value: 'keeper' }],
        set: { pointId, area, ...(address ? { address } : {}), ...(phone ? { phone } : {}) },
      },
      {
        kind: 'put',
        table: 'Events',
        item: eventItem(now, `POINT#${pointId}`, 'POINT_OPENED', actor.userId, {
          pointId,
          meta: JSON.stringify({ name: pointName, area }),
        }),
      },
    ]);
    const user = (await ctx.store.get('Users', { userId: actor.userId })) as UserRow;
    return { user, point };
  }

  // Shelter coordinator
  const shelterName = String(input.shelterName ?? '').trim().slice(0, 80);
  if (shelterName.length < 2) throw new AppError(400, 'BAD_SHELTER_NAME', 'Give the shelter its name');
  const first = !actor.shelterId;
  const shelterId = actor.shelterId ?? `sh_${actor.userId.replace(/^usr_/, '').slice(0, 12)}`;
  const patch: Record<string, any> = {
    shelterId,
    shelterName,
    lat,
    lng,
    area,
    ...(address ? { address } : {}),
    ...(phone ? { phone } : {}),
  };
  await ctx.store.transact([
    {
      kind: 'update',
      table: 'Users',
      key: { userId: actor.userId },
      conds: [{ attr: 'userId', op: 'exists' }, { attr: 'role', op: '=', value: 'shelter' }],
      set: patch,
    },
    {
      kind: 'put',
      table: 'Events',
      item: eventItem(now, `SHELTER#${shelterId}`, first ? 'SHELTER_JOINED' : 'SHELTER_UPDATED', actor.userId, {
        meta: JSON.stringify({ shelterName, area }),
      }),
    },
  ]);
  const user = (await ctx.store.get('Users', { userId: actor.userId })) as UserRow;
  return { user };
}
