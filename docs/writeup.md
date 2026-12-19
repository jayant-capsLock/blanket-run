# Blanket Run — hackathon writeup

**WeMakeDevs × AWS Winter Hacks 2026** · Dec 17–20, 2026 · Team **hacking2thegate**

## The problem

Every winter, Delhi's night shelters put out calls for blankets and jackets, and every winter the response lives in scattered WhatsApp forwards. Three people act on the same night with no shared picture:

- a **donor** leaves four blankets at a community hall and nobody logs it — and has no idea where the nearest drop-off point is,
- a **shelter coordinator** needs ten adult blankets before 2 am and has no idea who is already on the way,
- **volunteers** both reply "I'll get it" and both walk to the same room with eight blankets in it.

The result is duplicated effort, wasted trips on the coldest nights, and no honest answer to "did the warmth actually arrive?"

## What it does

Blanket Run is a shared live board for one night's blanket run, with one source of truth for every role:

- **Real accounts and role setup.** Anyone can sign up or sign in with an email and password and choose how they want to help. Passwords are hashed with **scrypt** and a per-user random salt, verified with constant-time comparison, and never returned by the API. Sessions are opaque random tokens stored only as a SHA-256 hash in the DynamoDB **Sessions** table with a 30-day expiry; clients send `Authorization: Bearer <token>`. New **point keepers** set up their collection point (name, area, open hours, contact and a pin on a real street map) and new **shelter coordinators** set up their shelter before reaching their board; both can edit their place from the account sheet. Ten seeded **DEMO** personas remain available as one-tap demo sign-ins that still get a real session, clearly separated from real accounts; locally, resetting the demo night keeps real accounts signed in and their keeper points and stock intact.
- **Volunteers** (Pickups · My claims · Stock) see every open shelter request ranked by a transparent **cold-night urgency score** (weather, unmet gap, waiting time, shelter-flagged urgency), search and pick a donation point in a claim bottom sheet, and **claim** an exact quantity for 45 minutes. If two volunteers tap Claim at the same instant, exactly one wins; the other's sheet flips to *"the request moved while you were choosing"* and **See next closest pickup** opens a **conflict screen** (*Just taken*) that names who took it and shows the best alternative pickups ranked by usable quantity, urgency and distance. Each active pickup in **My claims** carries a **two-leg real street-map route** starting from the volunteer's real browser GPS position: before collection it routes **your location → collection point** (Step 1), and once **Mark collected** is tapped it switches to **your location → shelter** (Step 2). The claim sheet opens this **Route to the pickup point** sheet automatically right after claiming, and marking collected inside it flips the same sheet live to **Route to the shelter**. Both use a Leaflet + OpenStreetMap preview with the OSRM road route, road distance and estimated travel time, both stops, lease/pickup status, the next action, **Open in Google Maps** turn-by-turn directions, and an opt-in **Share live location** toggle (sharing the same GPS fixes with only the receiving shelter's Arrivals map; it clears on stop, delivery or leaving My claims). If browser location is not allowed yet the sheet shows an honest prompt with **Try again** rather than inventing a start point.
- **Shelter coordinators** (Requests · Arrivals · History) post what tonight needs, edit quantity or urgency as the night changes, cancel (hold-to-confirm so nobody cancels by accident), watch **Arrivals** map cards showing each pickup's road route and any live GPS dot a volunteer has opted to share (with distance away and last-update age), and **confirm receipt**. If a shelter cuts a request while a volunteer is already carrying the blankets, the carrier instantly sees a **surplus card**: attach the extra to another shelter with one tap, or return it to the point.
- **Point keepers** (Intake · Handovers · Stock) count donor drop-offs on steppers in Intake, save them to their own point's stock, see reserved pickups in Handovers, and see free vs. reserved stock in Stock.
- **Donors without an account.** **Donate without an account** opens a public page: citywide shelter needs aggregated by item, every collection point on a real OpenStreetMap street map, search and stock filters, and road directions. The donor either shares their browser location (real `navigator.geolocation`, always opt-in) or taps the map to place a starting pin; selecting a collection point draws the OSRM road route with distance/ETA and a Google Maps directions link, or a labelled straight-line estimate if routing is unavailable. No sign-up, no mutation, and the public endpoints never expose names, emails, phones or account data.
- **Organisers** (Overview · Shelters · Volunteers) get read-only **impact dashboards** for the whole night: units delivered tonight (confirmed by shelters), median claim → delivered time, unmet requests with urgency scores, the Claimed → Collected → Delivered → Confirmed pipeline, a live activity feed (including real account sign-ups, point setups and shelter updates), shelter-by-shelter need, and per-volunteer delivery counts. The organiser is the only role that sees the list of real accounts, and even then without credentials.
- **Everyone** sees the same live state: the top bar carries a live dot, changes stream in over SSE, and the account sheet switches between demo personas without a reload.

Every open tab updates live. Every state change is one DynamoDB transaction, so stock, the request's remaining need, the claim, and the audit event can never disagree.

### Small interactions that make it feel like an app

Built from hand-written CSS and small React primitives in `app/src/components/ui.tsx`, all disabled or shortened under `prefers-reduced-motion` and usable with touch, mouse and keyboard:

- **Squash toggle** for the donor stock filter; **tap pill glide** for auth tabs, role pickers and the bottom tab bar.
- **Hold to confirm** to cancel a shelter request or reset local demo data (Space/Enter works; releasing early cancels).
- **Liquid button** for the full-height fill and busy state on claim/collect/deliver/confirm-receipt/donor CTAs.
- **Button to progress** on sign-up, sign-in, setup save, post request, save stock and add stock.
- **Skeleton handoff** while boards and persona lists load; **origin-aware menu** for the account sheet, which grows from the role pill you tapped.


## How we built it

- **Frontend**: React 18 + Vite 6, hand-written CSS (no UI kit), light mobile-first UI in a 430 px column with a fixed bottom tab bar per role, sticky top bar, bottom sheets for claim/confirm actions, and a self-hosted Inter variable font. The account screen locks to one viewport (no page scroll; the two panes scroll internally only as a fallback on very short screens or while the keyboard is open) and slides horizontally between the Account pane (Sign in / Create account with a role picker + map-backed setup, and Donate without an account) and the Demo pane (a clearly-labelled one-tap demo grid grouped by role). The bearer token lives in `localStorage` (`blanketrun.token`) and is attached by `app/src/api.ts`; any 401 clears it and returns to the account screen. `EventSource` listens for `change` events with the token in the query string; a 30-second poll is the safety net.
- **Auth and onboarding**: `server/src/domain/auth.ts` uses Node's `crypto.scrypt` (64-byte key, 16-byte random salt) with `timingSafeEqual`; unknown emails and demo personas burn a dummy hash so timing doesn't reveal which accounts exist. Sign-up creates a `Users` row with `demo: false`; sign-in issues a 32-byte base64url token whose SHA-256 hash is the `Sessions` primary key (`expiresAt` + DynamoDB TTL). `POST /api/setup` creates/updates a keeper's `Point` and link (or a shelter's profile and pin) and logs an event; role checks reject volunteers trying to set up places. Demo login is available only when the target row has `demo: true`.
- **Real maps, routing and live location**: Leaflet draws OpenStreetMap raster tiles in the browser (with visible attribution and a clean pin/route/casing style); no maps API key or billing account is involved. Road geometry and ETA come from OSRM through our own `GET /api/route` (signed in) and `GET /api/donor/route` (public, known collection points only) proxies, cached per warm instance with a labelled straight-line fallback when OSRM times out. `app/src/route.ts` caches route promises, projects GPS fixes onto the road polyline, slices the travelled prefix, and wraps `navigator.geolocation.watchPosition`. That watcher runs while a volunteer has an active pickup so their own route always starts at their real current position (to the collection point first, then to the shelter after collection); the coordinates are sent to `/api/route` only for road geometry and are never attached to the claim unless they opt in. **Share live location** is a separate per-pickup switch: shared fixes are throttled (~7 s or ~35 m) and posted to the carrying volunteer's claim. The service attaches location fields only for the carrying volunteer and the matching shelter, strips them from every other persona's bootstrap, filters `LOCATION` rows out of the activity feed, and the claim update clears them on stop or delivery; shelters treat fixes older than two minutes as stale (*Last seen…*). Without a GPS fix, active legs show a **Try again** location prompt and completed maps follow the claim status only — never fake tracking. The public donor map uses the same tiles and OSRM contract; a denied location prompt falls back honestly to tapping the map.
- **Design process**: the first pass was a functional dark board; we rebuilt the interface around our own light mobile mockups (white cards, green accents, warm orange only for urgency/conflicts, stat tiles, steppers, pipeline and activity feed). The mockups also sketched photo intake and a live route map. Our first route map was a hand-drawn SVG projection of the seeded coordinates; we then replaced it with real OpenStreetMap street tiles, OSRM road geometry, opt-in live GPS and live dots on the shelter's Arrivals maps. Photo intake implies an upload backend, so Intake uses count steppers instead of a fake upload.
- **Backend**: TypeScript on Node, no web framework. A transport-neutral router (`server/src/http/router.ts`) is served by two thin adapters: a Node `http` server for local dev and an AWS Lambda handler (`server/src/lambda.ts`) for deployment.
- **Store abstraction** (`server/src/store.ts`): the domain layer writes `TxOp`s (conditional put / update / delete). `LocalStore` executes them in-process with DynamoDB's pre-state condition semantics for zero-setup demos and fast tests. `DynamoStore` compiles each `TxOp` into an item of one `TransactWriteItems` request.
- **Concurrency**: claim, collect, deliver, confirm, release, expiry, reroute, return, request edit/cancel, stock logging and setup are all single transactions with per-item conditions (e.g. `status = OPEN AND remaining >= qty`, `available >= qty`, `attribute_exists(claimId)`/`attribute_not_exists(claimId)`). Claim IDs are deterministic (`clm_` + first 24 hex of `sha256(clientToken)`) so retries and double-taps collapse into one claim; the same token is sent as DynamoDB's `ClientRequestToken`.
- **Urgency score**: `40 × cold + 25 × gap + 20 × wait + 15 × urgent`, each term a 0–1 clamp. Each pickup card's "why this rank?" expands to the live forecast low, hours waited, and each term's points.
- **Weather**: Open-Meteo (no API key), one-hour cache per ~1 km cell, labelled 5 °C estimate fallback when offline, shown as a "Forecast low / Estimated low" chip above the board.
- **Delivery reconciliation**: editing or cancelling a request releases, shrinks or converts held claims to surplus **inside the same transaction** as the request change. Events/SSE are for notification only — correctness never depends on them.

