/**
 * End-to-end smoke test against a running API (local or deployed).
 *   tsx scripts/smoke.ts [baseUrl]
 * Uses only public HTTP endpoints, so it doubles as a check after deploying to AWS.
 * Note: it mutates data — reset the demo afterwards from the UI (local mode only).
 */
const BASE = (process.argv[2] ?? process.env.API_URL ?? 'http://localhost:8787').replace(/\/+$/, '');

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown): void {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '');
  }
}

async function call(method: string, path: string, userId?: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(userId ? { 'x-user-id': userId } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* ignore */
  }
  return { status: res.status, data };
}

const token = () => `smoke-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

async function main() {
  console.log(`Smoke testing ${BASE}`);

  const health = await call('GET', '/api/health');
  check('health responds ok', health.status === 200 && health.data?.ok === true, health.data);

  const pageRes = await fetch(`${BASE}/`);
  const pageHtml = await pageRes.text();
  check(
    'web app root serves the HTML shell',
    pageRes.status === 200 && (pageRes.headers.get('content-type') ?? '').includes('text/html') && pageHtml.includes('<div id="root">'),
    pageRes.status,
  );

  const personas = await call('GET', '/api/personas');
  const people: any[] = personas.data?.personas ?? [];
  const vol = people.find((p) => p.userId === 'vol_aarav');
  const vol2 = people.find((p) => p.userId === 'vol_aarti');
  const sh = people.find((p) => p.userId === 'sh_anjali');
  const sh2 = people.find((p) => p.userId === 'sh_farah');
  const keeper = people.find((p) => p.userId === 'keep_meera');
  check('seeded personas present', !!vol && !!vol2 && !!sh && !!sh2 && !!keeper, people.map((p) => p.userId));
  if (!vol || !vol2 || !sh || !sh2 || !keeper) process.exit(1);

  const boot = await call('GET', '/api/bootstrap', vol.userId);
  check('bootstrap returns data for volunteer', boot.status === 200 && Array.isArray(boot.data?.requests), boot.status);
  const pah = boot.data.requests.find((r: any) => r.requestId === 'req_pah_blanket');
  check('seeded request ranked first with urgency parts', pah?.score > 0 && pah?.parts?.cold >= 0, pah?.score);

  // --- claim race: 12 parallel claims from two volunteers for the same bundle -------
  const inputs = [
    { pointId: 'pt_nss', sku: 'BLANKET#adult', shelterId: 'sh_paharganj', requestId: 'req_pah_blanket', qty: 10 },
  ];
  // New AWS accounts default to 10 concurrent Lambda executions. Keep the deployed race
  // small enough to leave room for any SSE stream still recycling (plus the scheduled
  // sweep), so Function URL 429s don't mask the conflict logic; the local run and the
  // 25-way domain test exercise a wider burst.
  const RACE_SIZE = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(BASE) ? 12 : 6;
  const race = await Promise.all(
    Array.from({ length: RACE_SIZE }, async (_, i) => {
      const userId = i % 2 === 0 ? vol.userId : vol2.userId;
      const res = await call('POST', '/api/claims', userId, { ...inputs[0], clientToken: token() });
      return { ...res, userId };
    }),
  );
  const won = race.filter((r) => r.status === 201 && r.data?.ok);
  const lost = race.filter((r) => r.status === 409 && r.data?.code === 'CLAIM_CONFLICT');
  const unexpectedLosers = race
    .filter((r) => !(r.status === 201 && r.data?.ok) && !(r.status === 409 && r.data?.code === 'CLAIM_CONFLICT'))
    .map((r) => ({ status: r.status, code: r.data?.code, error: r.data?.error?.code }));
  check('race: exactly one claim wins', won.length === 1, { won: won.length, statuses: race.map((r) => r.status) });
  check('race: every loser gets CLAIM_CONFLICT', lost.length === race.length - 1, { lost: lost.length, unexpectedLosers });
  const winnerUserId = (won[0]?.data?.claim?.volunteerId ?? won[0]?.userId ?? vol.userId) as string;
  const winner = race.find((r) => r.status === 201)?.data?.claim;
  // Look at a conflict returned to the *other* volunteer, so "who holds it" is the winner.
  const loserSample = (lost.find((l) => l.userId !== winnerUserId) ?? lost[0])?.data;
  check(
    'conflict explains who holds it and offers alternatives',
    !!loserSample?.message && loserSample?.details?.heldBy?.volunteerName === winner?.volunteerName && loserSample?.alternatives?.length >= 1,
    loserSample && { message: loserSample.message, alts: loserSample.alternatives?.length },
  );

  // --- idempotent double-tap with same client token ---------------------------------
  const tok = token();
  const alt = loserSample.alternatives[0];
  const altBody = {
    pointId: alt.point.pointId,
    sku: alt.sku,
    shelterId: alt.request.shelterId,
    requestId: alt.request.requestId,
    qty: alt.qty,
    clientToken: tok,
  };
  const [d1, d2] = await Promise.all([
    call('POST', '/api/claims', vol.userId, altBody),
    call('POST', '/api/claims', vol.userId, altBody),
  ]);
  const d3 = await call('POST', '/api/claims', vol.userId, altBody);
  check(
    'double-tap with same token yields one claim',
    d1.data?.ok && d2.data?.ok && d3.data?.ok && d1.data.claim.claimId === d2.data.claim.claimId && d3.data.idempotent === true,
    [d1.status, d2.status, d3.data?.idempotent],
  );

  // --- collect the winner's claim, then deliver -------------------------------------
  const claimId = winner!.claimId;
  const forbidden = await call('POST', `/api/claims/${claimId}/collect`, winnerUserId === vol.userId ? vol2.userId : vol.userId, {});
  check('other volunteer cannot collect', forbidden.status === 403, forbidden.status);

  const collected = await call('POST', `/api/claims/${claimId}/collect`, winnerUserId, {});
  check('winner collects', collected.status === 200 && collected.data?.claim?.status === 'COLLECTED', collected.data);

  // --- road route + opt-in live location ---------------------------------------------
  const routeAnon = await call('GET', '/api/route?fromLat=28.6883&fromLng=77.209&toLat=28.6448&toLng=77.211');
  check('route requires a signed-in user', routeAnon.status === 401, routeAnon.status);
  const routeRes = await call(
    'GET',
    '/api/route?fromLat=28.6883&fromLng=77.209&toLat=28.6448&toLng=77.211',
    winnerUserId,
  );
  const road = routeRes.data?.route;
  check(
    'route returns road geometry or an honest straight-line fallback',
    routeRes.status === 200 &&
      ['osrm', 'straight-line'].includes(road?.source) &&
      road?.distanceM > 1000 &&
      road?.durationS > 60 &&
      Array.isArray(road?.path) &&
      road.path.length >= 2,
    road && { source: road.source, distanceM: road.distanceM, points: road.path?.length },
  );

  const badShare = await call('POST', `/api/claims/${claimId}/location`, vol2.userId, {
    lat: 28.6685,
    lng: 77.2095,
    accuracyM: 14,
  });
  check('only the carrying volunteer can share live location', badShare.status === 403, badShare.status);
  const shared = await call('POST', `/api/claims/${claimId}/location`, winnerUserId, {
    lat: 28.6685,
    lng: 77.2095,
    accuracyM: 14,
  });
  check('carrying volunteer shares a live fix', shared.status === 200 && shared.data?.claim?.volunteerLat === 28.6685, shared.data);
  const shelterMap = (await call('GET', '/api/bootstrap', sh.userId)).data;
  const otherShelterMap = (await call('GET', '/api/bootstrap', sh2.userId)).data;
  const otherVolMap = (await call('GET', '/api/bootstrap', vol2.userId)).data;
  const orgMap = (await call('GET', '/api/bootstrap', 'org_nisha')).data;
  const locOf = (data: any) => data?.claims?.find((c: any) => c.claimId === claimId);
  check('receiving shelter sees the live fix', locOf(shelterMap)?.volunteerLat === 28.6685 && locOf(shelterMap)?.locationAccuracyM === 14, locOf(shelterMap));
  check(
    'other shelter, other volunteer and organiser do not see the location',
    locOf(otherShelterMap)?.volunteerLat === undefined &&
      locOf(otherVolMap)?.volunteerLat === undefined &&
      locOf(orgMap)?.volunteerLat === undefined,
  );
  const otherVolActivity = (await call('GET', '/api/bootstrap', vol2.userId)).data?.activity ?? [];
  check(
    'location pings stay out of the activity feed',
    !shelterMap?.activity?.some((e: any) => e.change === 'LOCATION') &&
      !otherVolActivity.some((e: any) => e.change === 'LOCATION'),
  );
  const stopped = await call('POST', `/api/claims/${claimId}/location`, winnerUserId, { sharing: false });
  const shelterAfterStop = (await call('GET', '/api/bootstrap', sh.userId)).data;
  check(
    'stopping sharing clears the location for the shelter',
    stopped.status === 200 && stopped.data?.claim?.volunteerLat === undefined && locOf(shelterAfterStop)?.volunteerLat === undefined,
  );
  await call('POST', `/api/claims/${claimId}/location`, winnerUserId, { lat: 28.655, lng: 77.21, accuracyM: 10 });

  const delivered = await call('POST', `/api/claims/${claimId}/deliver`, winnerUserId, {});
  check(
    'winner delivers and live location is cleared',
    delivered.status === 200 && delivered.data?.claim?.status === 'DELIVERED' && delivered.data.claim.volunteerLat === undefined,
    delivered.data,
  );
  const afterDeliver = (await call('GET', '/api/bootstrap', sh.userId)).data;
  check('shelter no longer sees a location after delivery', locOf(afterDeliver)?.volunteerLat === undefined);
  const lateShare = await call('POST', `/api/claims/${claimId}/location`, winnerUserId, { lat: 28.65, lng: 77.21 });
  check('location sharing is refused once the pickup is delivered', lateShare.status === 409, lateShare.status);

  const wrongShelter = await call('POST', `/api/claims/${claimId}/confirm`, sh2.userId, {});
  check('other shelter cannot confirm', wrongShelter.status === 403, wrongShelter.status);

  const confirmed = await call('POST', `/api/claims/${claimId}/confirm`, sh.userId, {});
  check('receiving shelter confirms', confirmed.status === 200 && confirmed.data?.claim?.status === 'CONFIRMED', confirmed.data);

  // --- request post + mid-route cut producing surplus -------------------------------
  const created = await call('POST', '/api/requests', sh2.userId, {
    category: 'BLANKET',
    size: 'child',
    qtyNeeded: 4,
    urgency: 'urgent',
    neededBy: Date.now() + 3 * 3_600_000,
    note: 'smoke test request',
  });
  check('shelter coordinator posts a request', created.status === 201 && created.data?.request?.requestId, created.status);
  const newReq = created.data?.request;
  const canceled = await call('POST', `/api/requests/${newReq.requestId}/cancel`, sh2.userId, { shelterId: sh2.shelterId });
  check('shelter coordinator cancels it', canceled.status === 200 && canceled.data?.request?.status === 'CANCELLED', canceled.data);

  // --- keeper logging ----------------------------------------------------------------
  const stockBefore = (await call('GET', '/api/bootstrap', keeper.userId)).data.points.find((p: any) => p.pointId === 'pt_nss');
  const socksBefore = stockBefore?.stock.find((s: any) => s.sku === 'SOCKS#free')?.available ?? 0;
  const added = await call('POST', '/api/stock', keeper.userId, { pointId: 'pt_nss', category: 'SOCKS', size: 'free', qty: 7 });
  const stockAfter = (await call('GET', '/api/bootstrap', keeper.userId)).data.points.find((p: any) => p.pointId === 'pt_nss');
  const socksAfter = stockAfter?.stock.find((s: any) => s.sku === 'SOCKS#free')?.available ?? 0;
  check('keeper adds stock and it shows up', added.status === 201 && socksAfter === socksBefore + 7, { socksBefore, socksAfter });

  // --- dashboard ---------------------------------------------------------------------
  const dash = await call('GET', '/api/dashboard', vol.userId);
  check('dashboard counts tonight deliveries', (dash.data?.dashboard?.deliveredTonight ?? 0) >= 10, dash.data?.dashboard);

  // --- SSE endpoint opens and sends hello ---------------------------------------------
  const ac = new AbortController();
  const sse = await fetch(`${BASE}/api/events`, { signal: ac.signal });
  const reader = sse.body!.getReader();
  const { value } = await reader.read();
  const firstChunk = new TextDecoder().decode(value);
  ac.abort();
  check('SSE stream greets with hello event', sse.status === 200 && firstChunk.includes('event: hello'), firstChunk.slice(0, 80));

  console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) FAILED.`);
  // Let the aborted SSE connection and fetch keep-alive sockets close naturally (calling
  // process.exit() here trips a libuv assertion on Windows while handles are still closing).
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error('Smoke test crashed:', err);
  process.exit(1);
});
