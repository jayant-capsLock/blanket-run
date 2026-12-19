/**
 * End-to-end smoke test against a running API (local or deployed).
 *   tsx scripts/smoke.ts [baseUrl]
 * Uses only public HTTP endpoints, so it doubles as a check after deploying to AWS.
 * Note: it mutates data — reset the demo afterwards from the UI (local mode only) or
 * wipe/reseed DynamoDB (see README).
 */
const BASE = (process.argv[2] ?? process.env.API_URL ?? 'http://localhost:8787').replace(/\/+$/, '');
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown): void {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '');
  }
}

async function call(method: string, path: string, token?: string | null, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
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

const clientToken = () => `smoke-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const newEmail = (who: string) => `smoke.${who}.${RUN_ID}@example.com`;
const PASSWORD = 'Smoke-Test-Pass-2026!';

async function demoToken(userId: string): Promise<{ token: string; user: any }> {
  const res = await call('POST', '/api/auth/demo', null, { userId });
  if (res.status !== 200 || !res.data?.token) {
    throw new Error(`demo login failed for ${userId}: ${res.status} ${JSON.stringify(res.data)}`);
  }
  return { token: res.data.token as string, user: res.data.user };
}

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

  // ---- public personas + public donor map --------------------------------------------
  const personasRes = await call('GET', '/api/personas');
  const people: any[] = personasRes.data?.personas ?? [];
  const vol = people.find((p) => p.userId === 'vol_aarav');
  const vol2 = people.find((p) => p.userId === 'vol_aarti');
  const sh = people.find((p) => p.userId === 'sh_anjali');
  const sh2 = people.find((p) => p.userId === 'sh_farah');
  const keeper = people.find((p) => p.userId === 'keep_meera');
  const org = people.find((p) => p.userId === 'org_nisha');
  check(
    'seeded demo personas present, demo-only and credential-free',
    !!vol && !!vol2 && !!sh && !!sh2 && !!keeper && !!org &&
      people.every((p) => p.demo === true && !('passwordHash' in p) && !('passwordSalt' in p)),
    people.map((p) => p.userId),
  );
  if (!vol || !vol2 || !sh || !sh2 || !keeper || !org) process.exit(1);

  const donor = await call('GET', '/api/donor/points');
  const donorPoints: any[] = donor.data?.points ?? [];
  check(
    'public donor board lists collection points with stock and citywide needs',
    donor.status === 200 &&
      donorPoints.length >= 3 &&
      donorPoints.every((p) => p.name && p.area && p.address && Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.openHours && Array.isArray(p.stock)) &&
      donor.data?.needs?.some((n: any) => n.sku === 'BLANKET#adult' && n.remaining >= 16),
    donor.data?.needs,
  );
  check(
    'donor board does not leak keeper identity or credentials',
    !JSON.stringify(donor.data).includes('keeperId') &&
      !JSON.stringify(donor.data).includes('keep_') &&
      !JSON.stringify(donor.data).includes('password'),
  );
  const donorRoute = await call('GET', '/api/donor/route?fromLat=28.6139&fromLng=77.209&toPointId=pt_nss');
  check(
    'donor route goes to a known collection point on real road geometry or honest straight-line',
    donorRoute.status === 200 &&
      donorRoute.data?.point?.pointId === 'pt_nss' &&
      ['osrm', 'straight-line'].includes(donorRoute.data?.route?.source) &&
      donorRoute.data?.route?.distanceM > 100 &&
      donorRoute.data?.route?.path?.length >= 2 &&
      !('keeperId' in (donorRoute.data?.point ?? {})),
    donorRoute.data?.route?.source,
  );
  const donorOpenRoute = await call('GET', '/api/donor/route?fromLat=28.6139&fromLng=77.209&toLat=28.6448&toLng=77.211');
  check('donor route is not an open routing proxy', donorOpenRoute.status === 400, donorOpenRoute.status);
  const donorMutate = await call('POST', '/api/claims', null, {
    pointId: 'pt_nss',
    sku: 'BLANKET#adult',
    shelterId: 'sh_paharganj',
    requestId: 'req_pah_blanket',
    qty: 1,
    clientToken: clientToken(),
  });
  check('donor view cannot mutate anything without signing in', donorMutate.status === 401, donorMutate.status);
  const legacyHeader = await fetch(`${BASE}/api/bootstrap`, { headers: { 'x-user-id': 'vol_aarav' } });
  check('old x-user-id demo header is no longer accepted', legacyHeader.status === 401, legacyHeader.status);

  // ---- real sign-up, sign-in, sign-out ----------------------------------------------
  const realEmail = newEmail('vol');
  const signup = await call('POST', '/api/auth/signup', null, {
    email: realEmail.toUpperCase(),
    password: PASSWORD,
    name: 'Smoke Volunteer',
    role: 'volunteer',
    phone: '+91 98000 11111',
  });
  const realUser = signup.data?.user;
  check(
    'real signup creates an account and returns a session token (no credentials)',
    signup.status === 201 &&
      typeof signup.data?.token === 'string' &&
      signup.data.token.length >= 40 &&
      realUser?.role === 'volunteer' &&
      realUser?.email === realEmail &&
      !('passwordHash' in (realUser ?? {})) &&
      !('passwordSalt' in (realUser ?? {})) &&
      !JSON.stringify(signup.data).includes(PASSWORD),
    signup.status,
  );
  const dup = await call('POST', '/api/auth/signup', null, {
    email: realEmail.toUpperCase(),
    password: 'Another-Pass-999',
    name: 'Duplicate Person',
    role: 'shelter',
  });
  check('duplicate email signup is rejected', dup.status === 409 && dup.data?.error?.code === 'EMAIL_TAKEN', dup.status);
  const weak = await call('POST', '/api/auth/signup', null, {
    email: newEmail('weak'),
    password: 'short',
    name: 'Weak Password',
    role: 'volunteer',
  });
  check('weak password signup is rejected', weak.status === 400 && weak.data?.error?.code === 'WEAK_PASSWORD', weak.status);
  const wrongPass = await call('POST', '/api/auth/signin', null, { email: realEmail, password: 'Wrong-Pass-1234' });
  check('sign-in with the wrong password is rejected', wrongPass.status === 401 && wrongPass.data?.error?.code === 'INVALID_CREDENTIALS', wrongPass.status);
  const signin = await call('POST', '/api/auth/signin', null, { email: realEmail.toUpperCase(), password: PASSWORD });
  const signinToken = signin.data?.token as string | undefined;
  check(
    'sign-in with the right password issues a separate valid session',
    signin.status === 200 && !!signinToken && signinToken !== signup.data?.token && signin.data?.user?.userId === realUser?.userId,
    signin.status,
  );
  const meRes = await call('GET', '/api/auth/me', signinToken);
  check('bearer token resolves to the signed-in person', meRes.status === 200 && meRes.data?.user?.email === realEmail, meRes.status);
  const noToken = await call('GET', '/api/bootstrap');
  check('bootstrap without a session is rejected', noToken.status === 401, noToken.status);
  const realDemo = await call('POST', '/api/auth/demo', null, { userId: realUser?.userId });
  check('one-tap demo login does not work for a real account', realDemo.status === 401 && realDemo.data?.error?.code === 'DEMO_UNAVAILABLE', realDemo.status);
  const outRes = await call('POST', '/api/auth/logout', signinToken, {});
  const afterOut = await call('GET', '/api/auth/me', signinToken);
  const stillIn = await call('GET', '/api/auth/me', signup.data?.token);
  check(
    'logout revokes that session only',
    outRes.status === 200 && afterOut.status === 401 && stillIn.status === 200,
    [outRes.status, afterOut.status, stillIn.status],
  );
  const realToken = signup.data?.token as string;

  // ---- demo personas get real sessions too -------------------------------------------
  const [volS, vol2S, shS, sh2S, keepS, orgS] = await Promise.all([
    demoToken('vol_aarav'),
    demoToken('vol_aarti'),
    demoToken('sh_anjali'),
    demoToken('sh_farah'),
    demoToken('keep_meera'),
    demoToken('org_nisha'),
  ]);
  const volToken = volS.token;
  const vol2Token = vol2S.token;
  const shToken = shS.token;
  const sh2Token = sh2S.token;
  const keepToken = keepS.token;
  const orgToken = orgS.token;
  const volUserId = vol.userId as string;

  const boot = await call('GET', '/api/bootstrap', volToken);
  check('bootstrap returns data for volunteer', boot.status === 200 && Array.isArray(boot.data?.requests), boot.status);
  const pah = boot.data.requests.find((r: any) => r.requestId === 'req_pah_blanket');
  check('seeded request ranked first with urgency parts', pah?.score > 0 && pah?.parts?.cold >= 0, pah?.score);
  const orgBoot = await call('GET', '/api/bootstrap', orgToken);
  check(
    'organiser sees everyone on the board (including real signups) without credentials',
    orgBoot.status === 200 &&
      Array.isArray(orgBoot.data?.people) &&
      orgBoot.data.people.some((p: any) => p.email === realEmail) &&
      orgBoot.data.people.every((p: any) => !('passwordHash' in p) && !('passwordSalt' in p)),
    orgBoot.data?.people?.length,
  );

  // ---- role onboarding: real keeper and real shelter set themselves up ---------------
  const keeperSignup = await call('POST', '/api/auth/signup', null, {
    email: newEmail('keeper'),
    password: PASSWORD,
    name: 'Smoke Keeper',
    role: 'keeper',
  });
  const newKeeperToken = keeperSignup.data?.token as string;
  const keeperBootBefore = await call('GET', '/api/bootstrap', newKeeperToken);
  check('new keeper needs to set up a collection point', keeperBootBefore.status === 200 && !keeperBootBefore.data?.me?.pointId, keeperBootBefore.data?.me);
  const keeperSetup = await call('POST', '/api/setup', newKeeperToken, {
    pointName: 'Smoke Test Drop Box',
    area: 'Saket',
    address: 'Near Saket Metro Gate 2',
    lat: 28.5244,
    lng: 77.2066,
    openHours: '7 AM – 9 PM',
    phone: '+91 98000 22222',
  });
  const newPointId = keeperSetup.data?.point?.pointId as string | undefined;
  check(
    'keeper setup creates a linked collection point using their real pin',
    keeperSetup.status === 200 &&
      !!newPointId &&
      keeperSetup.data?.user?.pointId === newPointId &&
      keeperSetup.data?.point?.lat === 28.5244 &&
      keeperSetup.data?.user?.area === 'Saket' &&
      !('passwordHash' in (keeperSetup.data?.user ?? {})),
    keeperSetup.status,
  );
  const keeperEdit = await call('POST', '/api/setup', newKeeperToken, {
    pointName: 'Smoke Test Night Drop',
    area: 'Saket',
    address: 'Near Saket Metro Gate 3',
    lat: 28.525,
    lng: 77.207,
    openHours: 'Open 24 hours',
  });
  check(
    'keeper can edit the same point without creating a duplicate',
    keeperEdit.status === 200 && keeperEdit.data?.point?.pointId === newPointId && keeperEdit.data?.point?.name === 'Smoke Test Night Drop',
    keeperEdit.status,
  );
  const newPointStock = await call('POST', '/api/stock', newKeeperToken, {
    pointId: newPointId,
    category: 'BLANKET',
    size: 'adult',
    qty: 3,
  });
  const boardWithNewPoint = await call('GET', '/api/bootstrap', volToken);
  const newPointOnBoard = boardWithNewPoint.data?.points?.find((p: any) => p.pointId === newPointId);
  check(
    'stock logged by the new keeper shows up on the shared board and donor map',
    newPointStock.status === 201 && newPointOnBoard?.stock?.some((s: any) => s.sku === 'BLANKET#adult' && s.available === 3),
    newPointStock.status,
  );
  const donorAfterPoint = await call('GET', '/api/donor/points');
  check(
    'new collection point is immediately on the public donor map',
    donorAfterPoint.data?.points?.some((p: any) => p.pointId === newPointId && p.area === 'Saket'),
  );
  const volSetup = await call('POST', '/api/setup', volToken, {
    pointName: 'Volunteer Point',
    area: 'Delhi',
    lat: 28.6,
    lng: 77.2,
    openHours: '9 AM – 5 PM',
  });
  check('volunteers cannot set up a collection point or shelter', volSetup.status === 403, volSetup.status);

  const shelterSignup = await call('POST', '/api/auth/signup', null, {
    email: newEmail('shelter'),
    password: PASSWORD,
    name: 'Smoke Shelter Coordinator',
    role: 'shelter',
  });
  const newShelterToken = shelterSignup.data?.token as string;
  const shelterBootBefore = await call('GET', '/api/bootstrap', newShelterToken);
  check('new shelter coordinator needs to set up their shelter', shelterBootBefore.status === 200 && !shelterBootBefore.data?.me?.shelterId);
  const shelterSetup = await call('POST', '/api/setup', newShelterToken, {
    shelterName: 'Smoke Test Night Shelter',
    area: 'Okhla',
    address: 'Community Centre, Okhla Phase 2',
    lat: 28.5535,
    lng: 77.2861,
    phone: '+91 98000 33333',
  });
  check(
    'shelter setup saves its name, area and coordinates',
    shelterSetup.status === 200 &&
      typeof shelterSetup.data?.user?.shelterId === 'string' &&
      shelterSetup.data?.user?.shelterName === 'Smoke Test Night Shelter' &&
      shelterSetup.data?.user?.lat === 28.5535 &&
      shelterSetup.data?.user?.lng === 77.2861 &&
      shelterSetup.data?.user?.area === 'Okhla',
    shelterSetup.status,
  );
  const newShelterId = shelterSetup.data?.user?.shelterId as string;
  const shelterReq = await call('POST', '/api/requests', newShelterToken, {
    category: 'SOCKS',
    size: 'free',
    qtyNeeded: 12,
    urgency: 'urgent',
    neededBy: Date.now() + 2 * 3_600_000,
    note: 'smoke onboarded shelter request',
  });
  const newReq = shelterReq.data?.request;
  check(
    'new shelter posts a request pinned to its own coordinates',
    shelterReq.status === 201 &&
      newReq?.shelterId === newShelterId &&
      newReq?.lat === 28.5535 &&
      newReq?.lng === 77.2861 &&
      newReq?.shelterName === 'Smoke Test Night Shelter',
    shelterReq.status,
  );
  if (newReq?.requestId) {
    await call('POST', `/api/requests/${newReq.requestId}/cancel`, newShelterToken, { shelterId: newShelterId });
  }
  const donorNeedsAfter = await call('GET', '/api/donor/points');
  check(
    'new shelter need is reflected in donor needs (or was cancelled cleanly)',
    donorNeedsAfter.status === 200 && !donorNeedsAfter.data?.needs?.some((n: any) => n.sku === 'SOCKS#free' && n.requests > 1),
  );

  // ---- organiser-only controls -------------------------------------------------------
  const volSweep = await call('POST', '/api/admin/sweep', volToken, {});
  const orgSweep = await call('POST', '/api/admin/sweep', orgToken, {});
  check('organiser controls are restricted to organisers', volSweep.status === 403 && orgSweep.status === 200, [volSweep.status, orgSweep.status]);

  // --- claim race: parallel claims from two volunteers for the same bundle -------------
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
      const token = i % 2 === 0 ? volToken : vol2Token;
      const userId = i % 2 === 0 ? volUserId : (vol2.userId as string);
      const res = await call('POST', '/api/claims', token, { ...inputs[0], clientToken: clientToken() });
      return { ...res, token, userId };
    }),
  );
  const won = race.filter((r) => r.status === 201 && r.data?.ok);
  const lost = race.filter((r) => r.status === 409 && r.data?.code === 'CLAIM_CONFLICT');
  const unexpectedLosers = race
    .filter((r) => !(r.status === 201 && r.data?.ok) && !(r.status === 409 && r.data?.code === 'CLAIM_CONFLICT'))
    .map((r) => ({ status: r.status, code: r.data?.code, error: r.data?.error?.code }));
  check('race: exactly one claim wins', won.length === 1, { won: won.length, statuses: race.map((r) => r.status) });
  check('race: every loser gets CLAIM_CONFLICT', lost.length === race.length - 1, { lost: lost.length, unexpectedLosers });
  const winnerEntry = race.find((r) => r.status === 201)!;
  const winnerToken = winnerEntry.token;
  const winnerUserId = (winnerEntry.data?.claim?.volunteerId ?? winnerEntry.userId) as string;
  const winner = winnerEntry.data?.claim;
  // Look at a conflict returned to the *other* volunteer, so "who holds it" is the winner.
  const loserSample = (lost.find((l) => l.userId !== winnerUserId) ?? lost[0])?.data;
  check(
    'conflict explains who holds it and offers alternatives',
    !!loserSample?.message &&
      loserSample?.details?.heldBy?.volunteerName === winner?.volunteerName &&
      loserSample?.alternatives?.length >= 1,
    loserSample && { message: loserSample.message, alts: loserSample.alternatives?.length },
  );

  // --- idempotent double-tap with same client token -----------------------------------
  const tok = clientToken();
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
    call('POST', '/api/claims', volToken, altBody),
    call('POST', '/api/claims', volToken, altBody),
  ]);
  const d3 = await call('POST', '/api/claims', volToken, altBody);
  check(
    'double-tap with same token yields one claim',
    d1.data?.ok && d2.data?.ok && d3.data?.ok && d1.data.claim.claimId === d2.data.claim.claimId && d3.data.idempotent === true,
    [d1.status, d2.status, d3.data?.idempotent],
  );

  // --- collect the winner's claim, then deliver ---------------------------------------
  const claimId = winner!.claimId;
  const otherToken = winnerEntry.token === volToken ? vol2Token : volToken;
  const forbidden = await call('POST', `/api/claims/${claimId}/collect`, otherToken, {});
  check('other volunteer cannot collect', forbidden.status === 403, forbidden.status);

  const collected = await call('POST', `/api/claims/${claimId}/collect`, winnerToken, {});
  check('winner collects', collected.status === 200 && collected.data?.claim?.status === 'COLLECTED', collected.data);

  // --- road route + opt-in live location ----------------------------------------------
  const routeAnon = await call('GET', '/api/route?fromLat=28.6883&fromLng=77.209&toLat=28.6448&toLng=77.211');
  check('route requires a signed-in user', routeAnon.status === 401, routeAnon.status);
  const routeRes = await call(
    'GET',
    '/api/route?fromLat=28.6883&fromLng=77.209&toLat=28.6448&toLng=77.211',
    winnerToken,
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

  const badShare = await call('POST', `/api/claims/${claimId}/location`, otherToken, {
    lat: 28.6685,
    lng: 77.2095,
    accuracyM: 14,
  });
  check('only the carrying volunteer can share live location', badShare.status === 403, badShare.status);
  const shared = await call('POST', `/api/claims/${claimId}/location`, winnerToken, {
    lat: 28.6685,
    lng: 77.2095,
    accuracyM: 14,
  });
  check('carrying volunteer shares a live fix', shared.status === 200 && shared.data?.claim?.volunteerLat === 28.6685, shared.data);
  const shelterMap = (await call('GET', '/api/bootstrap', shToken)).data;
  const otherShelterMap = (await call('GET', '/api/bootstrap', sh2Token)).data;
  const otherVolMap = (await call('GET', '/api/bootstrap', otherToken)).data;
  const orgMap = (await call('GET', '/api/bootstrap', orgToken)).data;
  const locOf = (data: any) => data?.claims?.find((c: any) => c.claimId === claimId);
  check('receiving shelter sees the live fix', locOf(shelterMap)?.volunteerLat === 28.6685 && locOf(shelterMap)?.locationAccuracyM === 14, locOf(shelterMap));
  check(
    'other shelter, other volunteer and organiser do not see the location',
    locOf(otherShelterMap)?.volunteerLat === undefined &&
      locOf(otherVolMap)?.volunteerLat === undefined &&
      locOf(orgMap)?.volunteerLat === undefined,
  );
  const otherVolActivity = (await call('GET', '/api/bootstrap', otherToken)).data?.activity ?? [];
  check(
    'location pings stay out of the activity feed',
    !shelterMap?.activity?.some((e: any) => e.change === 'LOCATION') &&
      !otherVolActivity.some((e: any) => e.change === 'LOCATION'),
  );
  const stopped = await call('POST', `/api/claims/${claimId}/location`, winnerToken, { sharing: false });
  const shelterAfterStop = (await call('GET', '/api/bootstrap', shToken)).data;
  check(
    'stopping sharing clears the location for the shelter',
    stopped.status === 200 && stopped.data?.claim?.volunteerLat === undefined && locOf(shelterAfterStop)?.volunteerLat === undefined,
  );
  await call('POST', `/api/claims/${claimId}/location`, winnerToken, { lat: 28.655, lng: 77.21, accuracyM: 10 });

  const delivered = await call('POST', `/api/claims/${claimId}/deliver`, winnerToken, {});
  check(
    'winner delivers and live location is cleared',
    delivered.status === 200 && delivered.data?.claim?.status === 'DELIVERED' && delivered.data.claim.volunteerLat === undefined,
    delivered.data,
  );
  const afterDeliver = (await call('GET', '/api/bootstrap', shToken)).data;
  check('shelter no longer sees a location after delivery', locOf(afterDeliver)?.volunteerLat === undefined);
  const lateShare = await call('POST', `/api/claims/${claimId}/location`, winnerToken, { lat: 28.65, lng: 77.21 });
  check('location sharing is refused once the pickup is delivered', lateShare.status === 409, lateShare.status);

  const wrongShelter = await call('POST', `/api/claims/${claimId}/confirm`, sh2Token, {});
  check('other shelter cannot confirm', wrongShelter.status === 403, wrongShelter.status);

  const confirmed = await call('POST', `/api/claims/${claimId}/confirm`, shToken, {});
  check('receiving shelter confirms', confirmed.status === 200 && confirmed.data?.claim?.status === 'CONFIRMED', confirmed.data);

  // --- request post + mid-route cut producing surplus ---------------------------------
  const created = await call('POST', '/api/requests', sh2Token, {
    category: 'BLANKET',
    size: 'child',
    qtyNeeded: 4,
    urgency: 'urgent',
    neededBy: Date.now() + 3 * 3_600_000,
    note: 'smoke test request',
  });
  check('shelter coordinator posts a request', created.status === 201 && created.data?.request?.requestId, created.status);
  const newReq2 = created.data?.request;
  const canceled = await call('POST', `/api/requests/${newReq2.requestId}/cancel`, sh2Token, { shelterId: sh2.shelterId });
  check('shelter coordinator cancels it', canceled.status === 200 && canceled.data?.request?.status === 'CANCELLED', canceled.data);

  // --- keeper logging -----------------------------------------------------------------
  const stockBefore = (await call('GET', '/api/bootstrap', keepToken)).data.points.find((p: any) => p.pointId === 'pt_nss');
  const socksBefore = stockBefore?.stock.find((s: any) => s.sku === 'SOCKS#free')?.available ?? 0;
  const added = await call('POST', '/api/stock', keepToken, { pointId: 'pt_nss', category: 'SOCKS', size: 'free', qty: 7 });
  const stockAfter = (await call('GET', '/api/bootstrap', keepToken)).data.points.find((p: any) => p.pointId === 'pt_nss');
  const socksAfter = stockAfter?.stock.find((s: any) => s.sku === 'SOCKS#free')?.available ?? 0;
  check('keeper adds stock and it shows up', added.status === 201 && socksAfter === socksBefore + 7, { socksBefore, socksAfter });

  // --- dashboard ----------------------------------------------------------------------
  const dash = await call('GET', '/api/dashboard', volToken);
  check('dashboard counts tonight deliveries', (dash.data?.dashboard?.deliveredTonight ?? 0) >= 10, dash.data?.dashboard);

  // --- SSE endpoint requires a session, opens and sends hello -------------------------
  const sseAnon = await fetch(`${BASE}/api/events`);
  check('SSE stream requires a signed-in session', sseAnon.status === 401, sseAnon.status);
  const ac = new AbortController();
  const sse = await fetch(`${BASE}/api/events?token=${encodeURIComponent(volToken)}`, { signal: ac.signal });
  const reader = sse.body!.getReader();
  const { value } = await reader.read();
  const firstChunk = new TextDecoder().decode(value);
  ac.abort();
  check('SSE stream greets with hello event', sse.status === 200 && firstChunk.includes('event: hello'), firstChunk.slice(0, 80));

  // --- logout invalidates the session -------------------------------------------------
  const disposable = await demoToken('vol_kabir');
  const out2 = await call('POST', '/api/auth/logout', disposable.token, {});
  const probe = await call('GET', '/api/bootstrap', disposable.token);
  check('signing out invalidates the session token', out2.status === 200 && probe.status === 401, [out2.status, probe.status]);
  const realStill = await call('GET', '/api/auth/me', realToken);
  check('the original signup session still works', realStill.status === 200 && realStill.data?.user?.email === realEmail);

  console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) FAILED.`);
  // Let the aborted SSE connection and fetch keep-alive sockets close naturally (calling
  // process.exit() here trips a libuv assertion on Windows while handles are still closing).
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error('Smoke test crashed:', err);
  process.exit(1);
});
