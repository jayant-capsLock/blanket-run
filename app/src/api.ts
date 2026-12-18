import type { Bootstrap, ClaimDTO, ConflictInfo, EditResult, RequestDTO, RoadRoute, Role, StockRow, User, Category, Size, Dashboard } from './types';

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

async function api<T>(method: string, path: string, userId: string | null, body?: any): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(userId ? { 'x-user-id': userId } : {}),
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
  personas: () => api<{ personas: User[] }>('GET', '/api/personas', null),
  health: () => api<{ mode: string; time: number }>('GET', '/api/health', null),
  bootstrap: (userId: string) => api<Bootstrap>('GET', '/api/bootstrap', userId),
  claim: (
    userId: string,
    input: { pointId: string; sku: string; shelterId: string; requestId: string; qty: number; clientToken: string },
  ) => api<{ claim: ClaimDTO; idempotent: boolean }>('POST', '/api/claims', userId, input),
  collect: (userId: string, claimId: string) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/collect`, userId, {}),
  deliver: (userId: string, claimId: string) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/deliver`, userId, {}),
  confirm: (userId: string, claimId: string) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/confirm`, userId, {}),
  returnToPoint: (userId: string, claimId: string) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/return`, userId, {}),
  reroute: (userId: string, claimId: string, shelterId: string, requestId: string) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/reroute`, userId, {
      shelterId,
      requestId,
    }),
  addStock: (userId: string, input: { pointId: string; category: Category; size: Size; qty: number }) =>
    api<{ stock: StockRow }>('POST', '/api/stock', userId, input),
  createRequest: (
    userId: string,
    input: { category: Category; size: Size; qtyNeeded: number; urgency: 'urgent' | 'normal'; neededBy: number; note?: string },
  ) => api<{ request: RequestDTO }>('POST', '/api/requests', userId, input),
  editRequest: (
    userId: string,
    requestId: string,
    input: { shelterId: string; qtyNeeded?: number; urgency?: 'urgent' | 'normal'; neededBy?: number; note?: string },
  ) => api<EditResult>('PATCH', `/api/requests/${encodeURIComponent(requestId)}`, userId, input),
  cancelRequest: (userId: string, requestId: string, shelterId: string) =>
    api<EditResult>('POST', `/api/requests/${encodeURIComponent(requestId)}/cancel`, userId, { shelterId }),
  sweep: (userId: string) => api<{ released: string[] }>('POST', '/api/admin/sweep', userId, {}),
  reset: (userId: string) => api<{ ok: true }>('POST', '/api/admin/reset', userId, {}),
  dashboard: (userId: string) => api<{ dashboard: Dashboard }>('GET', '/api/dashboard', userId),
  route: (
    userId: string,
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
  ) =>
    api<{ route: RoadRoute }>(
      'GET',
      `/api/route?fromLat=${from.lat}&fromLng=${from.lng}&toLat=${to.lat}&toLng=${to.lng}`,
      userId,
    ),
  shareLocation: (userId: string, claimId: string, input: { lat: number; lng: number; accuracyM: number }) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/location`, userId, {
      sharing: true,
      ...input,
    }),
  stopLocation: (userId: string, claimId: string) =>
    api<{ claim: ClaimDTO }>('POST', `/api/claims/${encodeURIComponent(claimId)}/location`, userId, { sharing: false }),
};

export function newClientToken(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `tok-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function eventsUrl(userId: string): string {
  return `${API_BASE}/api/events?userId=${encodeURIComponent(userId)}`;
}
