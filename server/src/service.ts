import { TxCanceledError, type Store } from './store.js';
import { LocalStore } from './store.js';
import {
  labelOf,
  parseSku,
  skuOf,
  type Category,
  type ClaimRow,
  type EventRow,
  type PointRow,
  type RequestRow,
  type SessionRow,
  type Size,
  type StockRow,
  type Urgency,
  type UserRow,
} from './types.js';
import { seedDemo } from './seed.js';
import type { DomainCtx } from './domain/context.js';
import {
  claimStock,
  collectClaim,
  confirmClaim,
  deliverClaim,
  releaseExpiredClaims,
  rerouteSurplus,
  returnSurplus,
  updateVolunteerLocation,
} from './domain/claims.js';
import { cancelRequest, createRequest, editRequest, type RequestChanges } from './domain/requests.js';
import { addStock } from './domain/stock.js';
import { computeDashboard, type Dashboard } from './domain/dashboard.js';
import { PICKUP_RADIUS_KM, haversineKm, round1 } from './domain/geo.js';
import { StaticForecast, type ForecastProvider } from './domain/weather.js';
import { urgencyScore, type ScoreParts } from './domain/urgency.js';
import { AppError, ClaimConflictError } from './domain/util.js';
import {
  demoLogin as demoLoginUser,
  sanitizeUser,
  setupProfile,
  signinUser,
  signoutSession,
  signupUser,
  userForToken,
  type PublicUser,
  type SetupInput,
  type SignupInput,
} from './domain/auth.js';
import { fetchRoadRoute } from './routing.js';

export interface ChangeEvent {
  type: 'change';
  kind: string;
  at: number;
}

export type EmitFn = (e: ChangeEvent) => void;

export interface RequestDTO extends RequestRow {
  sku: string;
  itemLabel: string;
  score: number;
  parts: ScoreParts;
  progress: { needed: number; delivered: number; committed: number; remaining: number; coveredPct: number };
}

export interface ClaimDTO extends ClaimRow {
  sku: string;
  itemLabel: string;
  pointName: string;
  shelterName: string;
  requestLabel: string | null;
  targetRequestLabel: string | null;
  isActive: boolean;
  isSurplus: boolean;
  expiresInMs: number;
}

export interface Alternative {
  request: RequestDTO;
  point: { pointId: string; name: string; area: string; lat: number; lng: number; distanceKm: number };
  available: number;
  qty: number;
  sku: string;
  itemLabel: string;
}

export interface ConflictInfo {
  code: 'CLAIM_CONFLICT';
  message: string;
  stockFailed: boolean;
  requestFailed: boolean;
  details: {
    requestedQty: number;
    stockAvailable: number;
    request: { status: string; remaining: number; qtyNeeded: number; committed: number; delivered: number };
    heldBy: { volunteerName: string; qty: number; status: string; expiresAt: number } | null;
  };
  alternatives: Alternative[];
}

export type ClaimOutcome = { ok: true; claim: ClaimDTO; idempotent: boolean } | { ok: false; conflict: ConflictInfo };

export interface BootstrapDTO {
  me: PublicUser;
  now: number;
  leaseMs: number;
  points: (PointRow & { stock: StockRow[] })[];
  requests: RequestDTO[];
  claims: ClaimDTO[];
  activity: EventRow[];
  dashboard: Dashboard;
  /** Organiser-only: every person on the board (demo personas + real accounts), without credentials. */
  people?: PublicUser[];
}

export interface DonorStockItem {
  sku: string;
  category: Category;
  size: Size;
  label: string;
  available: number;
}

export interface DonorPoint {
  pointId: string;
  name: string;
  area: string;
  address?: string;
  lat: number;
  lng: number;
  openHours: string;
  stock: DonorStockItem[];
}

export interface DonorNeed {
  sku: string;
  category: Category;
  size: Size;
  label: string;
  remaining: number;
  requests: number;
}

