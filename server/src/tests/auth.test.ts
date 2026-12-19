import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalStore } from '../store.js';
import { BlanketService } from '../service.js';
import { seedDemo } from '../seed.js';
import { StaticForecast } from '../domain/weather.js';
import { SESSION_TTL_MS, userIdForEmail } from '../domain/auth.js';
import { AppError } from '../domain/util.js';
import { sha256 } from '../domain/util.js';
import type { EventRow, PointRow, SessionRow, UserRow } from '../types.js';

const T0 = Date.UTC(2026, 11, 17, 15, 30, 0);
const DAY = 24 * 3_600_000;

async function setup() {
  let clock = T0;
  const store = new LocalStore();
  await seedDemo(store, T0);
  const service = new BlanketService({
    store,
    now: () => clock,
    leaseMs: 45 * 60_000,
    forecast: new StaticForecast(5),
  });
  return {
    store,
    service,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

async function expectAppError(promise: Promise<unknown>, code: string, status?: number): Promise<AppError> {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof AppError, `expected AppError, got ${String(err)}`);
    assert.equal(err.code, code);
    if (status !== undefined) assert.equal(err.status, status);
    return err;
  }
  assert.fail(`expected AppError ${code}, but call resolved`);
}

test('signup stores a salted scrypt hash, a hashed session and never returns credentials', async () => {
  const { store, service } = await setup();
  const email = '  Asha.Verma@Example.COM ';
  const password = 'winter-night-2026';
  const res = await service.signup({ email, password, name: '  Asha   Verma ', role: 'volunteer', phone: '+91 98111 22233' });

  assert.ok(res.token.length >= 40, 'opaque session token');
  assert.equal(res.user.email, 'asha.verma@example.com');
  assert.equal(res.user.name, 'Asha Verma');
  assert.equal(res.user.role, 'volunteer');
  assert.equal(res.user.demo, undefined, 'real accounts are never demo accounts');
  assert.equal(res.user.userId, userIdForEmail(email));
  assert.equal('passwordHash' in res.user, false);
  assert.equal('passwordSalt' in res.user, false);
  assert.equal(JSON.stringify(res).includes(password), false, 'plaintext password must not leave or be stored');

  const stored = (await store.get('Users', { userId: res.user.userId })) as UserRow;
  assert.ok(stored.passwordHash && stored.passwordSalt, 'hash + per-user salt stored');
  assert.notEqual(stored.passwordHash, password);
  assert.notEqual(stored.passwordSalt, password);
  assert.equal(stored.passwordHash!.length, 128, '64-byte scrypt key as hex');

  const session = (await store.get('Sessions', { sessionId: sha256(res.token) })) as SessionRow;
  assert.ok(session, 'session row keyed by sha256(token)');
  assert.equal(session.userId, res.user.userId);
  assert.equal(session.expiresAt, T0 + SESSION_TTL_MS);
  assert.equal(JSON.stringify(session).includes(res.token), false, 'raw token is never stored');
  assert.equal(await store.get('Sessions', { sessionId: res.token }), undefined);

  const me = await service.meForToken(res.token);
  assert.equal(me?.userId, res.user.userId);
  assert.equal((await service.actorForToken('not-a-real-token')), undefined);
  assert.equal(await service.meForToken(undefined), undefined);

  const boot = await service.bootstrap((await service.actorForToken(res.token))!);
  assert.equal(boot.me.userId, res.user.userId);
  assert.equal('passwordHash' in boot.me, false);
  assert.equal('passwordSalt' in boot.me, false);
});

