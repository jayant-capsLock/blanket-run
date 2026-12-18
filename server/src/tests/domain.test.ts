import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalStore } from '../store.js';
import { BlanketService } from '../service.js';
import { seedDemo } from '../seed.js';
import { StaticForecast } from '../domain/weather.js';
import type { ClaimRow, RequestRow, StockRow, UserRow } from '../types.js';

const T0 = Date.UTC(2026, 11, 17, 15, 30, 0); // 9:00 PM IST, Dec 17 2026
const HOUR = 3_600_000;
const LEASE = 45 * 60_000;

async function setup(opts: { leaseMs?: number } = {}) {
  let clock = T0;
  const store = new LocalStore();
  await seedDemo(store, T0);
  const service = new BlanketService({
    store,
    now: () => clock,
    leaseMs: opts.leaseMs ?? LEASE,
    forecast: new StaticForecast(5),
  });
  const users = await service.personas();
  const user = (id: string) => {
    const u = users.find((x) => x.userId === id);
    if (!u) throw new Error(`missing seed user ${id}`);
    return u;
  };
  return {
    store,
    service,
    user,
    advance: (ms: number) => {
      clock += ms;
    },
    at: () => clock,
  };
}

function fakeVolunteer(i: number): UserRow {
  return { userId: `vol_race_${i}`, role: 'volunteer', name: `Volunteer ${i}`, languagePref: 'en' };
}

async function stock(store: LocalStore, pointId: string, sku: string): Promise<StockRow> {
  return (await store.get('Stock', { pointId, sku })) as StockRow;
}
async function req(store: LocalStore, shelterId: string, requestId: string): Promise<RequestRow> {
  return (await store.get('Requests', { shelterId, requestId })) as RequestRow;
}
async function claims(store: LocalStore): Promise<ClaimRow[]> {
  return (await store.all('Claims')) as ClaimRow[];
}

const PAH = { shelterId: 'sh_paharganj', requestId: 'req_pah_blanket' };
const KASH = { shelterId: 'sh_kashmere', requestId: 'req_kash_blanket' };

function claimInput(over: Partial<{ pointId: string; sku: string; shelterId: string; requestId: string; qty: number; clientToken: string }> = {}) {
  return {
    pointId: 'pt_nss',
    sku: 'BLANKET#adult',
    shelterId: PAH.shelterId,
    requestId: PAH.requestId,
    qty: 10,
    clientToken: `token-${Math.random().toString(36).slice(2)}-${Date.now()}`,
    ...over,
  };
}

// ---------------------------------------------------------------------------

test('25 volunteers race for the same bundle: exactly one wins, 24 get a useful conflict', async () => {
  const { store, service, user } = await setup();
  const racers = Array.from({ length: 25 }, (_, i) => fakeVolunteer(i));
  const outcomes = await Promise.all(racers.map((v) => service.claim(v, claimInput({ qty: 10 }))));
  const winners = outcomes.filter((o) => o.ok);
  const losers = outcomes.filter((o) => !o.ok);

  assert.equal(winners.length, 1, 'exactly one claim must win');
  assert.equal(losers.length, 24);

  const st = await stock(store, 'pt_nss', 'BLANKET#adult');
  assert.equal(st.available, 2);
  assert.equal(st.reserved, 10);

  const r = await req(store, PAH.shelterId, PAH.requestId);
  assert.equal(r.remaining, 0);
  assert.equal(r.committed, 10);
  assert.equal(r.delivered, 0);

  const all = await claims(store);
  assert.equal(all.length, 1);
  assert.equal(all[0].status, 'CLAIMED');

  const winnerName = (winners[0] as any).claim.volunteerName;
  for (const l of losers) {
    if (l.ok) continue;
    assert.equal(l.conflict.code, 'CLAIM_CONFLICT');
    assert.equal(l.conflict.stockFailed, true);
    assert.equal(l.conflict.requestFailed, true);
    assert.match(l.conflict.message, new RegExp(winnerName.split(' ')[0]));
    assert.ok(l.conflict.alternatives.length >= 1, 'loser should be offered another pickup');
    // The other open blanket request needs 6; the alternative should offer a full 6 from the
    // closest point that has them, not whatever tiny remainder happens to be closest.
    const kashAlt = l.conflict.alternatives.find((a) => a.request.requestId === 'req_kash_blanket');
    assert.ok(kashAlt, 'Kashmere Gate blanket request must be offered as an alternative');
    assert.equal(kashAlt.qty, 6);
    assert.equal(kashAlt.point.pointId, 'pt_gurudwara');
    for (const alt of l.conflict.alternatives) {
      assert.ok(alt.qty >= 1 && alt.qty <= 10);
      assert.equal(alt.request.status, 'OPEN');
      assert.notEqual(alt.request.requestId, PAH.requestId);
      assert.ok(alt.point.distanceKm >= 0);
    }
  }
});

