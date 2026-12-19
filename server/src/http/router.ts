import type { BlanketService } from '../service.js';
import { AppError } from '../domain/util.js';
import { tokenFromAuthorization } from '../domain/auth.js';
import { fetchRoadRoute } from '../routing.js';
import type { UserRow } from '../types.js';

/**
 * Transport-neutral API router. Both the local Node server (server.ts) and the AWS Lambda
 * handler (lambda.ts) call this with a plain request object and get back { status, body }.
 * Request bodies arrive already parsed; thrown AppErrors become JSON error responses in the adapter.
 *
 * Auth is real session auth: sign up or sign in to get an opaque bearer token; the server
 * stores only sha256(token) in the Sessions table. The raw token never goes in a URL except
 * for the browser EventSource stream, which cannot send headers.
 */
export interface ApiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | string[] | undefined>;
  body?: any;
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

function header(headers: ApiRequest['headers'], name: string): string | undefined {
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === want) return Array.isArray(v) ? v[0] : v;
  }
  return undefined;
}

export function bearerToken(req: Pick<ApiRequest, 'headers'>): string | undefined {
  return tokenFromAuthorization(header(req.headers, 'authorization'));
}

async function requireUser(service: BlanketService, req: ApiRequest): Promise<UserRow> {
  const token = bearerToken(req);
  const user = token ? await service.actorForToken(token) : undefined;
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue');
  return user;
}

function requireOrganiser(actor: UserRow): void {
  if (actor.role !== 'organiser') {
    throw new AppError(403, 'FORBIDDEN', 'Only organisers can use this control');
  }
}

function objectBody(req: ApiRequest): Record<string, any> {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
}

