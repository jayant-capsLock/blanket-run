import type {
  AuthResult,
  Bootstrap,
  Category,
  ClaimDTO,
  ConflictInfo,
  Dashboard,
  DonorBoard,
  DonorRouteResult,
  EditResult,
  RequestDTO,
  RoadRoute,
  SetupInput,
  SignupInput,
  Size,
  StockRow,
  User,
} from './types';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export class ClaimConflictError extends Error {
  constructor(public info: ConflictInfo) {
    super(info.message);
    this.name = 'ClaimConflictError';
  }
}

/* The session token is the one credential this tab holds. The server stores only its hash;
 * the raw token lives in localStorage so a refresh keeps you signed in, and goes in the
 * Authorization header on every API call. EventSource cannot set headers, so eventsUrl()
 * passes it as a query parameter on the one SSE route. */
let authToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

async function api<T>(method: string, path: string, body?: any): Promise<T> {
  const sentToken = authToken;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(sentToken ? { authorization: `Bearer ${sentToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Could not reach the server. Check your connection and try again.');
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* ignore */
  }
  if (res.status === 401 && sentToken && sentToken === authToken) {
    // The stored session expired or was revoked on another device — drop it.
    authToken = null;
    onUnauthorized?.();
  }
  if (res.status === 409 && data?.code === 'CLAIM_CONFLICT') {
    throw new ClaimConflictError(data as ConflictInfo);
  }
  if (!res.ok || data?.ok === false) {
    throw new ApiError(
      res.status,
      data?.error?.code ?? 'ERROR',
      data?.error?.message ?? `Request failed (${res.status})`,
      data?.error?.details,
    );
  }
  return data as T;
}

export const client = {
  personas: () => api<{ personas: User[] }>('GET', '/api/personas'),
  health: () => api<{ mode: string; time: number }>('GET', '/api/health'),

  // Real accounts + sessions
  auth: {
    signup: (input: SignupInput) => api<AuthResult>('POST', '/api/auth/signup', input),
    signin: (input: { email: string; password: string }) => api<AuthResult>('POST', '/api/auth/signin', input),
    demo: (userId: string) => api<AuthResult>('POST', '/api/auth/demo', { userId }),
    logout: () => api<Record<string, never>>('POST', '/api/auth/logout', {}),
    me: () => api<{ user: User }>('GET', '/api/auth/me'),
  },

  bootstrap: () => api<Bootstrap>('GET', '/api/bootstrap'),
  setup: (input: SetupInput) => api<{ user: User; point?: { pointId: string; name: string; area: string; lat: number; lng: number; openHours: string } }>(
    'POST',
    '/api/setup',
    input,
  ),

  claim: (input: { pointId: string; sku: string; shelterId: string; requestId: string; qty: number; clientToken: string }) =>
    api<{ claim: ClaimDTO; idempotent: boolean }>('POST', '/api/claims', input),
  collect: (claimId: string) => api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/collect`, {}),
  deliver: (claimId: string) => api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/deliver`, {}),
  confirm: (claimId: string) => api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/confirm`, {}),
  returnToPoint: (claimId: string) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/return`, {}),
  reroute: (claimId: string, shelterId: string, requestId: string) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/reroute`, { shelterId, requestId }),

  addStock: (input: { pointId: string; category: Category; size: Size; qty: number }) =>
    api<{ stock: StockRow }>('POST', '/api/stock', input),
  createRequest: (input: {
    category: Category;
    size: Size;
    qtyNeeded: number;
    urgency: 'urgent' | 'normal';
    neededBy: number;
    note?: string;
  }) => api<{ request: RequestDTO }>('POST', '/api/requests', input),
  editRequest: (
    requestId: string,
    input: { shelterId: string; qtyNeeded?: number; urgency?: 'urgent' | 'normal'; neededBy?: number; note?: string },
  ) => api<EditResult>('PATCH', `/api/requests/${encodeURIComponent(requestId)}`, input),
  cancelRequest: (requestId: string, shelterId: string) =>
    api<EditResult>('POST', `/api/requests/${encodeURIComponent(requestId)}/cancel`, { shelterId }),

  sweep: () => api<{ released: string[] }>('POST', '/api/admin/sweep', {}),
  reset: () => api<{ ok: true }>('POST', '/api/admin/reset', {}),
  dashboard: () => api<{ dashboard: Dashboard }>('GET', '/api/dashboard'),

  route: (from: { lat: number; lng: number }, to: { lat: number; lng: number }) =>
    api<{ route: RoadRoute }>('GET', `/api/route?fromLat=${from.lat}&fromLng=${from.lng}&toLat=${to.lat}&toLng=${to.lng}`),

  shareLocation: (claimId: string, input: { lat: number; lng: number; accuracyM: number }) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/location`, { sharing: true, ...input }),
  stopLocation: (claimId: string) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/location`, { sharing: false }),

  // Public donor map (no account): collection points, aggregated needs, road route to a known point.
  donor: {
    points: () => api<DonorBoard>('GET', '/api/donor/points'),
    route: (from: { lat: number; lng: number }, pointId: string) =>
      api<DonorRouteResult>(
        'GET',
        `/api/donor/route?fromLat=${from.lat}&fromLng=${from.lng}&toPointId=${encodeURIComponent(pointId)}`,
      ),
  },
};

export function newClientToken(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `tok-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function eventsUrl(token: string): string {
  return `${API_BASE}/api/events?token=${encodeURIComponent(token)}`;
}