test('same client token double-tap returns the first claim and touches stock once', async () => {
  const { store, service, user } = await setup();
  const aarav = user('vol_aarav');
  const input = claimInput({ qty: 4, clientToken: 'double-tap-token-0001' });
  const [a, b] = await Promise.all([service.claim(aarav, input), service.claim(aarav, input)]);
  const c = await service.claim(aarav, input);
  assert.ok(a.ok && b.ok && c.ok);
  assert.equal((a as any).claim.claimId, (b as any).claim.claimId);
  assert.equal((a as any).claim.claimId, (c as any).claim.claimId);
  assert.equal((c as any).idempotent, true);

  const st = await stock(store, 'pt_nss', 'BLANKET#adult');
  assert.equal(st.available, 8);
  assert.equal(st.reserved, 4);
  const r = await req(store, PAH.shelterId, PAH.requestId);
  assert.equal(r.remaining, 6);
  assert.equal(r.committed, 4);
  assert.equal((await claims(store)).length, 1);
});

test("a shelter cut before a claim lands produces a 'request changed' conflict, not a bad claim", async () => {
  const { store, service, user } = await setup();
  const anjali = user('sh_anjali');
  const aarav = user('vol_aarav');
  await service.editRequest(anjali, PAH.shelterId, PAH.requestId, { qtyNeeded: 6 });

  const outcome = await service.claim(aarav, claimInput({ qty: 10 }));
  assert.equal(outcome.ok, false);
  if (!outcome.ok) {
    assert.equal(outcome.conflict.requestFailed, true);
    assert.equal(outcome.conflict.stockFailed, false);
    assert.equal(outcome.conflict.details.request.remaining, 6);
    assert.equal(outcome.conflict.details.stockAvailable, 12);
    assert.match(outcome.conflict.message, /only needs 6/i);
  }
  assert.equal((await claims(store)).length, 0);
  const r = await req(store, PAH.shelterId, PAH.requestId);
  assert.equal(r.remaining, 6);
  assert.equal(r.committed, 0);
});