test('signup validates input and rejects duplicate emails case-insensitively', async () => {
  const { service, store } = await setup();
  await expectAppError(service.signup({ email: 'nope', password: 'longenough', name: 'Asha', role: 'volunteer' }), 'BAD_EMAIL', 400);
  await expectAppError(service.signup({ email: 'a@b.co', password: 'short', name: 'Asha', role: 'volunteer' }), 'WEAK_PASSWORD', 400);
  await expectAppError(service.signup({ email: 'a@b.co', password: 'longenough', name: 'A', role: 'volunteer' }), 'BAD_NAME', 400);
  await expectAppError(service.signup({ email: 'a@b.co', password: 'longenough', name: 'Asha', role: 'mayor' }), 'BAD_ROLE', 400);

  const first = await service.signup({ email: 'asha@example.com', password: 'longenough', name: 'Asha', role: 'volunteer' });
  await expectAppError(
    service.signup({ email: 'ASHA@example.com', password: 'anotherpass', name: 'Asha Two', role: 'shelter' }),
    'EMAIL_TAKEN',
    409,
  );
  const stored = (await service.getUser(first.user.userId))!;
  assert.equal(stored.name, 'Asha');
  const sessions = (await store.all('Sessions')) as SessionRow[];
  assert.equal(sessions.length, 1, 'the rejected duplicate did not create a session');
});

test('signin needs the right password; logout revokes only that session; expired sessions are rejected', async () => {
  const { store, service, advance } = await setup();
  const signup = await service.signup({ email: 'asha@example.com', password: 'longenough', name: 'Asha', role: 'volunteer' });

  await expectAppError(service.signin({ email: 'asha@example.com', password: 'wrongpass' }), 'INVALID_CREDENTIALS', 401);
  await expectAppError(service.signin({ email: 'nobody@example.com', password: 'wrongpass' }), 'INVALID_CREDENTIALS', 401);
  await expectAppError(service.signin({ email: '', password: '' }), 'MISSING_FIELDS', 400);

  const second = await service.signin({ email: 'ASHA@example.com', password: 'longenough' });
  assert.notEqual(second.token, signup.token);
  assert.equal(second.user.userId, signup.user.userId);
  assert.ok(await service.meForToken(signup.token));
  assert.ok(await service.meForToken(second.token));

  await service.logout(signup.token);
  assert.equal(await service.meForToken(signup.token), undefined);
  assert.ok(await service.meForToken(second.token), 'other sessions stay signed in');

  advance(SESSION_TTL_MS + 1);
  assert.equal(await service.meForToken(second.token), undefined);
  assert.equal(await store.get('Sessions', { sessionId: sha256(second.token) }), undefined, 'expired session deleted on sight');
});

test('demo login only works for seeded demo personas, never for real accounts', async () => {
  const { service } = await setup();
  const demo = await service.demoLogin('vol_aarav');
  assert.equal(demo.user.userId, 'vol_aarav');
  assert.equal(demo.user.demo, true);
  assert.ok(await service.meForToken(demo.token));

  const personas = await service.personas();
  assert.ok(personas.length >= 10);
  assert.ok(personas.every((p) => p.demo === true && !('passwordHash' in p) && !('passwordSalt' in p)));
  assert.equal(personas.some((p) => p.role === 'organiser'), true);

  const real = await service.signup({ email: 'real@example.com', password: 'longenough', name: 'Real Person', role: 'volunteer' });
  await expectAppError(service.demoLogin(real.user.userId), 'DEMO_UNAVAILABLE', 401);
  await expectAppError(service.demoLogin('nobody'), 'DEMO_UNAVAILABLE', 401);
  assert.equal(JSON.stringify(await service.personas()).includes('real@example.com'), false, 'real people are not listed publicly');
});