## Where AWS fits

The production stack (`infra/`) is one AWS CDK app:

| Service | How Blanket Run uses it |
| --- | --- |
| **Amazon DynamoDB** | Seven on-demand tables — `Points`, `Stock`, `Requests`, `Claims`, `Users`, `Sessions`, `Events`. Every mutation (including sign-up with its session, keeper point setup and shelter setup) is a single `TransactWriteItems`; counter updates compile to relative `SET n = if_not_exists(n, :zero) + :delta`; conditional failures return `ALL_OLD` so conflict responses can name who holds the bundle. `Sessions` uses a TTL attribute (`expiresAt`) and stores only token hashes. Opt-in live-location fixes are conditional updates on the active claim row (plus a `LOCATION` row in `Events` that wakes the SSE watcher without entering the activity feed). |
| **AWS Lambda** | One Node 22 (arm64) function runs the API, serves the built React app, proxies cached OSRM routing, handles scrypt sign-up/sign-in and streams live events. Bundled with esbuild so the zip is self-contained. |
| **Lambda Function URL (response streaming)** | Single origin for UI, API and SSE: no API Gateway, no CORS configuration, no separate static host. `streamifyResponse` lets `/api/events` hold an SSE connection; the handler watches the `Events` table, validates the session token, pushes a `change` event when another request writes a new row, and recycles each stream every 60 s (`EventSource` reconnects automatically) so idle/abandoned tabs don't pin Lambda concurrency. Ordinary outbound HTTPS reaches OSRM and Open-Meteo without a VPC. |
| **Amazon EventBridge** | A 1-minute schedule invokes the same Lambda to release expired 45-minute claim leases even when no one is using the app. |
| **AWS CDK** | Reproducible provisioning (`npm run deploy`), least-privilege table grants via `grantReadWriteData`, outputs for the app URL and health URL, and one-command teardown (`cdk destroy`). |