test('claim and shelter edit racing each other leave counters consistent in every outcome', async () => {
  for (const order of ['claim-first', 'edit-first'] as const) {
    const { store, service, user } = await setup();
    const anjali = user('sh_anjali');
    const aarav = user('vol_aarav');
    const claimPromise = service.claim(aarav, claimInput({ qty: 10 }));
    const editPromise = service.editRequest(anjali, PAH.shelterId, PAH.requestId, { qtyNeeded: 6 });
    if (order === 'claim-first') await claimPromise; else await editPromise;
    const [claimOutcome] = await Promise.all([claimPromise, editPromise]);

    const r = await req(store, PAH.shelterId, PAH.requestId);
    const st = await stock(store, 'pt_nss', 'BLANKET#adult');
    const all = await claims(store);
    const activeForRequest = all.filter(
      (c) => c.requestId === PAH.requestId && c.shelterId === PAH.shelterId && (c.status === 'CLAIMED' || (c.status === 'COLLECTED' && c.qtyForRequest > 0)),
    );
    const activeSum = activeForRequest.reduce((s, c) => s + c.qtyForRequest, 0);

    assert.equal(r.qtyNeeded, 6);
    assert.equal(r.delivered + r.committed + r.remaining, r.qtyNeeded, `${order}: request counters must add up`);
    assert.equal(r.committed, activeSum, `${order}: committed must equal active promised qty`);
    assert.equal(st.reserved, activeSum, `${order}: stock reserved must equal promised qty`);
    // 12 total at the point; available + reserved = 12 (nothing collected in this test)
    assert.equal(st.available + st.reserved, 12, `${order}: stock must be conserved`);
    if (claimOutcome.ok) {
      assert.ok(activeSum <= 6, 'a claim that won cannot exceed the cut request');
    } else {
      assert.equal(activeSum, 0);
      assert.equal(st.available, 12);
    }
  }
});

test('expired claims return both stock and the shelter need to the pool', async () => {
  const { store, service, user, advance } = await setup();
  const aarav = user('vol_aarav');
  const out = await service.claim(aarav, claimInput({ qty: 10 }));
  assert.ok(out.ok);
  advance(LEASE + 1_000);

  // Another volunteer trying at this point still cannot take the expired-but-unreleased stock.
  const before = await service.claim(user('vol_aarti'), claimInput({ qty: 10, clientToken: 'aarti-token-000001' }));
  assert.equal(before.ok, false);

  const sweep = await service.sweep();
  assert.equal(sweep.released.length, 1);
  const st = await stock(store, 'pt_nss', 'BLANKET#adult');
  assert.equal(st.available, 12);
  assert.equal(st.reserved, 0);
  const r = await req(store, PAH.shelterId, PAH.requestId);
  assert.equal(r.remaining, 10);
  assert.equal(r.committed, 0);
  const c = (await claims(store))[0];
  assert.equal(c.status, 'RELEASED');
  assert.equal(c.releaseReason, 'EXPIRED');

  // Second sweep is a no-op; collecting the released claim is refused.
  assert.equal((await service.sweep()).released.length, 0);
  await assert.rejects(() => service.collect(aarav, c.claimId), /released|cannot/i);

  // Now Aarti can claim the same bundle.
  const after = await service.claim(user('vol_aarti'), claimInput({ qty: 10, clientToken: 'aarti-token-000002' }));
  assert.ok(after.ok);
});

test('collect racing the expiry sweep: exactly one action takes effect', async () => {
  const { store, service, user, advance } = await setup();
  const aarav = user('vol_aarav');
  const out = await service.claim(aarav, claimInput({ qty: 10 }));
  assert.ok(out.ok);
  const claimId = (out as any).claim.claimId;
  advance(LEASE + 1_000);

  const results = await Promise.allSettled([service.collect(aarav, claimId), service.sweep()]);
  const c = ((await claims(store)).find((x) => x.claimId === claimId)) as ClaimRow;
  const st = await stock(store, 'pt_nss', 'BLANKET#adult');
  const r = await req(store, PAH.shelterId, PAH.requestId);

  if (c.status === 'COLLECTED') {
    assert.equal(st.available, 2);
    assert.equal(st.reserved, 0);
    assert.equal(r.committed, 10);
    assert.equal(r.remaining, 0);
  } else {
    assert.equal(c.status, 'RELEASED');
    assert.equal(st.available, 12);
    assert.equal(st.reserved, 0);
    assert.equal(r.committed, 0);
    assert.equal(r.remaining, 10);
    assert.equal(results[0].status, 'rejected');
  }
});