export interface DonorBoard {
  points: DonorPoint[];
  needs: DonorNeed[];
  generatedAt: number;
}

export interface ServiceOptions {
  store?: Store;
  now?: () => number;
  leaseMs?: number;
  forecast?: ForecastProvider;
  emit?: EmitFn;
  seed?: boolean;
}

export class BlanketService {
  ctx: DomainCtx;
  forecast: ForecastProvider;
  emit: EmitFn;
  readonly localMode: boolean;

  constructor(opts: ServiceOptions = {}) {
    const local = !opts.store;
    this.localMode = local;
    this.ctx = {
      store: opts.store ?? new LocalStore(),
      now: opts.now ?? (() => Date.now()),
      leaseMs: opts.leaseMs ?? Number(process.env.LEASE_MINUTES ?? 45) * 60_000,
    };
    this.forecast = opts.forecast ?? new StaticForecast(5);
    this.emit = opts.emit ?? (() => {});
  }

  async seedIfEmpty(): Promise<void> {
    const users = await this.ctx.store.all('Users');
    if (users.length === 0) await seedDemo(this.ctx.store, this.ctx.now());
  }

  async resetLocal(): Promise<void> {
    if (!this.localMode) throw new AppError(400, 'NOT_LOCAL', 'Reset is only available in local demo mode');
    const now = this.ctx.now();
    // Put the seeded demo board back to the start of the night, but keep real accounts
    // signed in: their user rows, sessions, keeper points and point stock carry over.
    const [oldUsers, oldSessions, oldPoints, oldStock] = await Promise.all([
      this.ctx.store.all('Users') as Promise<UserRow[]>,
      this.ctx.store.all('Sessions') as Promise<SessionRow[]>,
      this.ctx.store.all('Points') as Promise<PointRow[]>,
      this.ctx.store.all('Stock') as Promise<StockRow[]>,
    ]);
    const realUsers = oldUsers.filter((u) => u.demo !== true);
    const realKeeperIds = new Set(realUsers.filter((u) => u.role === 'keeper').map((u) => u.userId));
    const realKeeperPoints = oldPoints.filter((p) => realKeeperIds.has(p.keeperId));
    const keeperPointIds = new Set(realKeeperPoints.map((p) => p.pointId));
    const realKeeperStock = oldStock.filter((s) => keeperPointIds.has(s.pointId));
    const liveSessions = oldSessions.filter((s) => s.expiresAt > now);
    const fresh = new LocalStore();
    await seedDemo(fresh, now);
    const carry = [
      ...realUsers.map((u) => ({ kind: 'put' as const, table: 'Users' as const, item: u })),
      ...liveSessions.map((s) => ({ kind: 'put' as const, table: 'Sessions' as const, item: s })),
      ...realKeeperPoints.map((p) => ({ kind: 'put' as const, table: 'Points' as const, item: p })),
      ...realKeeperStock.map((s) => ({ kind: 'put' as const, table: 'Stock' as const, item: s })),
    ];
    if (carry.length) await fresh.transact(carry);
    this.ctx.store = fresh;
    this.emit({ type: 'change', kind: 'reset', at: now });
  }

  private changed(kind: string): void {
    this.emit({ type: 'change', kind, at: this.ctx.now() });
  }