**Why not AppSync / DynamoDB Streams yet?** The product plan sketched Streams → Publish → AppSync for live updates. For the hackathon must-haves we chose SSE over a streamed Function URL plus an `Events` table because it delivers the same user-visible behaviour (sub-second refresh, no client SDK or auth wiring) with far fewer moving parts to get right in three days. DynamoDB Streams would be consumed by a tiny publisher Lambda to emit to AppSync/WebSocket if we needed multi-origin or server-to-client push beyond the browser. The `Events` table is already an append-only log, so that upgrade is additive.

## Verified against real DynamoDB — locally and on AWS

We did not stop at "it typechecks"; the same checks ran against local stores, DynamoDB Local earlier in the build, and the deployed stack:

1. 25 automated tests: 15 domain tests (25-way claim race, edit-vs-claim race, expiry-vs-collect race, live-location authorization/privacy/clearing), 2 `DynamoStore` transaction tests (retries a `TransactionConflict` cancellation, does not retry a real `ConditionalCheckFailed`) and 8 auth/onboarding/donor tests (scrypt hashes/salts never returned, duplicate email, weak password, wrong password, deterministic user id, hashed session row + logout revocation, demo-only one-tap login, keeper point create/edit, shelter setup, donor board privacy and aggregate needs, donor route limited to known points).
2. `server/scripts/smoke.ts` (59 public-HTTP checks) passes against the local Node server with `LocalStore` and against the deployed Lambda Function URL (`mode: "dynamo"`): served HTML shell, demo persona privacy, public donor board/route/no-mutation, Bearer session checks (old `x-user-id` rejected), real sign-up/sign-in/logout and session isolation, keeper and shelter setup, claim race, conflict payload, idempotency, authorization, `/api/route` geometry/fallback, live-location privacy and cleanup, stock, dashboard, and authenticated SSE hello.
3. The `DynamoStore` adapter was also exercised earlier in the build against **DynamoDB Local** via `STORE=dynamo` (real `TransactWriteItems`, conditions, relative updates and `ClientRequestToken`), and the bundled Lambda handler was tested behind a local Function URL + response-streaming shim pointed at DynamoDB Local, including the `Events`-table SSE watcher firing on a remote write and an EventBridge-shaped sweep invocation.
4. On the deployed stack, a keeper stock update emitted a `change` event on an open `/api/events` SSE connection within ~2 seconds, confirming live cross-client refresh through DynamoDB + Lambda response streaming. Real sign-up, role setup and the public donor map were also exercised on the deployed URL.