test('happy path: claim -> collect -> deliver -> shelter confirms; dashboard and request settle', async () => {
  const { store, service, user } = await setup();
  const aarav = user('vol_aarav');
  const anjali = user('sh_anjali');
  const farah = user('sh_farah');

  const out = await service.claim(aarav, claimInput({ qty: 10 }));
  assert.ok(out.ok);
  const claimId = (out as any).claim.claimId;

  // Wrong volunteer / wrong shelter are refused.
  await assert.rejects(() => service.collect(user('vol_aarti'), claimId), /Only the volunteer/i);
  await assert.rejects(() => service.deliver(aarav, claimId), /collected/i);

  const collected = await service.collect(aarav, claimId);
  assert.equal(collected.status, 'COLLECTED');
  let st = await stock(store, 'pt_nss', 'BLANKET#adult');
  assert.equal(st.available, 2);
  assert.equal(st.reserved, 0);

  await assert.rejects(() => service.confirm(farah, claimId), /Only the shelter/i);

  const delivered = await service.deliver(aarav, claimId);
  assert.equal(delivered.status, 'DELIVERED');
  const r = await req(store, PAH.shelterId, PAH.requestId);
  assert.equal(r.delivered, 10);
  assert.equal(r.committed, 0);
  assert.equal(r.remaining, 0);
  assert.equal(r.status, 'FULFILLED');

  const confirmed = await service.confirm(anjali, claimId);
  assert.equal(confirmed.status, 'CONFIRMED');

  const dash = await service.dashboard();
  assert.equal(dash.deliveredTonight, 10);
  assert.equal(dash.deliveredTonightByCategory.BLANKET, 10);
  assert.equal(dash.medianClaimToDeliveredMinutes, 0);
  assert.equal(dash.confirmedPickups, 1);
  assert.equal(dash.unmetRequests, 4); // the other four seeded requests remain open
  assert.equal(dash.activePickups, 0);
});

test('mid-route cut on a collected pickup: keeps what the shelter needs, splits the surplus, re-routes it', async () => {
  const { store, service, user } = await setup();
  const aarav = user('vol_aarav');
  const anjali = user('sh_anjali');
  const dev = user('sh_dev');

  const out = await service.claim(aarav, claimInput({ qty: 10 }));
  assert.ok(out.ok);
  const originalId = (out as any).claim.claimId;
  await service.collect(aarav, originalId);

  // Shelter cuts 10 -> 6 while the volunteer is already carrying 10.
  const edit = await service.editRequest(anjali, PAH.shelterId, PAH.requestId, { qtyNeeded: 6 });
  assert.equal(edit.surplusClaimIds.length, 1);
  const surplusId = edit.surplusClaimIds[0];
  assert.equal(edit.request.committed, 6);
  assert.equal(edit.request.remaining, 0);

  const all = await claims(store);
  const original = all.find((c) => c.claimId === originalId)!;
  const surplus = all.find((c) => c.claimId === surplusId)!;
  assert.equal(original.status, 'COLLECTED');
  assert.equal(original.qty, 6);
  assert.equal(original.qtyForRequest, 6);
  assert.equal(surplus.status, 'COLLECTED');
  assert.equal(surplus.qty, 4);
  assert.equal(surplus.surplus, 4);
  assert.equal(surplus.qtyForRequest, 0);
  assert.equal(surplus.parentClaimId, originalId);

  // Stock was not touched by the cut: 2 free at the point, 10 already left with the volunteer.
  let st = await stock(store, 'pt_nss', 'BLANKET#adult');
  assert.equal(st.available, 2);
  assert.equal(st.reserved, 0);

  // Delivering the surplus before attaching it to a shelter is refused.
  await assert.rejects(() => service.deliver(aarav, surplusId), /surplus/i);

  // Re-route the 4 surplus blankets to Kashmere Gate Shelter (needs 6).
  const rerouted = await service.reroute(aarav, surplusId, KASH.shelterId, KASH.requestId);
  assert.equal(rerouted.requestId, KASH.requestId);
  assert.equal(rerouted.qtyForRequest, 4);
  assert.equal(rerouted.surplus, 0);
  let kash = await req(store, KASH.shelterId, KASH.requestId);
  assert.equal(kash.committed, 4);
  assert.equal(kash.remaining, 2);

  // Deliver both legs.
  await service.deliver(aarav, originalId);
  await service.deliver(aarav, surplusId);
  const pah = await req(store, PAH.shelterId, PAH.requestId);
  kash = await req(store, KASH.shelterId, KASH.requestId);
  assert.equal(pah.delivered, 6);
  assert.equal(pah.status, 'FULFILLED');
  assert.equal(kash.delivered, 4);
  assert.equal(kash.committed, 0);
  assert.equal(kash.remaining, 2);
  assert.equal(kash.status, 'OPEN');

  await service.confirm(anjali, originalId);
  await service.confirm(dev, surplusId);
  const dash = await service.dashboard();
  assert.equal(dash.deliveredTonight, 10);
  assert.equal(dash.unmetRequests, 4); // paharganj fulfilled; 3 other seeded + kashmere still open
});