test('keeper onboarding creates and then edits their own collection point', async () => {
  const { store, service } = await setup();
  const signup = await service.signup({ email: 'kiran@example.com', password: 'longenough', name: 'Kiran Shah', role: 'keeper' });
  let actor = (await service.actorForToken(signup.token))!;
  await expectAppError(service.setup(actor, { pointName: 'Saket Drop', area: '', lat: 28.52, lng: 77.2, openHours: '7 AM – 9 PM' }), 'BAD_AREA');
  await expectAppError(service.setup(actor, { pointName: 'Saket Drop', area: 'Saket', lat: 999, lng: 77.2, openHours: '7 AM – 9 PM' }), 'BAD_LOCATION');
  await expectAppError(service.setup(actor, { pointName: '', area: 'Saket', lat: 28.52, lng: 77.2, openHours: '7 AM – 9 PM' }), 'BAD_POINT_NAME');
  await expectAppError(service.setup(actor, { pointName: 'Saket Drop', area: 'Saket', lat: 28.52, lng: 77.2, openHours: '' }), 'BAD_HOURS');

  const created = await service.setup(actor, {
    pointName: 'Saket Drop Box',
    area: 'Saket',
    address: 'Near Saket Metro Gate 2',
    lat: 28.5244,
    lng: 77.2066,
    openHours: '7 AM – 9 PM',
    phone: '+91 98000 12345',
  });
  assert.ok(created.point?.pointId.startsWith('pt_'));
  assert.equal(created.point?.keeperId, actor.userId);
  assert.equal(created.user.pointId, created.point?.pointId);
  assert.equal(created.user.area, 'Saket');
  assert.equal(created.user.phone, '+91 98000 12345');
  assert.equal('passwordHash' in created.user, false);

  const points = (await store.all('Points')) as PointRow[];
  assert.equal(points.filter((p) => p.keeperId === actor.userId).length, 1);
  const events = (await store.all('Events')) as EventRow[];
  assert.ok(events.some((e) => e.change === 'POINT_OPENED' && e.pointId === created.point?.pointId));

  actor = (await service.actorForToken(signup.token))!;
  const edited = await service.setup(actor, {
    pointName: 'Saket Night Drop',
    area: 'Saket',
    address: 'Near Saket Metro Gate 3',
    lat: 28.525,
    lng: 77.207,
    openHours: 'Open 24 hours',
  });
  assert.equal(edited.point?.pointId, created.point?.pointId, 'editing keeps the same point');
  assert.equal(edited.point?.name, 'Saket Night Drop');
  const after = (await store.all('Points')) as PointRow[];
  assert.equal(after.filter((p) => p.keeperId === actor.userId).length, 1);
  assert.ok(((await store.all('Events')) as EventRow[]).some((e) => e.change === 'POINT_UPDATED'));

  // The new keeper can now log stock at their own point and it is visible on the board.
  actor = (await service.actorForToken(signup.token))!;
  const saved = await service.addStock(actor, { pointId: edited.point!.pointId, category: 'BLANKET', size: 'adult', qty: 4 });
  assert.equal(saved.available, 4);
  const boot = await service.bootstrap(actor);
  assert.equal(boot.points.find((p) => p.pointId === edited.point!.pointId)?.stock[0]?.available, 4);
});

test('shelter onboarding sets its profile and pin, and new requests use those real coordinates', async () => {
  const { store, service } = await setup();
  const signup = await service.signup({ email: 'fatima@example.com', password: 'longenough', name: 'Fatima Noor', role: 'shelter' });
  let actor = (await service.actorForToken(signup.token))!;
  await expectAppError(service.setup(actor, { shelterName: '', area: 'Okhla', lat: 28.55, lng: 77.28 }), 'BAD_SHELTER_NAME');
  await expectAppError(service.setup(actor, { shelterName: 'Okhla Shelter', area: 'Okhla', lat: NaN, lng: 77.28 }), 'BAD_LOCATION');

  const created = await service.setup(actor, {
    shelterName: 'Okhla Winter Shelter',
    area: 'Okhla',
    address: 'Community Centre, Okhla Phase 2',
    lat: 28.5535,
    lng: 77.2861,
    phone: '+91 98000 54321',
  });
  assert.ok(created.user.shelterId?.startsWith('sh_'));
  assert.equal(created.user.shelterName, 'Okhla Winter Shelter');
  assert.equal(created.user.lat, 28.5535);
  assert.equal(created.user.lng, 77.2861);
  assert.equal(created.user.area, 'Okhla');
  assert.equal('passwordHash' in created.user, false);
  const shelterId = created.user.shelterId!;
  assert.ok(((await store.all('Events')) as EventRow[]).some((e) => e.change === 'SHELTER_JOINED'));

  actor = (await service.actorForToken(signup.token))!;
  const edited = await service.setup(actor, {
    shelterName: 'Okhla Night Shelter',
    area: 'Okhla',
    lat: 28.554,
    lng: 77.2865,
    phone: '+91 98000 54321',
  });
  assert.equal(edited.user.shelterId, shelterId, 'editing keeps the same shelter id');
  assert.ok(((await store.all('Events')) as EventRow[]).some((e) => e.change === 'SHELTER_UPDATED'));

  actor = (await service.actorForToken(signup.token))!;
  const req = await service.createRequest(actor, {
    category: 'BLANKET',
    size: 'adult',
    qtyNeeded: 5,
    urgency: 'urgent',
    neededBy: T0 + 3 * 3_600_000,
    note: 'New shelter request',
  });
  assert.equal(req.shelterId, shelterId);
  assert.equal(req.shelterName, 'Okhla Night Shelter');
  assert.equal(req.lat, 28.554);
  assert.equal(req.lng, 77.2865);
});

