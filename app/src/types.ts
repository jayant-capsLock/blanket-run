export type Role = 'volunteer' | 'keeper' | 'shelter' | 'organiser';
export type Category = 'BLANKET' | 'JACKET' | 'CAP' | 'SOCKS';
export type Size = 'adult' | 'child' | 'free';

export interface User {
  userId: string;
  role: Role;
  name: string;
  phone?: string;
  email?: string;
  languagePref: string;
  pointId?: string;
  shelterId?: string;
  shelterName?: string;
  lat?: number;
  lng?: number;
  area?: string;
  address?: string;
  demo?: boolean;
  createdAt?: number;
}

export interface AuthResult {
  token: string;
  user: User;
}

export interface SignupInput {
  email: string;
  password: string;
  name: string;
  role: Role;
  phone?: string;
  languagePref?: string;
}

export interface SetupInput {
  pointName?: string;
  shelterName?: string;
  area: string;
  address?: string;
  lat: number;
  lng: number;
  openHours?: string;
  phone?: string;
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

export interface DonorRouteResult {
  route: RoadRoute;
  point: Pick<DonorPoint, 'pointId' | 'name' | 'area' | 'address' | 'lat' | 'lng' | 'openHours'>;
}

export interface StockRow {
  pointId: string;
  sku: string;
  category: Category;
  size: Size;
  available: number;
  reserved: number;
  version: number;
  updatedAt: number;
}

export interface Point {
  pointId: string;
  name: string;
  area: string;
  address?: string;
  lat: number;
  lng: number;
  keeperId: string;
  openHours: string;
  stock: StockRow[];
}

export interface ScoreParts {
  cold: number;
  gap: number;
  wait: number;
  urgent: number;
  forecastLowC: number;
  weatherSource: 'open-meteo' | 'estimate';
  hoursWaiting: number;
}

export interface RequestDTO {
  shelterId: string;
  requestId: string;
  shelterName: string;
  lat: number;
  lng: number;
  category: Category;
  size: Size;
  qtyNeeded: number;
  remaining: number;
  committed: number;
  delivered: number;
  urgency: 'urgent' | 'normal';
  neededBy: number;
  note?: string;
  status: 'OPEN' | 'FULFILLED' | 'CANCELLED';
  version: number;
  createdAt: number;
  updatedAt: number;
  sku: string;
  itemLabel: string;
  score: number;
  parts: ScoreParts;
  progress: { needed: number; delivered: number; committed: number; remaining: number; coveredPct: number };
}

export type ClaimStatus = 'CLAIMED' | 'COLLECTED' | 'DELIVERED' | 'CONFIRMED' | 'RELEASED';

export interface ClaimDTO {
  claimId: string;
  clientToken: string;
  volunteerId: string;
  volunteerName: string;
  pointId: string;
  shelterId: string;
  requestId: string;
  category: Category;
  size: Size;
  qty: number;
  qtyForRequest: number;
  surplus: number;
  status: ClaimStatus;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
  collectedAt?: number;
  deliveredAt?: number;
  confirmedAt?: number;
  releasedAt?: number;
  releaseReason?: string;
  parentClaimId?: string;
  sku: string;
  itemLabel: string;
  pointName: string;
  shelterName: string;
  requestLabel: string | null;
  targetRequestLabel: string | null;
  isActive: boolean;
  isSurplus: boolean;
  expiresInMs: number;
  /** Present only while the volunteer is sharing location on this active pickup, and only for them and the receiving shelter. */
  volunteerLat?: number;
  volunteerLng?: number;
  locationAccuracyM?: number;
  locationAt?: number;
}

export interface RoadRoute {
  source: 'osrm' | 'straight-line';
  distanceM: number;
  durationS: number;
  /** [lat, lng] pairs. */
  path: [number, number][];
}

export interface EventRow {
  scopeId: string;
  eventId: string;
  claimId?: string;
  requestId?: string;
  pointId?: string;
  time: number;
  actor: string;
  change: string;
  qty?: number;
  category?: string;
  size?: string;
  meta?: string;
}

export interface Dashboard {
  deliveredTonight: number;
  deliveredTonightByCategory: Record<string, number>;
  confirmedTonight: number;
  medianClaimToDeliveredMinutes: number | null;
  deliveredLifetime: { units: number; pickups: number };
  unmetRequests: number;
  urgentUnmetRequests: number;
  unmetUnits: number;
  activePickups: number;
  claimedNotCollected: number;
  inTransit: number;
  awaitingConfirmation: number;
  confirmedPickups: number;
  releasedPickups: number;
  generatedAt: number;
}

export interface Bootstrap {
  me: User;
  now: number;
  leaseMs: number;
  points: Point[];
  requests: RequestDTO[];
  claims: ClaimDTO[];
  activity: EventRow[];
  dashboard: Dashboard;
  /** Organiser-only: every person on the board (demo personas + real accounts), credentials stripped. */
  people?: User[];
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

export interface EditResult {
  request: RequestDTO;
  affectedClaimIds: string[];
  surplusClaimIds: string[];
}