test('surplus can be returned to the collection point instead of re-routed', async () => {
  const { store, service, user } = await setup();
  const aarav = user('vol_aarav');
  const anjali = user('sh_anjali');
  const out = await service.claim(aarav, claimInput({ qty: 10 }));
  assert.ok(out.ok);
  const originalId = (out as any).claim.claimId;
  await service.collect(aarav, originalId);

  const edit = await service.editRequest(anjali, PAH.shelterId, PAH.requestId, { qtyNeeded: 4 });
  const surplusId = edit.surplusClaimIds[0];
  assert.equal(edit.request.committed, 4);

  const returned = await service.returnToPoint(aarav, surplusId);
  assert.equal(returned.status, 'RELEASED');
  assert.equal(returned.releaseReason, 'RETURNED_TO_POINT');
  const st = await stock(store, 'pt_nss', 'BLANKET#adult');
  assert.equal(st.available, 2 + 6);
  assert.equal(st.reserved, 0);
});

test('cutting an uncollected claim returns stock to the pile; cancel releases everything', async () => {
  const { store, service, user } = await setup();
  const aarav = user('vol_aarav');
  const anjali = user('sh_anjali');
  const out = await service.claim(aarav, claimInput({ qty: 10 }));
  assert.ok(out.ok);
  const claimId = (out as any).claim.claimId;

  // 10 -> 6 before pickup: claim shrinks, 4 go back to available stock.
  await service.editRequest(anjali, PAH.shelterId, PAH.requestId, { qtyNeeded: 6 });
  let c = (await claims(store)).find((x) => x.claimId === claimId)!;
  assert.equal(c.status, 'CLAIMED');
  assert.equal(c.qty, 6);
  assert.equal(c.qtyForRequest, 6);
  let st = await stock(store, 'pt_nss', 'BLANKET#adult');
  assert.equal(st.available, 6);
  assert.equal(st.reserved, 6);
  let r = await req(store, PAH.shelterId, PAH.requestId);
  assert.equal(r.committed, 6);
  assert.equal(r.remaining, 0);

  // Cut below half: claim shrinks again.
  await service.editRequest(anjali, PAH.shelterId, PAH.requestId, { qtyNeeded: 3 });
  c = (await claims(store)).find((x) => x.claimId === claimId)!;
  assert.equal(c.qty, 3);
  st = await stock(store, 'pt_nss', 'BLANKET#adult');
  assert.equal(st.available, 9);
  assert.equal(st.reserved, 3);

  // Cancel: claim released, stock fully back, request closed.
  await service.cancelRequest(anjali, PAH.shelterId, PAH.requestId);
  c = (await claims(store)).find((x) => x.claimId === claimId)!;
  assert.equal(c.status, 'RELEASED');
  assert.equal(c.releaseReason, 'REQUEST_CANCELLED');
  st = await stock(store, 'pt_nss', 'BLANKET#adult');
  assert.equal(st.available, 12);
  assert.equal(st.reserved, 0);
  r = await req(store, PAH.shelterId, PAH.requestId);
  assert.equal(r.status, 'CANCELLED');
  assert.equal(r.remaining, 0);
  assert.equal(r.committed, 0);

  // Nobody can claim against or edit a cancelled request.
  const late = await service.claim(aarav, claimInput({ qty: 3 }));
  assert.equal(late.ok, false);
  await assert.rejects(() => service.editRequest(anjali, PAH.shelterId, PAH.requestId, { qtyNeeded: 5 }), /cancelled/i);
});