  /** Public demo personas for the one-tap demo accounts. Never includes real accounts or credentials. */
  async personas(): Promise<PublicUser[]> {
    const users = (await this.ctx.store.all('Users')) as UserRow[];
    const order: Record<string, number> = { volunteer: 0, shelter: 1, keeper: 2, organiser: 3 };
    return users
      .filter((u) => u.demo === true)
      .sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9) || a.name.localeCompare(b.name))
      .map((u) => sanitizeUser(u));
  }

  /** Every person on the board, for the organiser view. Credentials are stripped. */
  async allPeople(): Promise<PublicUser[]> {
    const users = (await this.ctx.store.all('Users')) as UserRow[];
    const order: Record<string, number> = { volunteer: 0, shelter: 1, keeper: 2, organiser: 3 };
    return users
      .sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9) || a.name.localeCompare(b.name))
      .map((u) => sanitizeUser(u));
  }

  async getUser(userId: string): Promise<UserRow | undefined> {
    return (await this.ctx.store.get('Users', { userId })) as UserRow | undefined;
  }

  // ---------- real accounts + sessions ----------

  async signup(input: SignupInput): Promise<{ token: string; user: PublicUser }> {
    const { token, user } = await signupUser(this.ctx, input);
    this.changed('signup');
    return { token, user: sanitizeUser(user) };
  }

  async signin(input: { email: unknown; password: unknown }): Promise<{ token: string; user: PublicUser }> {
    const { token, user } = await signinUser(this.ctx, input);
    return { token, user: sanitizeUser(user) };
  }

  async demoLogin(userId: unknown): Promise<{ token: string; user: PublicUser }> {
    const { token, user } = await demoLoginUser(this.ctx, userId);
    return { token, user: sanitizeUser(user) };
  }

  async logout(token: string | undefined): Promise<void> {
    await signoutSession(this.ctx, token);
  }

  /** Resolve a bearer token to the acting user (raw row for domain checks; never sent to clients). */
  async actorForToken(token: string | undefined): Promise<UserRow | undefined> {
    return userForToken(this.ctx, token);
  }

  async meForToken(token: string | undefined): Promise<PublicUser | undefined> {
    const user = await userForToken(this.ctx, token);
    return user ? sanitizeUser(user) : undefined;
  }

  async setup(actor: UserRow, input: SetupInput): Promise<{ user: PublicUser; point?: PointRow }> {
    const res = await setupProfile(this.ctx, actor, input);
    this.changed('setup');
    return { user: sanitizeUser(res.user), ...(res.point ? { point: res.point } : {}) };
  }

  // ---------- public donor view (no account needed) ----------

  async donorBoard(): Promise<DonorBoard> {
    const now = this.ctx.now();
    const [points, stocks, requests] = await Promise.all([
      this.ctx.store.all('Points') as Promise<PointRow[]>,
      this.ctx.store.all('Stock') as Promise<StockRow[]>,
      this.ctx.store.all('Requests') as Promise<RequestRow[]>,
    ]);
    const publicPoints: DonorPoint[] = points
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({
        pointId: p.pointId,
        name: p.name,
        area: p.area,
        ...(p.address ? { address: p.address } : {}),
        lat: p.lat,
        lng: p.lng,
        openHours: p.openHours,
        stock: stocks
          .filter((s) => s.pointId === p.pointId && s.available > 0)
          .sort((a, b) => a.category.localeCompare(b.category) || a.size.localeCompare(b.size))
          .map((s) => ({
            sku: s.sku,
            category: s.category,
            size: s.size,
            label: labelOf(s.category, s.size),
            available: s.available,
          })),
      }));

    const needMap = new Map<string, DonorNeed>();
    for (const r of requests) {
      if (r.status !== 'OPEN' || r.remaining <= 0) continue;
      const sku = skuOf(r.category, r.size);
      const prev = needMap.get(sku);
      if (prev) {
        prev.remaining += r.remaining;
        prev.requests += 1;
      } else {
        needMap.set(sku, {
          sku,
          category: r.category,
          size: r.size,
          label: labelOf(r.category, r.size),
          remaining: r.remaining,
          requests: 1,
        });
      }
    }
    const needs = [...needMap.values()].sort((a, b) => b.remaining - a.remaining || a.label.localeCompare(b.label));
    return { points: publicPoints, needs, generatedAt: now };
  }

  /** Road route from the donor's position to a known collection point (never an open proxy). */
  async donorRoute(
    from: { lat: number; lng: number },
    pointId: string,
  ): Promise<{ route: Awaited<ReturnType<typeof fetchRoadRoute>>; point: Pick<DonorPoint, 'pointId' | 'name' | 'area' | 'address' | 'lat' | 'lng' | 'openHours'> }> {
    const point = (await this.ctx.store.get('Points', { pointId })) as PointRow | undefined;
    if (!point) throw new AppError(404, 'NOT_FOUND', 'That collection point could not be found');
    const route = await fetchRoadRoute(from, { lat: point.lat, lng: point.lng });
    return {
      route,
      point: {
        pointId: point.pointId,
        name: point.name,
        area: point.area,
        ...(point.address ? { address: point.address } : {}),
        lat: point.lat,
        lng: point.lng,
        openHours: point.openHours,
      },
    };
  }

  // ---------- read models ----------

  private async forecastFor(lat: number, lng: number, now: number) {
    return this.forecast.get(lat, lng, now);
  }

  private async scoreRequests(requests: RequestRow[], now: number): Promise<RequestDTO[]> {
    const cells = new Map<string, { lat: number; lng: number }>();
    for (const r of requests) cells.set(`${r.lat.toFixed(2)},${r.lng.toFixed(2)}`, { lat: r.lat, lng: r.lng });
    const forecasts = new Map<string, { lowC: number; source: 'open-meteo' | 'estimate' }>();
    await Promise.all(
      [...cells.entries()].map(async ([k, c]) => {
        forecasts.set(k, await this.forecastFor(c.lat, c.lng, now));
      }),
    );
    return requests.map((r) => {
      const f = forecasts.get(`${r.lat.toFixed(2)},${r.lng.toFixed(2)}`) ?? { lowC: 5, source: 'estimate' as const };
      const scored = urgencyScore(r, f.lowC, f.source, now);
      const coveredPct = r.qtyNeeded > 0 ? Math.min(100, Math.round(((r.delivered + r.committed) / r.qtyNeeded) * 100)) : 0;
      return {
        ...r,
        sku: skuOf(r.category, r.size),
        itemLabel: labelOf(r.category, r.size),
        score: scored.score,
        parts: scored.parts,
        progress: {
          needed: r.qtyNeeded,
          delivered: r.delivered,
          committed: r.committed,
          remaining: r.remaining,
          coveredPct,
        },
      };
    });
  }

  private enrichClaim(claim: ClaimRow, points: Map<string, PointRow>, requests: Map<string, RequestRow>, now: number): ClaimDTO {
    const key = `${claim.shelterId}|${claim.requestId}`;
    const req = requests.get(key);
    // Live location is only carried while the pickup is active. Cleared fields are stored as
    // nulls, so strip them here and only re-attach numbers when they mean something.
    const { volunteerLat, volunteerLng, locationAccuracyM, locationAt, ...rest } = claim;
    const dto: ClaimDTO = {
      ...rest,
      sku: skuOf(claim.category, claim.size),
      itemLabel: labelOf(claim.category, claim.size),
      pointName: points.get(claim.pointId)?.name ?? claim.pointId,
      shelterName: req?.shelterName ?? claim.shelterId,
      requestLabel: req ? labelOf(req.category, req.size) : null,
      targetRequestLabel: labelOf(claim.category, claim.size),
      isActive: claim.status === 'CLAIMED' || claim.status === 'COLLECTED',
      isSurplus: claim.status === 'COLLECTED' && claim.qtyForRequest === 0 && claim.surplus > 0,
      expiresInMs: claim.status === 'CLAIMED' ? Math.max(0, claim.expiresAt - now) : 0,
    };
    if (
      dto.isActive &&
      typeof locationAt === 'number' &&
      locationAt > 0 &&
      typeof volunteerLat === 'number' &&
      typeof volunteerLng === 'number'
    ) {
      dto.volunteerLat = volunteerLat;
      dto.volunteerLng = volunteerLng;
      dto.locationAt = locationAt;
      if (typeof locationAccuracyM === 'number') dto.locationAccuracyM = locationAccuracyM;
    }
    return dto;
  }

  /** A volunteer sees their own live location; the receiving shelter sees it; nobody else does. */
  private canSeeLiveLocation(viewer: UserRow, claim: ClaimDTO): boolean {
    if (viewer.role === 'shelter') return viewer.shelterId === claim.shelterId;
    if (viewer.role === 'volunteer') return viewer.userId === claim.volunteerId;
    return false;
  }

  async bootstrap(actor: UserRow): Promise<BootstrapDTO> {
    const now = this.ctx.now();
    const [points, stocks, requestsRaw, claimsRaw, events, dashboard] = await Promise.all([
      this.ctx.store.all('Points') as Promise<PointRow[]>,
      this.ctx.store.all('Stock') as Promise<StockRow[]>,
      this.ctx.store.all('Requests') as Promise<RequestRow[]>,
      this.ctx.store.all('Claims') as Promise<ClaimRow[]>,
      this.ctx.store.all('Events') as Promise<EventRow[]>,
      computeDashboard(this.ctx.store, now),
    ]);

    const pointsWithStock = points
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({
        ...p,
        stock: stocks
          .filter((s) => s.pointId === p.pointId)
          .sort((a, b) => a.category.localeCompare(b.category) || a.size.localeCompare(b.size)),
      }));

    const requests = await this.scoreRequests(requestsRaw, now);
    requests.sort((a, b) => {
      const aLive = a.status === 'OPEN' && a.remaining > 0 ? 0 : a.status === 'OPEN' ? 1 : 2;
      const bLive = b.status === 'OPEN' && b.remaining > 0 ? 0 : b.status === 'OPEN' ? 1 : 2;
      if (aLive !== bLive) return aLive - bLive;
      if (aLive === 0) return b.score - a.score || a.createdAt - b.createdAt;
      return b.updatedAt - a.updatedAt;
    });

    const pointMap = new Map(points.map((p) => [p.pointId, p]));
    const requestMap = new Map(requestsRaw.map((r) => [`${r.shelterId}|${r.requestId}`, r]));
    const activeRank: Record<string, number> = { CLAIMED: 0, COLLECTED: 1, DELIVERED: 2, CONFIRMED: 3, RELEASED: 4 };
    const claims = claimsRaw
      .map((c) => this.enrichClaim(c, pointMap, requestMap, now))
      .sort((a, b) => (activeRank[a.status] ?? 9) - (activeRank[b.status] ?? 9) || b.updatedAt - a.updatedAt)
      .slice(0, 80)
      .map((c) => {
        if (c.locationAt === undefined || this.canSeeLiveLocation(actor, c)) return c;
        const { volunteerLat, volunteerLng, locationAccuracyM, locationAt, ...withoutLocation } = c;
        return withoutLocation;
      });

    // Location pings write Event rows only so the Lambda SSE poll notices them; they are
    // not activity a person needs to read, so keep them out of the feed.
    const activity = events
      .filter((e) => e.change !== 'LOCATION')
      .sort((a, b) => b.time - a.time)
      .slice(0, 25);

    const actorRole = actor.role;
    const dto: BootstrapDTO = { me: sanitizeUser(actor), now, leaseMs: this.ctx.leaseMs, points: pointsWithStock, requests, claims, activity, dashboard };
    if (actorRole === 'organiser') dto.people = await this.allPeople();
    return dto;
  }

  async dashboard(): Promise<Dashboard> {
    return computeDashboard(this.ctx.store, this.ctx.now());
  }

  // ---------- pickups ----------

  async claim(
    actor: UserRow,
    input: { pointId: string; sku: string; shelterId: string; requestId: string; qty: number; clientToken: string },
  ): Promise<ClaimOutcome> {
    try {
      const res = await claimStock(this.ctx, actor, input);
      const now = this.ctx.now();
      const [points, requests] = await Promise.all([
        this.ctx.store.all('Points') as Promise<PointRow[]>,
        this.ctx.store.all('Requests') as Promise<RequestRow[]>,
      ]);
      const dto = this.enrichClaim(
        res.claim,
        new Map(points.map((p) => [p.pointId, p])),
        new Map(requests.map((r) => [`${r.shelterId}|${r.requestId}`, r])),
        now,
      );
      if (!res.idempotent) this.changed('claim');
      return { ok: true, claim: dto, idempotent: res.idempotent };
    } catch (err) {
      if (err instanceof ClaimConflictError) {
        const conflict = await this.buildConflict(actor, input, err);
        return { ok: false, conflict };
      }
      throw err;
    }
  }

  private async buildConflict(
    actor: UserRow,
    input: { pointId: string; sku: string; shelterId: string; requestId: string; qty: number },
    err: ClaimConflictError,
  ): Promise<ConflictInfo> {
    const now = this.ctx.now();
    const { category, size } = parseSku(input.sku);
    const [stock, request, claimsRaw, requestsRaw, pointsRaw] = await Promise.all([
      this.ctx.store.get('Stock', { pointId: input.pointId, sku: input.sku }) as Promise<StockRow | undefined>,
      this.ctx.store.get('Requests', { shelterId: input.shelterId, requestId: input.requestId }) as Promise<RequestRow | undefined>,
      this.ctx.store.all('Claims') as Promise<ClaimRow[]>,
      this.ctx.store.all('Requests') as Promise<RequestRow[]>,
      this.ctx.store.all('Points') as Promise<PointRow[]>,
    ]);

    const isHolderActive = (c: ClaimRow) => c.status === 'CLAIMED' || c.status === 'COLLECTED';
    const requestClaims = claimsRaw
      .filter((c) => c.requestId === input.requestId && c.shelterId === input.shelterId && isHolderActive(c) && c.volunteerId !== actor.userId)
      .sort((a, b) => b.createdAt - a.createdAt);
    const pointClaims = claimsRaw
      .filter(
        (c) =>
          c.pointId === input.pointId &&
          c.category === category &&
          c.size === size &&
          isHolderActive(c) &&
          c.volunteerId !== actor.userId,
      )
      .sort((a, b) => b.createdAt - a.createdAt);
    const holder = (err.requestFailed ? requestClaims[0] ?? pointClaims[0] : pointClaims[0] ?? requestClaims[0]) ?? null;

    const available = stock?.available ?? 0;
    const remaining = request?.remaining ?? 0;
    const item = labelOf(category, size).toLowerCase();
    let message: string;
    if (err.requestFailed && request && request.status !== 'OPEN') {
      message = request.status === 'CANCELLED'
        ? 'The shelter cancelled this request.'
        : holder
          ? `${holder.volunteerName} just covered this request. ${item} at this point are still free for another shelter.`
          : 'This request is already covered by other pickups.';
    } else if (err.requestFailed && request && remaining > 0 && remaining < input.qty) {
      message = `The shelter now only needs ${remaining} (you tried to claim ${input.qty}).`;
    } else if (err.requestFailed && holder) {
      message = `${holder.volunteerName} just claimed for this request.`;
    } else if (err.stockFailed && available > 0) {
      message = holder
        ? `${holder.volunteerName} just took part of this pile. Only ${available} ${item} left here.`
        : `Only ${available} ${item} left here.`;
    } else if (err.stockFailed) {
      message = holder ? `${holder.volunteerName} just took the last of this pile.` : 'That pickup was just taken.';
    } else {
      message = 'That pickup was just taken.';
    }
    if (err.stockFailed && err.requestFailed && holder) {
      message = request && request.status === 'OPEN' && remaining > 0 && remaining < input.qty
        ? `${holder.volunteerName} just took part of this pile, and the shelter now only needs ${remaining}.`
        : `${holder.volunteerName} just took it — stock and the request moved together.`;
    }

    const alternatives = await this.findAlternatives(category, size, input.qty, now, requestsRaw, pointsRaw);
    const safeStock = await this.ctx.store.get('Stock', { pointId: input.pointId, sku: input.sku }) as StockRow | undefined;

    return {
      code: 'CLAIM_CONFLICT',
      message,
      stockFailed: err.stockFailed,
      requestFailed: err.requestFailed,
      details: {
        requestedQty: input.qty,
        stockAvailable: safeStock?.available ?? 0,
        request: {
          status: request?.status ?? 'UNKNOWN',
          remaining: request?.remaining ?? 0,
          qtyNeeded: request?.qtyNeeded ?? 0,
          committed: request?.committed ?? 0,
          delivered: request?.delivered ?? 0,
        },
        heldBy: holder
          ? { volunteerName: holder.volunteerName, qty: holder.qty, status: holder.status, expiresAt: holder.expiresAt }
          : null,
      },
      alternatives,
    };
  }

  private async findAlternatives(
    category: Category,
    size: Size,
    wantedQty: number,
    now: number,
    requestsRaw?: RequestRow[],
    pointsRaw?: PointRow[],
  ): Promise<Alternative[]> {
    const [stocks, requests, points] = await Promise.all([
      this.ctx.store.all('Stock') as Promise<StockRow[]>,
      requestsRaw ? Promise.resolve(requestsRaw) : (this.ctx.store.all('Requests') as Promise<RequestRow[]>),
      pointsRaw ? Promise.resolve(pointsRaw) : (this.ctx.store.all('Points') as Promise<PointRow[]>),
    ]);
    const sku = skuOf(category, size);
    const openRequests = requests.filter(
      (r) => r.status === 'OPEN' && r.category === category && r.size === size && r.remaining > 0,
    );
    if (openRequests.length === 0) return [];
    const scoredRequests = await this.scoreRequests(openRequests, now);
    const requestByKey = new Map(scoredRequests.map((r) => [`${r.shelterId}|${r.requestId}`, r]));
    const pointMap = new Map(points.map((p) => [p.pointId, p]));
    const availableStock = stocks.filter((s) => s.sku === sku && s.available > 0 && pointMap.has(s.pointId));

    const bestPerRequest = new Map<string, Alternative>();
    for (const req of scoredRequests) {
      for (const s of availableStock) {
        const p = pointMap.get(s.pointId)!;
        const qty = Math.min(wantedQty, s.available, req.remaining);
        if (qty < 1) continue;
        const distanceKm = round1(haversineKm(p.lat, p.lng, req.lat, req.lng));
        if (distanceKm > PICKUP_RADIUS_KM) continue;
        const alt: Alternative = {
          request: requestByKey.get(`${req.shelterId}|${req.requestId}`)!,
          point: { pointId: p.pointId, name: p.name, area: p.area, lat: p.lat, lng: p.lng, distanceKm },
          available: s.available,
          qty,
          sku,
          itemLabel: labelOf(category, size),
        };
        const key = `${req.shelterId}|${req.requestId}`;
        const prev = bestPerRequest.get(key);
        // For each request, prefer the point that lets the volunteer carry the most (up to what
        // they wanted and the shelter still needs); break ties by distance to the shelter.
        const better = !prev || qty > prev.qty || (qty === prev.qty && distanceKm < prev.point.distanceKm);
        if (better) bestPerRequest.set(key, alt);
      }
    }
    return [...bestPerRequest.values()]
      .sort((a, b) => b.request.score - a.request.score || b.qty - a.qty || a.point.distanceKm - b.point.distanceKm)
      .slice(0, 3);
  }

  async collect(actor: UserRow, claimId: string): Promise<ClaimDTO> {
    await collectClaim(this.ctx, actor, claimId);
    this.changed('collect');
    return this.getClaimDTO(claimId);
  }

  async deliver(actor: UserRow, claimId: string): Promise<ClaimDTO> {
    await deliverClaim(this.ctx, actor, claimId);
    this.changed('deliver');
    return this.getClaimDTO(claimId);
  }

  async confirm(actor: UserRow, claimId: string): Promise<ClaimDTO> {
    await confirmClaim(this.ctx, actor, claimId);
    this.changed('confirm');
    return this.getClaimDTO(claimId);
  }

  async reroute(actor: UserRow, claimId: string, shelterId: string, requestId: string): Promise<ClaimDTO> {
    await rerouteSurplus(this.ctx, actor, { claimId, shelterId, requestId });
    this.changed('reroute');
    return this.getClaimDTO(claimId);
  }

  async updateLocation(
    actor: UserRow,
    claimId: string,
    input: { sharing: boolean; lat?: number; lng?: number; accuracyM?: number },
  ): Promise<ClaimDTO> {
    await updateVolunteerLocation(this.ctx, actor, claimId, input);
    this.changed('location');
    return this.getClaimDTO(claimId);
  }

  async returnToPoint(actor: UserRow, claimId: string): Promise<ClaimDTO> {
    await returnSurplus(this.ctx, actor, claimId);
    this.changed('return');
    return this.getClaimDTO(claimId);
  }

  private async getClaimDTO(claimId: string): Promise<ClaimDTO> {
    const now = this.ctx.now();
    const [claim, points, requests] = await Promise.all([
      this.ctx.store.get('Claims', { claimId }) as Promise<ClaimRow | undefined>,
      this.ctx.store.all('Points') as Promise<PointRow[]>,
      this.ctx.store.all('Requests') as Promise<RequestRow[]>,
    ]);
    if (!claim) throw new AppError(404, 'NOT_FOUND', 'Pickup not found');
    return this.enrichClaim(
      claim,
      new Map(points.map((p) => [p.pointId, p])),
      new Map(requests.map((r) => [`${r.shelterId}|${r.requestId}`, r])),
      now,
    );
  }

  async sweep(actorId = 'system'): Promise<{ released: string[] }> {
    const res = await releaseExpiredClaims(this.ctx);
    if (res.released.length > 0) this.changed('sweep');
    return res;
  }

  // ---------- stock ----------

  async addStock(
    actor: UserRow,
    input: { pointId: string; category: Category; size: Size; qty: number },
  ): Promise<StockRow> {
    const row = await addStock(this.ctx, actor, input);
    this.changed('stock');
    return row;
  }

  // ---------- requests ----------

  async createRequest(
    actor: UserRow,
    input: { category: Category; size: Size; qtyNeeded: number; urgency: Urgency; neededBy: number; note?: string },
  ): Promise<RequestDTO> {
    const row = await createRequest(this.ctx, actor, input);
    this.changed('request-create');
    const [dto] = await this.scoreRequests([row], this.ctx.now());
    return dto;
  }

  async editRequest(
    actor: UserRow,
    shelterId: string,
    requestId: string,
    changes: RequestChanges,
  ): Promise<{ request: RequestDTO; affectedClaimIds: string[]; surplusClaimIds: string[] }> {
    const res = await editRequest(this.ctx, actor, shelterId, requestId, changes);
    this.changed('request-edit');
    const [dto] = await this.scoreRequests([res.request], this.ctx.now());
    return { request: dto, affectedClaimIds: res.affectedClaimIds, surplusClaimIds: res.surplusClaimIds };
  }

  async cancelRequest(
    actor: UserRow,
    shelterId: string,
    requestId: string,
  ): Promise<{ request: RequestDTO; affectedClaimIds: string[]; surplusClaimIds: string[] }> {
    const res = await cancelRequest(this.ctx, actor, shelterId, requestId);
    this.changed('request-cancel');
    const [dto] = await this.scoreRequests([res.request], this.ctx.now());
    return { request: dto, affectedClaimIds: res.affectedClaimIds, surplusClaimIds: res.surplusClaimIds };
  }
}

export { TxCanceledError };