Use `npm run smoke -- https://<id>.lambda-url.<region>.on.aws` as the post-deploy check. The suite creates uniquely-named real test accounts and mutates demo data, so wipe/reseed the seven tables (or redeploy) for a pristine demo state.

## Challenges we ran into

- **DynamoDB transactions are not expressions on a request.** `TransactWriteItems` has no top-level `ConditionExpression` / `ExpressionAttributeNames` / `ExpressionAttributeValues`; every item carries its own maps, and an empty map is rejected. The compiler in `DynamoStore` builds per-item expression registries and only attaches maps that have entries.
- **Making the client-token idempotency survive more than the 10-minute `ClientRequestToken` window**: deterministic claim IDs from `sha256(clientToken)` plus an early idempotent return in the service.
- **Editing a request while a claim is in flight**, and turning the freed part into a surplus that a carrier can reroute to another request of the same SKU (or return to the point).
- **Conflicts that actually help**: a naive "pick the nearest point" alternative offered only 2 blankets because the nearest point had 2 left, while the next point had all 6 the other shelter needed. Alternatives now maximise usable quantity per request, then shortest distance, then urgency.
- **Auth that is real, not cosmetic**: hashing with scrypt + per-user salt, constant-time verify with a dummy hash for unknown/demo accounts, storing only SHA-256 of session tokens in DynamoDB with TTL, revoking one session without touching others, rejecting role-inappropriate setup, keeping credentials out of every API response, and making local demo reset carry real accounts, sessions and keeper stock across into the fresh seeded store.
- **One origin for UI, API and SSE auth**: Function URLs mean no CORS preflight for the UI, but `EventSource` cannot send headers, so the client passes `?token=` and both the Node and Lambda SSE handlers validate it like any Bearer token (401 JSON otherwise).
- **Live updates on Lambda**: instances don't share memory, so in-process broadcast only works locally. The Lambda SSE handler polls the `Events` table for new rows, sends a `retry: 1500` hint, and recycles each stream after 60 seconds so abandoned tabs can't pin the account's 10-execution concurrency limit; the browser's `EventSource` reconnects automatically. (Lambda bills a streamed response for its full duration even if the client disconnects, which is another reason to keep the stream window short.)
- **Concurrency under DynamoDB's transaction rules**: in a simultaneous claim burst, DynamoDB cancels some losing transactions with `TransactionConflict` rather than `ConditionalCheckFailed`; our first deployed smoke run returned 429/conflict inconsistencies. `DynamoStore` now retries retryable cancellation codes with jittered backoff so the retried loser hits the real conditional checks and gets the normal helpful conflict or idempotent result. On a fresh AWS account with a 10-execution concurrency limit, long-lived SSE streams left by aborted smoke tests also caused Function URL 429s; streams now recycle every 60 s with a `retry: 1500` hint, and the deployed smoke race stays under the quota.
- **Response-streaming prelude on a Function URL**: our handler called `HttpResponseStream.from(stream, {statusCode, headers}).end(body)`. On Node 22 the prelude is only emitted on the first `write()`, so `end(body)` skipped the status/header block and Function URL returned a bare **502 Bad Gateway** (while direct invokes looked fine). Switching to `write(body); end()` fixed it, and the smoke suite now checks both `/api/health` and the HTML shell against the deployed URL.
- **Local reproduction of the DynamoDB and Lambda paths** on a Windows laptop with no Docker daemon: DynamoDB Local as a standalone Java jar, plus a small Function URL shim for the Lambda bundle.
- **Live location that stays honest and private**: making sharing opt-in per pickup, accepting fixes only from the carrying volunteer while the claim is active, showing the fix only to that volunteer and the matching shelter (not other volunteers, shelters or the organiser), keeping pings out of the activity feed, and clearing coordinates on stop/deliver while showing stale fixes as *Last seen…*.
- **Real maps without a key or surprise bill**: OpenStreetMap tiles + Leaflet in the browser, an OSRM proxy with a warm-instance cache, timeout and labelled straight-line fallback, so the route sheet and the public donor map are real street maps when online and still truthful when routing is not.
- **Motion that respects people**: every spring, tilt, fill and skeleton is gated by `prefers-reduced-motion` in CSS and in the hooks, and hold/magnetic/tilt controls keep keyboard and touch equivalents.