test('cancelling a request that a volunteer already collected turns the goods into surplus they carry', async () => {
  const { store, service, user } = await setup();
  const aarav = user('vol_aarav');
  const anjali = user('sh_anjali');
  const out = await service.claim(aarav, claimInput({ qty: 10 }));
  assert.ok(out.ok);
  const originalId = (out as any).claim.claimId;
  await service.collect(aarav, originalId);

  const cancel = await service.cancelRequest(anjali, PAH.shelterId, PAH.requestId);
  assert.equal(cancel.surplusClaimIds.length, 1);
  const all = await claims(store);
  const original = all.find((c) => c.claimId === originalId)!;
  const surplus = all.find((c) => c.claimId === cancel.surplusClaimIds[0])!;
  assert.equal(original.status, 'RELEASED');
  assert.equal(surplus.status, 'COLLECTED');
  assert.equal(surplus.surplus, 10);
  assert.equal(surplus.qtyForRequest, 0);

  // Kashmere Gate only needs 6, so all 10 cannot be dropped there in one go.
  await assert.rejects(() => service.reroute(aarav, surplus.claimId, KASH.shelterId, KASH.requestId), /only still needs 6/i);
});

test('raising a fulfilled request reopens it', async () => {
  const { service, user } = await setup();
  const aarav = user('vol_aarav');
  const anjali = user('sh_anjali');
  const out = await service.claim(aarav, claimInput({ qty: 10 }));
  assert.ok(out.ok);
  const id = (out as any).claim.claimId;
  await service.collect(aarav, id);
  await service.deliver(aarav, id);
  await assert.rejects(
    () => service.editRequest(anjali, PAH.shelterId, PAH.requestId, { qtyNeeded: 9 }),
    /already delivered/i,
  );
  const res = await service.editRequest(anjali, PAH.shelterId, PAH.requestId, { qtyNeeded: 12 });
  assert.equal(res.request.status, 'OPEN');
  assert.equal(res.request.remaining, 2);
  assert.equal(res.request.delivered, 10);
});

test('keeper logs new stock; keepers cannot log at another point', async () => {
  const { store, service, user } = await setup();
  const meera = user('keep_meera');
  const rohan = user('keep_rohan');

  await assert.rejects(() => service.addStock(rohan, { pointId: 'pt_nss', category: 'BLANKET', size: 'adult', qty: 5 }), /own collection point/i);
  await service.addStock(meera, { pointId: 'pt_nss', category: 'BLANKET', size: 'adult', qty: 3 });
  let st = await stock(store, 'pt_nss', 'BLANKET#adult');
  assert.equal(st.available, 15);

  await service.addStock(meera, { pointId: 'pt_nss', category: 'SOCKS', size: 'free', qty: 40 });
  st = await stock(store, 'pt_nss', 'SOCKS#free');
  assert.equal(st.available, 40);
  assert.equal(st.reserved, 0);
});

