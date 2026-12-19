import type { Store, TxOp } from './store.js';
import type { PointRow, RequestRow, StockRow, UserRow } from './types.js';

/**
 * Demo data: simulated Delhi collection points and shelters (no real people or organisations).
 * Every seeded person is marked `demo: true` so the one-tap demo login only works for these
 * personas; real accounts created through sign-up never get one-tap access.
 */
export async function seedDemo(store: Store, now: number): Promise<void> {
  const hour = 3_600_000;
  const users: UserRow[] = [
    { userId: 'vol_aarav', role: 'volunteer', name: 'Aarav Sharma', phone: '+91 98xxx 01001', languagePref: 'en', demo: true },
    { userId: 'vol_aarti', role: 'volunteer', name: 'Aarti Verma', phone: '+91 98xxx 01002', languagePref: 'en', demo: true },
    { userId: 'vol_kabir', role: 'volunteer', name: 'Kabir Singh', phone: '+91 98xxx 01003', languagePref: 'hi', demo: true },
    { userId: 'keep_meera', role: 'keeper', name: 'Meera Nair', phone: '+91 98xxx 02001', languagePref: 'en', pointId: 'pt_nss', demo: true, area: 'North Campus' },
    { userId: 'keep_rohan', role: 'keeper', name: 'Rohan Gupta', phone: '+91 98xxx 02002', languagePref: 'hi', pointId: 'pt_gurudwara', demo: true, area: 'Kamla Nagar' },
    { userId: 'keep_imran', role: 'keeper', name: 'Imran Qureshi', phone: '+91 98xxx 02003', languagePref: 'en', pointId: 'pt_lajpat', demo: true, area: 'Lajpat Nagar' },
    {
      userId: 'sh_anjali',
      role: 'shelter',
      name: 'Sister Anjali',
      phone: '+91 98xxx 03002',
      languagePref: 'en',
      shelterId: 'sh_paharganj',
      shelterName: 'Paharganj Night Shelter',
      lat: 28.6448,
      lng: 77.211,
      area: 'Paharganj',
      address: 'Near New Delhi Railway Station, Paharganj, New Delhi 110055',
      demo: true,
    },
    {
      userId: 'sh_farah',
      role: 'shelter',
      name: 'Farah Khan',
      phone: '+91 98xxx 03003',
      languagePref: 'en',
      shelterId: 'sh_nizamuddin',
      shelterName: 'Nizamuddin Rain Basera',
      lat: 28.5885,
      lng: 77.253,
      area: 'Nizamuddin',
      address: 'Rain Basera, Nizamuddin Basti, New Delhi 110013',
      demo: true,
    },
    {
      userId: 'sh_dev',
      role: 'shelter',
      name: 'Dev Yadav',
      phone: '+91 98xxx 03004',
      languagePref: 'hi',
      shelterId: 'sh_kashmere',
      shelterName: 'Kashmere Gate Shelter',
      lat: 28.6675,
      lng: 77.228,
      area: 'Kashmere Gate',
      address: 'ISBT Kashmere Gate, New Delhi 110006',
      demo: true,
    },
    { userId: 'org_nisha', role: 'organiser', name: 'Nisha Rao', phone: '+91 98xxx 04001', languagePref: 'en', demo: true },
  ];

  const points: PointRow[] = [
    {
      pointId: 'pt_nss',
      name: 'NSS Hostel Room 114',
      area: 'North Campus',
      address: 'NSS Hostel, Chhatra Marg, University of Delhi, North Campus',
      lat: 28.6883,
      lng: 77.209,
      keeperId: 'keep_meera',
      openHours: '8 AM – 10 PM',
    },
    {
      pointId: 'pt_gurudwara',
      name: 'Kamla Nagar Gurdwara',
      area: 'Kamla Nagar',
      address: 'Gurdwara Road, Kamla Nagar, Delhi 110007',
      lat: 28.6869,
      lng: 77.204,
      keeperId: 'keep_rohan',
      openHours: 'Open 24 hours',
    },
    {
      pointId: 'pt_lajpat',
      name: 'Lajpat Nagar Community Hall',
      area: 'Lajpat Nagar',
      address: 'Community Hall, Lajpat Nagar II, New Delhi 110024',
      lat: 28.5677,
      lng: 77.2433,
      keeperId: 'keep_imran',
      openHours: '9 AM – 9 PM',
    },
  ];

  const stock: StockRow[] = [
    { pointId: 'pt_nss', sku: 'BLANKET#adult', category: 'BLANKET', size: 'adult', available: 12, reserved: 0, version: 0, updatedAt: now - 5 * hour },
    { pointId: 'pt_nss', sku: 'JACKET#adult', category: 'JACKET', size: 'adult', available: 5, reserved: 0, version: 0, updatedAt: now - 4 * hour },
    { pointId: 'pt_nss', sku: 'CAP#free', category: 'CAP', size: 'free', available: 20, reserved: 0, version: 0, updatedAt: now - 4 * hour },
    { pointId: 'pt_gurudwara', sku: 'BLANKET#adult', category: 'BLANKET', size: 'adult', available: 8, reserved: 0, version: 0, updatedAt: now - 6 * hour },
    { pointId: 'pt_gurudwara', sku: 'JACKET#child', category: 'JACKET', size: 'child', available: 6, reserved: 0, version: 0, updatedAt: now - 6 * hour },
    { pointId: 'pt_gurudwara', sku: 'SOCKS#free', category: 'SOCKS', size: 'free', available: 24, reserved: 0, version: 0, updatedAt: now - 6 * hour },
    { pointId: 'pt_lajpat', sku: 'BLANKET#adult', category: 'BLANKET', size: 'adult', available: 25, reserved: 0, version: 0, updatedAt: now - 2 * hour },
    { pointId: 'pt_lajpat', sku: 'CAP#free', category: 'CAP', size: 'free', available: 15, reserved: 0, version: 0, updatedAt: now - 2 * hour },
    { pointId: 'pt_lajpat', sku: 'SOCKS#free', category: 'SOCKS', size: 'free', available: 30, reserved: 0, version: 0, updatedAt: now - 2 * hour },
  ];

  const req = (r: Partial<RequestRow> & Pick<RequestRow, 'shelterId' | 'requestId' | 'shelterName' | 'lat' | 'lng' | 'category' | 'size' | 'qtyNeeded' | 'urgency' | 'neededBy' | 'createdAt' | 'note'>): RequestRow => ({
    remaining: r.qtyNeeded,
    committed: 0,
    delivered: 0,
    status: 'OPEN',
    version: 0,
    updatedAt: r.createdAt,
    ...r,
  });

  const requests: RequestRow[] = [
    req({
      shelterId: 'sh_paharganj',
      requestId: 'req_pah_blanket',
      shelterName: 'Paharganj Night Shelter',
      lat: 28.6448,
      lng: 77.211,
      category: 'BLANKET',
      size: 'adult',
      qtyNeeded: 10,
      urgency: 'urgent',
      neededBy: now + 3 * hour,
      createdAt: now - 3 * hour,
      note: 'Elderly men on the first floor. Blankets needed before midnight.',
    }),
    req({
      shelterId: 'sh_nizamuddin',
      requestId: 'req_niz_jacket',
      shelterName: 'Nizamuddin Rain Basera',
      lat: 28.5885,
      lng: 77.253,
      category: 'JACKET',
      size: 'adult',
      qtyNeeded: 12,
      urgency: 'normal',
      neededBy: now + 20 * hour,
      createdAt: now - 8 * hour,
      note: 'Night shift workers; adult jackets, slightly used is fine.',
    }),
    req({
      shelterId: 'sh_kashmere',
      requestId: 'req_kash_blanket',
      shelterName: 'Kashmere Gate Shelter',
      lat: 28.6675,
      lng: 77.228,
      category: 'BLANKET',
      size: 'adult',
      qtyNeeded: 6,
      urgency: 'normal',
      neededBy: now + 10 * hour,
      createdAt: now - 1.5 * hour,
      note: 'Families near the ISBT gate.',
    }),
    req({
      shelterId: 'sh_nizamuddin',
      requestId: 'req_niz_caps',
      shelterName: 'Nizamuddin Rain Basera',
      lat: 28.5885,
      lng: 77.253,
      category: 'CAP',
      size: 'free',
      qtyNeeded: 8,
      urgency: 'urgent',
      neededBy: now + 6 * hour,
      createdAt: now - 1 * hour,
      note: 'Children and elderly; woollen caps.',
    }),
    req({
      shelterId: 'sh_kashmere',
      requestId: 'req_kash_jacket',
      shelterName: 'Kashmere Gate Shelter',
      lat: 28.6675,
      lng: 77.228,
      category: 'JACKET',
      size: 'child',
      qtyNeeded: 8,
      urgency: 'normal',
      neededBy: now + 14 * hour,
      createdAt: now - 2 * hour,
      note: "Children's jackets, ages 6–12.",
    }),
  ];

  const ops: TxOp[] = [
    ...users.map((u) => ({ kind: 'put' as const, table: 'Users' as const, item: u })),
    ...points.map((p) => ({ kind: 'put' as const, table: 'Points' as const, item: p })),
    ...stock.map((s) => ({ kind: 'put' as const, table: 'Stock' as const, item: s })),
    ...requests.map((r) => ({ kind: 'put' as const, table: 'Requests' as const, item: r })),
  ];
  await store.transact(ops);
}