## What we're proud of

- Real accounts with properly hashed passwords, hashed session tokens in DynamoDB and role-specific map setup — plus a no-signup donor map — wired end to end without faking any of it.
- A race that is actually safe under concurrency, with a loser experience that is more useful than a generic error.
- A transparent urgency score with no hidden model.
- One transaction per user action all the way down.
- The same domain code running on an in-memory store, real DynamoDB, and a streamed Lambda Function URL.

## What's next

From the plan's should-haves and stretch goals, deliberately left out to make the must-haves solid:

- Production identity hardening — email verification, password reset, MFA, sign-in rate limiting/lockout, or swapping the local scrypt + Sessions implementation for Cognito.
- Photo intake for donor drop-offs and delivery proof (S3 presigned uploads).
- WhatsApp share links for shelter requests and pickup details.
- In-app turn-by-turn navigation and background location (the route sheet opens Google Maps directions; live sharing runs only while the volunteer keeps My claims open).
- Offline map tiles or an AWS basemap such as Amazon Location Service (Leaflet + OpenStreetMap tiles + cached OSRM keep the demo keyless).
- Hindi and Bengali UI (`languagePref` already stored on users).
- A Strands-agent dispatcher that suggests where a surplus should go next.
- DynamoDB Streams → AppSync for multi-region or fan-out beyond SSE.

## AI tools used

- **OpenCode** (AI coding agent) — used throughout the build under the team's direction for scaffolding, implementing the React UI, TypeScript domain layer, DynamoDB adapter, auth/onboarding/donor endpoints, motion primitives, CDK stack, tests and documentation. All outputs were reviewed and run by the team (typecheck, 25 automated tests, 59-check HTTP smoke suite, deployed-stack checks, DynamoDB Local + Lambda shim runs).
- **Web search / AWS + map documentation** — used for desk research (hackathon rules and judging criteria, Lambda response streaming with Function URLs, DynamoDB `TransactWriteItems` specifics, Leaflet and OSRM public-server usage) and captured in `research/plan-review.md` and `research/blanket-run.md`.
- No AI-generated images, voices, music or video. Demo data (people, shelters, points) is simulated and hand-authored in `server/src/seed.ts`.

## Hackathon notes

- Built inside the WeMakeDevs × AWS Winter Hacks 2026 window (Dec 17–20, 2026); repository history matches.
- Demo personas and locations are simulated; real accounts people create in the app are stored with scrypt password hashes (never exported) and hashed session tokens. Map tiles and road routing are real external data (© OpenStreetMap contributors, OSRM) and live location is real browser GPS used to draw the volunteer's own route and shared with the receiving shelter only while the volunteer opts in for an active pickup. No real shelter, donor or volunteer data is included.
- Cost profile: seven on-demand DynamoDB tables, one 256 MB Lambda invoked on demand and once per minute by EventBridge, no always-on compute. `npm --prefix infra run destroy` removes everything.