test('urgency score follows the visible weights and ranks the cold, urgent, big, old request first', async () => {
  const { service, user } = await setup();
  const board = await service.bootstrap(user('vol_aarav'));
  const open = board.requests.filter((r) => r.status === 'OPEN' && r.remaining > 0);
  assert.equal(open.length, 5);
  assert.equal(open[0].requestId, 'req_pah_blanket', 'urgent 10 blankets waiting 3h should rank first');
  for (const r of open) {
    assert.equal(r.score, r.parts.cold + r.parts.gap + r.parts.wait + r.parts.urgent);
    assert.ok(r.score > 0 && r.score <= 100);
    assert.equal(r.parts.weatherSource, 'estimate');
  }
  const pah = open.find((r) => r.requestId === 'req_pah_blanket')!;
  assert.equal(pah.parts.urgent, 15);
  assert.equal(pah.parts.cold, Math.round(40 * ((20 - 5) / 20))); // 30
  assert.equal(pah.parts.gap, Math.round(25 * (10 / 20))); // 13 (rounded)
  // sorted descending
  for (let i = 1; i < open.length; i++) assert.ok(open[i - 1].score >= open[i].score);
});

test('live location: only the carrying volunteer shares it; only they and the receiving shelter can see it', async () => {
  const { service, user } = await setup();
  const aarav = user('vol_aarav');
  const aarti = user('vol_aarti');
  const anjali = user('sh_anjali'); // Paharganj Night Shelter (the receiver)
  const farah = user('sh_farah'); // a different shelter
  const out = await service.claim(aarav, claimInput({ qty: 10 }));
  assert.ok(out.ok);
  const claimId = (out as any).claim.claimId;
  await service.collect(aarav, claimId);

  // Only the carrying volunteer can post; nobody else.
  await assert.rejects(() => service.updateLocation(aarti, claimId, { sharing: true, lat: 28.65, lng: 77.21, accuracyM: 10 }), /carrying this pickup/i);
  await assert.rejects(() => service.updateLocation(anjali, claimId, { sharing: true, lat: 28.65, lng: 77.21, accuracyM: 10 }), /carrying this pickup/i);
  // Coordinates are validated.
  await assert.rejects(() => service.updateLocation(aarav, claimId, { sharing: true, lat: 999, lng: 77.21, accuracyM: 10 }), /valid latitude/i);

  const shared = await service.updateLocation(aarav, claimId, { sharing: true, lat: 28.65012, lng: 77.21123, accuracyM: 14.6 });
  assert.equal(shared.volunteerLat, 28.65012);
  assert.equal(shared.volunteerLng, 77.21123);
  assert.equal(shared.locationAccuracyM, 15);
  assert.ok(shared.locationAt && shared.locationAt > 0);

  const claimOf = async (u: UserRow) => (await service.bootstrap(u)).claims.find((c) => c.claimId === claimId)!;
  const own = await claimOf(aarav);
  assert.equal(own.volunteerLat, 28.65012, 'the volunteer sees their own fix');
  assert.equal((await claimOf(anjali)).volunteerLng, 77.21123, 'the receiving shelter sees the live fix');
  assert.equal((await claimOf(farah)).volunteerLat, undefined, 'another shelter must not see the location');
  assert.equal((await claimOf(aarti)).volunteerLat, undefined, 'another volunteer must not see the location');
  assert.equal((await claimOf(user('org_nisha'))).volunteerLat, undefined, 'the organiser overview does not expose location');
  // High-frequency pings are not activity-feed noise.
  const activity = (await service.bootstrap(aarav)).activity;
  assert.ok(activity.every((e) => e.change !== 'LOCATION'));

  // Stopping clears it for the shelter too.
  const stopped = await service.updateLocation(aarav, claimId, { sharing: false });
  assert.equal(stopped.volunteerLat, undefined);
  assert.equal(stopped.locationAt, undefined);
  assert.equal((await claimOf(anjali)).volunteerLat, undefined);

  // Delivering clears it and closes sharing for good.
  await service.updateLocation(aarav, claimId, { sharing: true, lat: 28.65, lng: 77.21, accuracyM: 10 });
  const delivered = await service.deliver(aarav, claimId);
  assert.equal(delivered.volunteerLat, undefined);
  assert.equal(delivered.locationAt, undefined);
  await assert.rejects(() => service.updateLocation(aarav, claimId, { sharing: true, lat: 28.65, lng: 77.21, accuracyM: 10 }), /active/i);
});