test('only keepers and shelters can set up a place; volunteers and organisers can sign up and use their role', async () => {
  const { service } = await setup();
  for (const role of ['volunteer', 'organiser'] as const) {
    const signup = await service.signup({ email: `${role}@example.com`, password: 'longenough', name: `${role} person`, role });
    const actor = (await service.actorForToken(signup.token))!;
    await expectAppError(service.setup(actor, { area: 'Delhi', lat: 28.6, lng: 77.2, pointName: 'X', shelterName: 'Y' }), 'FORBIDDEN', 403);
    const boot = await service.bootstrap(actor);
    assert.equal(boot.me.role, role);
  }
  const org = await service.signup({ email: 'org@example.com', password: 'longenough', name: 'Org Person', role: 'organiser' });
  const boot = await service.bootstrap((await service.actorForToken(org.token))!);
  assert.ok(boot.people && boot.people.some((p) => p.email === 'org@example.com'));
  assert.ok(boot.people!.every((p) => !('passwordHash' in p) && !('passwordSalt' in p)));
});

test('public donor board shows collection points and aggregated needs without private details, and routes only to known points', async () => {
  const { service } = await setup();
  const board = await service.donorBoard();
  assert.equal(board.points.length, 3);
  for (const p of board.points) {
    assert.ok(p.name && p.area && p.address && Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.openHours);
    assert.equal('keeperId' in p, false, 'keeper identity is private');
    assert.ok(p.stock.every((s) => s.available > 0));
  }
  const blankets = board.needs.find((n) => n.sku === 'BLANKET#adult');
  assert.equal(blankets?.remaining, 16, 'Paharganj 10 + Kashmere Gate 6');
  assert.equal(blankets?.requests, 2);
  assert.ok(board.needs.some((n) => n.sku === 'JACKET#child' && n.remaining === 8));
  const json = JSON.stringify(board);
  assert.equal(json.includes('keep_'), false, 'no keeper ids');
  assert.equal(json.includes('sh_paharganj'), false, 'no shelter ids');
  assert.equal(json.includes('password'), false);
  assert.equal(json.includes('@demo'), false);

  const prev = process.env.ROUTING;
  process.env.ROUTING = 'off';
  try {
    const res = await service.donorRoute({ lat: 28.6139, lng: 77.209 }, 'pt_nss');
    assert.equal(res.point.pointId, 'pt_nss');
    assert.equal('keeperId' in res.point, false);
    assert.equal(res.route.source, 'straight-line');
    assert.ok(res.route.distanceM > 1000 && res.route.path.length === 2);
    await expectAppError(service.donorRoute({ lat: 28.6139, lng: 77.209 }, 'pt_missing'), 'NOT_FOUND', 404);
  } finally {
    if (prev === undefined) delete process.env.ROUTING;
    else process.env.ROUTING = prev;
  }
});
