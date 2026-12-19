export type Role = 'volunteer' | 'keeper' | 'shelter' | 'organiser';

export type Category = 'BLANKET' | 'JACKET' | 'CAP' | 'SOCKS';
export type Size = 'adult' | 'child' | 'free';

export const CATEGORIES: { category: Category; sizes: Size[]; label: string; unit: string }[] = [
  { category: 'BLANKET', sizes: ['adult', 'child'], label: 'Blankets', unit: 'blanket' },
  { category: 'JACKET', sizes: ['adult', 'child'], label: 'Jackets', unit: 'jacket' },
  { category: 'CAP', sizes: ['free'], label: 'Woollen caps', unit: 'cap' },
  { category: 'SOCKS', sizes: ['free'], label: 'Socks', unit: 'pair of socks' },
];

export function skuOf(category: Category, size: Size): string {
  return `${category}#${size}`;
}

export function parseSku(sku: string): { category: Category; size: Size } {
  const [category, size] = sku.split('#') as [Category, Size];
  return { category, size };
}

export function labelOf(category: Category, size: Size): string {
  const base = CATEGORIES.find((c) => c.category === category)?.label ?? category;
  if (size === 'adult') return `Adult ${base.toLowerCase()}`;
  if (size === 'child') return `Child's ${base.toLowerCase()}`;
  return base;
}

export interface Row {
  [key: string]: any;
}

export interface UserRow extends Row {
  userId: string;
  role: Role;
  name: string;
  phone?: string;
  email?: string;
  languagePref: string;
  pointId?: string; // keepers
  shelterId?: string; // shelter coordinators
  shelterName?: string;
  lat?: number;
  lng?: number;
  area?: string;
  address?: string;
  /** True only for the seeded demo personas that the sign-in screen offers as one-tap demo accounts. */
  demo?: boolean;
  /** Set for real accounts created with email + password. Never returned by the API. */
  passwordHash?: string;
  passwordSalt?: string;
  createdAt?: number;
}

export interface SessionRow extends Row {
  /** sha256(token) — the raw bearer token is never stored. */
  sessionId: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

export interface PointRow extends Row {
  pointId: string;
  name: string;
  area: string;
  address?: string;
  lat: number;
  lng: number;
  keeperId: string;
  openHours: string;
  createdAt?: number;
}

export interface StockRow extends Row {
  pointId: string;
  sku: string;
  category: Category;
  size: Size;
  available: number;
  reserved: number;
  version: number;
  updatedAt: number;
}

export type RequestStatus = 'OPEN' | 'FULFILLED' | 'CANCELLED';
export type Urgency = 'urgent' | 'normal';

export interface RequestRow extends Row {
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
  urgency: Urgency;
  neededBy: number;
  note?: string;
  status: RequestStatus;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export type ClaimStatus = 'CLAIMED' | 'COLLECTED' | 'DELIVERED' | 'CONFIRMED' | 'RELEASED';
export type ReleaseReason =
  | 'EXPIRED'
  | 'REQUEST_SHRUNK'
  | 'REQUEST_CANCELLED'
  | 'RETURNED_TO_POINT'
  | 'REPLACED_BY_SURPLUS';

export interface ClaimRow extends Row {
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
  releaseReason?: ReleaseReason;
  parentClaimId?: string;
  // Live volunteer location: written only while sharing is on for an active pickup,
  // cleared when sharing stops or the pickup is delivered.
  volunteerLat?: number;
  volunteerLng?: number;
  locationAccuracyM?: number;
  locationAt?: number;
}

export interface EventRow extends Row {
  scopeId: string; // CLM#<claimId> or REQ#<requestId>
  eventId: string; // <time>#<change>#<rand>
  claimId?: string;
  requestId?: string;
  pointId?: string;
  time: number;
  actor: string;
  change: string;
  qty?: number;
  meta?: string;
}