export async function handleApi(service: BlanketService, req: ApiRequest): Promise<ApiResponse> {
  const { method, path } = req;
  const ok = (status: number, payload: object = {}): ApiResponse => ({ status, body: { ok: true, ...payload } });

  // ---- public routes (no account needed) ---------------------------------------------
  if (method === 'GET' && path === '/api/health') {
    return ok(200, { mode: service.localMode ? 'local' : 'dynamo', time: Date.now() });
  }
  if (method === 'GET' && path === '/api/personas') {
    return ok(200, { personas: await service.personas() });
  }

  if (method === 'POST' && path === '/api/auth/signup') {
    return ok(201, await service.signup(objectBody(req) as any));
  }
  if (method === 'POST' && path === '/api/auth/signin') {
    return ok(200, await service.signin(objectBody(req) as any));
  }
  if (method === 'POST' && path === '/api/auth/demo') {
    const body = objectBody(req);
    return ok(200, await service.demoLogin(body.userId));
  }
  if (method === 'POST' && path === '/api/auth/logout') {
    await service.logout(bearerToken(req));
    return ok(200, {});
  }
  if (method === 'GET' && path === '/api/auth/me') {
    const user = await service.meForToken(bearerToken(req));
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue');
    return ok(200, { user });
  }

  // Public donor view: a no-signup map of collection points and what shelters need tonight.
  // Only public point details and aggregate needs leave the server — no keeper/shelter PII.
  if (method === 'GET' && path === '/api/donor/points') {
    return ok(200, await service.donorBoard());
  }
  if (method === 'GET' && path === '/api/donor/route') {
    const fromLat = Number(req.query.get('fromLat'));
    const fromLng = Number(req.query.get('fromLng'));
    const pointId = String(req.query.get('toPointId') ?? '');
    const valid = Number.isFinite(fromLat) && Number.isFinite(fromLng) && Math.abs(fromLat) <= 90 && Math.abs(fromLng) <= 180;
    if (!valid || !pointId) throw new AppError(400, 'BAD_LOCATION', 'Valid from coordinates and a collection point are required');
    return ok(200, await service.donorRoute({ lat: fromLat, lng: fromLng }, pointId));
  }

  // ---- everything below acts as a signed-in person -----------------------------------
  const actor = await requireUser(service, req);

  if (method === 'GET' && path === '/api/bootstrap') {
    return ok(200, { ...(await service.bootstrap(actor)) });
  }

  // Role onboarding / editing: keeper sets up their collection point; shelter sets up its
  // shelter profile and map pin. Real coordinates only — the user places their own pin.
  if (method === 'POST' && path === '/api/setup') {
    return ok(200, await service.setup(actor, objectBody(req)));
  }

  // Road geometry for the map. Cached per warm instance; falls back to a straight line
  // tagged `straight-line` when OSRM is unreachable, so the map always has something to draw.
  if (method === 'GET' && path === '/api/route') {
    const nums = ['fromLat', 'fromLng', 'toLat', 'toLng'].map((k) => Number(req.query.get(k)));
    const [fromLat, fromLng, toLat, toLng] = nums as [number, number, number, number];
    const valid =
      nums.every(Number.isFinite) &&
      Math.abs(fromLat) <= 90 &&
      Math.abs(toLat) <= 90 &&
      Math.abs(fromLng) <= 180 &&
      Math.abs(toLng) <= 180;
    if (!valid) throw new AppError(400, 'BAD_LOCATION', 'Valid from/to coordinates are required');
    const route = await fetchRoadRoute({ lat: fromLat, lng: fromLng }, { lat: toLat, lng: toLng });
    return ok(200, { route });
  }

  if (method === 'GET' && path === '/api/dashboard') {
    return ok(200, { dashboard: await service.dashboard() });
  }

  if (method === 'POST' && path === '/api/claims') {
    const body = objectBody(req);
    const outcome = await service.claim(actor, {
      pointId: String(body.pointId ?? ''),
      sku: String(body.sku ?? ''),
      shelterId: String(body.shelterId ?? ''),
      requestId: String(body.requestId ?? ''),
      qty: Number(body.qty),
      clientToken: String(body.clientToken ?? ''),
    });
    if (outcome.ok) return ok(201, { claim: outcome.claim, idempotent: outcome.idempotent });
    return { status: 409, body: { ok: false, ...outcome.conflict } };
  }

  let m = path.match(/^\/api\/claims\/([^/]+)\/(collect|deliver|confirm|return)$/);
  if (method === 'POST' && m) {
    const claimId = decodeURIComponent(m[1]);
    const action = m[2];
    if (action === 'collect') return ok(200, { claim: await service.collect(actor, claimId) });
    if (action === 'deliver') return ok(200, { claim: await service.deliver(actor, claimId) });
    if (action === 'confirm') return ok(200, { claim: await service.confirm(actor, claimId) });
    return ok(200, { claim: await service.returnToPoint(actor, claimId) });
  }

  m = path.match(/^\/api\/claims\/([^/]+)\/reroute$/);
  if (method === 'POST' && m) {
    const claimId = decodeURIComponent(m[1]);
    const body = objectBody(req);
    const claim = await service.reroute(actor, claimId, String(body.shelterId ?? ''), String(body.requestId ?? ''));
    return ok(200, { claim });
  }

  // Opt-in live location for a pickup the volunteer is carrying. POST lat/lng while
  // sharing is on; POST { sharing: false } to stop (and clear it for the shelter).
  m = path.match(/^\/api\/claims\/([^/]+)\/location$/);
  if (method === 'POST' && m) {
    const claimId = decodeURIComponent(m[1]);
    const body = objectBody(req);
    const sharing = body.sharing !== false;
    const claim = await service.updateLocation(actor, claimId, {
      sharing,
      ...(sharing ? { lat: Number(body.lat), lng: Number(body.lng), accuracyM: Number(body.accuracyM ?? 0) } : {}),
    });
    return ok(200, { claim });
  }

  if (method === 'POST' && path === '/api/stock') {
    const body = objectBody(req);
    const row = await service.addStock(actor, {
      pointId: String(body.pointId ?? ''),
      category: body.category,
      size: body.size,
      qty: Number(body.qty),
    });
    return ok(201, { stock: row });
  }

  if (method === 'POST' && path === '/api/requests') {
    const body = objectBody(req);
    const request = await service.createRequest(actor, {
      category: body.category,
      size: body.size,
      qtyNeeded: Number(body.qtyNeeded),
      urgency: body.urgency,
      neededBy: Number(body.neededBy),
      note: body.note ? String(body.note) : undefined,
    });
    return ok(201, { request });
  }

  m = path.match(/^\/api\/requests\/([^/]+)\/cancel$/);
  if (method === 'POST' && m) {
    const requestId = decodeURIComponent(m[1]);
    const body = objectBody(req);
    const result = await service.cancelRequest(actor, String(body.shelterId ?? ''), requestId);
    return ok(200, { ...result });
  }

  m = path.match(/^\/api\/requests\/([^/]+)$/);
  if (method === 'PATCH' && m) {
    const requestId = decodeURIComponent(m[1]);
    const body = objectBody(req);
    const result = await service.editRequest(actor, String(body.shelterId ?? ''), requestId, {
      ...(body.qtyNeeded !== undefined ? { qtyNeeded: Number(body.qtyNeeded) } : {}),
      ...(body.urgency !== undefined ? { urgency: body.urgency } : {}),
      ...(body.neededBy !== undefined ? { neededBy: Number(body.neededBy) } : {}),
      ...(body.note !== undefined ? { note: String(body.note) } : {}),
    });
    return ok(200, { ...result });
  }

  if (method === 'POST' && path === '/api/admin/sweep') {
    requireOrganiser(actor);
    return ok(200, { ...(await service.sweep()) });
  }

  if (method === 'POST' && path === '/api/admin/reset') {
    requireOrganiser(actor);
    await service.resetLocal();
    return ok(200, {});
  }

  throw new AppError(404, 'NOT_FOUND', `No route for ${method} ${path}`);
}

/** Human-readable message for any thrown error, safe to show in the UI. */
export function errorPayload(err: unknown): { status: number; body: unknown } {
  if (err instanceof AppError) {
    return { status: err.status, body: { ok: false, error: { code: err.code, message: err.message, details: err.details } } };
  }
  console.error('[api] unhandled error', err);
  return { status: 500, body: { ok: false, error: { code: 'INTERNAL', message: 'Something went wrong on our side.' } } };
}
