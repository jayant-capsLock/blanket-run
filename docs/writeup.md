# Blanket Run — hackathon writeup

**Event:** WeMakeDevs × AWS Winter Hacks 2026 · Dec 17–20, 2026  
**Team:** **hacking2thegate**  
**Repository:** https://github.com/jayant-capsLock/blanket-run  
**Demo video:** https://youtu.be/vXvnETiZIH8 · local file `video/blanket-run-demo.mp4` (2:55, 1920×1080, captioned; sidecar `video/blanket-run-demo.srt`)  
**Live demo:** https://lexdf2npkpw6f3fpf5diymqyiq0zrjgu.lambda-url.ap-south-1.on.aws/  
**Production stack:** React 18 + Vite 6 · AWS Lambda (Node 22, arm64) · Lambda Function URL (response streaming) · 7 Amazon DynamoDB tables · Amazon EventBridge · AWS CDK (`ap-south-1`)

> **One line:** Blanket Run is a shared live board for one night's blanket run — donors see where to drop off, shelters post what they need, and volunteers claim exact bundles conflict-safely, route to them on real streets, and get receipt confirmed before anything counts as impact.

## The problem

Every winter in Delhi, night shelters put out calls for blankets and jackets, and the response lives in scattered WhatsApp forwards. On one December night, three things happen at once with no shared picture:

- a **donor** leaves four blankets at a community hall and nobody logs it — and has no idea where the nearest drop-off point is,
- a **shelter coordinator** needs ten adult blankets before 2 am and can't see who is already bringing them,
- **two volunteers** both reply "I'll get it" and both walk to the same hostel room, where there are only eight blankets.

The result is duplicated trips on the coldest nights, stock counts that disagree with what is physically on the shelf, and no honest answer to "did the warmth actually arrive?"

Blanket Run gives all four roles — plus organisers and donors without accounts — **one live board** for the night. Every claim moves stock, the shelter's request and the audit trail **in the same DynamoDB transaction**, so a bundle can only be promised once.

## What it does

- **Donate without an account (public donor map).** A no-signup page shows citywide shelter needs aggregated by item, every collection point on a real OpenStreetMap street map, search and stock filters, and road directions. A donor either shares their real browser location (opt-in) or taps the map to set a starting pin. Selecting a collection point draws the cached OSRM road route with distance and ETA, a Google Maps directions link, or a clearly labelled straight-line estimate if routing is unavailable. The public endpoints perform no mutations and never return names, emails, phones or account data.
- **Volunteers (Pickups → My claims → Stock).** Open shelter requests are ranked by a transparent **cold-night urgency score** and can be searched and filtered. A volunteer opens a collection point in a bottom sheet and claims an exact quantity for **45 minutes**. If two volunteers tap Claim at the same instant, **exactly one wins**; the loser's sheet flips to *"the request moved while you were choosing"* and **See next closest pickup** opens a conflict screen (*Just taken*) naming who holds the bundle and offering alternatives ranked by **usable quantity, urgency and distance** (pickup points must be within 100 km of the shelter). Retried taps with the same client token collapse to one idempotent claim.
- **Two-leg real street routes with opt-in live location.** Each active pickup in **My claims** starts from the volunteer's real browser GPS position: before collection it routes **your location → collection point** (Step 1), and after **Mark collected** the same sheet flips live to **your location → shelter** (Step 2). Both use Leaflet + OpenStreetMap tiles, the OSRM road geometry, road distance and ETA, both stops, lease/pickup status, the next action, and an **Open in Google Maps** turn-by-turn link. An opt-in **Share live location** toggle shares those same fixes with only the receiving shelter's **Arrivals** map (and clears on stop, delivery or leaving My claims). Fixes older than two minutes show as *Last seen …*. If browser location is blocked or unavailable, active legs show an honest prompt with **Try again** — never invented movement; completed legs follow claim status only.
- **Shelter coordinators (Requests → Arrivals → History).** Post what tonight needs (category, size, quantity, urgency, needed-by time, note), edit quantity or urgency as the night changes, and cancel with hold-to-confirm so nobody cancels by accident. **Arrivals** shows each pickup's road route and any live GPS dot a volunteer has opted to share, with distance and fix age; **confirm receipt** is the only action that counts a delivery. If a shelter cuts or cancels a request while a volunteer is already carrying the blankets, the carrier instantly gets a **surplus card**: attach the extra to another shelter's request with one tap, or return it to the collection point.
- **Point keepers (Intake → Handovers → Stock).** Count donor drop-offs on steppers in Intake, save them to their own point's stock, see reserved pickups in Handovers, and see free versus reserved stock in Stock. Keepers cannot log stock at another point.
- **Organisers (Overview → Shelters → Volunteers).** Read-only **impact dashboards** for the whole night: units **confirmed delivered** by shelters, median claim → delivered time, unmet requests with urgency scores, the Claimed → Collected → Delivered → Confirmed pipeline, a live activity feed (including real account sign-ups, point setups and shelter updates), per-shelter need and per-volunteer delivery counts. The organiser is the only role that sees the user list, and even then never credentials.
- **Real accounts and role setup.** Anyone can create an account with email and password and choose their role. New keepers set up their collection point (name, area, open hours, contact, pin on a real map) and new shelter coordinators set up their shelter before reaching their board; both can edit their place later. Ten seeded **DEMO** personas remain as one-tap sign-ins that still receive real server sessions, clearly separated from real accounts; demo login is refused for every non-demo row. Locally, resetting the demo night preserves real accounts, sessions, keeper points and their stock.
- **Live for everyone.** Every open tab refreshes from SSE (`/api/events`) with a 30-second poll as the safety net, and the account sheet switches personas without a reload.

### Design and interaction

The UI is a light, mobile-first 430 px column with hand-written CSS (no UI kit), self-hosted Inter type, a fixed per-role bottom tab bar, and bottom sheets for claim/confirm actions. Warm green is the primary action colour; terracotta is reserved for urgency and conflicts. The auth screen fits in a single viewport and glides horizontally between the Account pane and a clearly-labelled Demo pane. Small React primitives (`app/src/components/ui.tsx`) add a squash stock toggle, tap-pill glides, hold-to-confirm cancel/reset, liquid progress buttons, skeleton handoffs, an origin-aware account sheet, and keyboard/touch equivalents — all disabled or shortened under `prefers-reduced-motion`. I deliberately kept features honest: Intake uses count steppers instead of pretending to upload a photo, and blocked GPS shows **Try again** instead of faking a position.

## The hard part: keeping stock, need and claims consistent

The domain writes **transaction operations** (`TxOp`: conditional put/update/delete). `LocalStore` executes them in-process with DynamoDB's pre-state condition semantics for zero-setup local demos and fast tests; `DynamoStore` compiles each `TxOp` into one item of a single DynamoDB `TransactWriteItems` request.

- **Claim transaction:** `status = OPEN AND remaining >= qty` on the request and `available >= qty` on stock, plus conditional creation of the claim. Stock uses a relative update (`available = available - :qty`), so there is no read-modify-write race.
- **Idempotency beyond DynamoDB's 10-minute `ClientRequestToken` window:** claim IDs are deterministic (`clm_` + first 24 hex chars of `sha256(clientToken)`), and an early idempotent return collapses retries and double-taps.
- **Request edits and cancels reconcile claims in the same transaction.** Trimming or cancelling a request releases, shrinks or converts held claims into surplus; collected surplus can be rerouted to another request of the same item/size or returned to the point. The invariant is `remaining = max(0, qtyNeeded - delivered - committed)`.
- **Dashboard honesty:** impact counts only shelter-confirmed deliveries, not promises or deliveries in transit.
- **Pickup eligibility:** alternatives only include collection points within 100 km of the receiving shelter, then rank by usable quantity, distance and urgency.
- **Events are for notification only.** Audit events and SSE never gate correctness; every derived count comes from the transactional tables.
- **Urgency score, fully visible:** `40 × cold + 25 × gap + 20 × wait + 15 × urgent`, each term clamped to 0–1. Each pickup card's *"why this rank?"* expands to show the live forecast low, hours waited, and each term's points. Weather comes from Open-Meteo (no API key), cached per warm instance and per ~1 km cell; offline it falls back to a clearly labelled "Estimated low" (5 °C).
- **Auth security:** `server/src/domain/auth.ts` hashes passwords with Node's `crypto.scrypt` (64-byte key, 16-byte random salt) and verifies with `timingSafeEqual`. Unknown emails and demo personas burn a dummy hash so timing does not reveal which accounts exist. Sign-in issues a 32-byte base64url token; DynamoDB stores only its SHA-256 hash in the `Sessions` table (primary key = hash, `expiresAt` TTL) and the client sends `Authorization: Bearer <token>`. A 401 clears the client token and returns to auth.
- **Live-location privacy:** `POST /api/claims/:id/location` accepts fixes only from the volunteer carrying that active claim. The service attaches location fields only for that volunteer and the matching shelter, strips them from every other persona's bootstrap, and filters `LOCATION` rows out of the activity feed. Claims clear shared location on stop, delivery or leaving My claims.

## Where AWS fits

The production stack in `infra/` is one AWS CDK app (`BlanketRunStack`) deployed to `ap-south-1`:

| AWS service | How Blanket Run uses it |
| --- | --- |
| **Amazon DynamoDB** | Seven on-demand tables — `BlanketRun_Points`, `_Stock`, `_Requests`, `_Claims`, `_Users`, `_Sessions`, `_Events`. Every mutation (sign-up + session, keeper point setup, shelter setup, stock logging, claim lifecycle, request edit/cancel, live-location fix) is one `TransactWriteItems` with per-item conditions. Relative counter updates compile to `SET n = if_not_exists(n, :zero) + :delta`; conditional failures return `ALL_OLD` so conflict responses can name who holds the bundle. `Sessions` stores only token hashes with TTL. |
| **AWS Lambda** | One Node 22 (arm64) function serves the built React app, the JSON API, the SSE stream and the cached OSRM routing proxy, and handles scrypt sign-up/sign-in. Bundled with esbuild into a self-contained zip. |
| **Lambda Function URL with response streaming** | Single origin for UI, API and SSE — no API Gateway, no CORS configuration, no separate static host. `streamifyResponse` holds `/api/events` open; the handler validates the session token, watches the `Events` table, and pushes a `change` event when another request writes a new row. Each stream recycles cleanly after 60 seconds (`retry: 1500`) so abandoned tabs cannot pin the new account's concurrency limit; browsers reconnect automatically. Ordinary outbound HTTPS reaches OSRM and Open-Meteo without a VPC or NAT gateway. |
| **Amazon EventBridge** | A 1-minute schedule invokes the same Lambda to release expired 45-minute claim leases even when nobody has the app open. |
| **AWS CDK** | Reproducible provisioning with `npm run deploy`, least-privilege table grants via `grantReadWriteData`, app/health URL outputs, and one-command teardown with `npm --prefix infra run destroy`. |

**Why not AppSync or DynamoDB Streams yet?** The original product plan sketched Streams → Publish → AppSync for live updates. A streamed Function URL plus an `Events` table delivered the same user-visible behaviour (sub-second refresh, no client SDK or auth wiring) with far fewer moving parts to get right in four days. The `Events` table is already an append-only log, so adding DynamoDB Streams and a publisher Lambda later is additive rather than a rewrite.

**Cost and teardown:** every resource is pay-per-use — no EC2, RDS, NAT gateway, API Gateway or paid maps/weather APIs. The public demo stack used for judging is scheduled to delete itself on **3 January 2027, 07:05 UTC** via a one-time EventBridge Scheduler schedule created outside the repo stack, and `cdk destroy` removes it immediately on demand.

## Verification

I didn't stop at "it typechecks". The same checks ran against the local store, DynamoDB Local earlier in the build, and the deployed Lambda Function URL:

1. **25 automated tests pass** (`npm test`): 15 domain tests (25-way simultaneous claim race, same-token retry, claim-vs-shelter-edit race, expiry-vs-collect race, full claim lifecycle, surplus reroute/return, stock authorization, urgency ordering, live-location privacy/cleanup), 2 `DynamoStore` transaction tests (retries a `TransactionConflict` cancellation but not a real `ConditionalCheckFailed`), and 8 auth/onboarding/donor tests (scrypt hashes/salts never returned, duplicate email, weak password, wrong password, deterministic user ID, hashed session row and logout revocation, demo-only one-tap login, keeper point create/edit, shelter setup, donor board privacy and aggregate needs, donor route limited to known points).
2. **59-check HTTP smoke suite** (`server/scripts/smoke.ts`) passed locally with `LocalStore` and against the deployed Function URL (`mode: "dynamo"`) during the build: served HTML shell, demo persona privacy, public donor board/route/no-mutation, bearer session checks (legacy `x-user-id` rejected), real sign-up/sign-in/logout and session isolation, setup authorization, claim race, conflict payload, idempotency, route geometry/fallback, live-location privacy/cleanup, stock, dashboard, and authenticated SSE.
3. **Real DynamoDB semantics exercised locally:** `DynamoStore` ran against DynamoDB Local (`TransactWriteItems`, conditions, relative updates, `ClientRequestToken`), and the bundled Lambda handler ran behind a local Function URL response-streaming shim pointed at DynamoDB Local, including an `Events`-table SSE watcher firing on a remote write and an EventBridge-shaped sweep invocation.
4. **Deployed-stack evidence:** on the AWS deployment, a keeper stock update produced a `change` event on an open `/api/events` SSE connection within ~2 seconds; real sign-up, keeper/shelter role setup and the public donor map were exercised on the deployed URL. A fresh deployment's `/api/health` returns `{"ok":true,"mode":"dynamo"}`.

The smoke suite creates uniquely-named real test accounts and mutates demo data, so run it against a fresh deployment or wipe/reseed the seven tables before recording a pristine demo.

## Demo video

The demo is **2:54.97**, 1920×1080, 30 fps, H.264/AAC, with captions burned in during final encoding plus a sidecar `captions.srt`. It was recorded from the real running app and the real AWS console, with demo personas clearly labelled and no credentials, emails, keys or tokens shown. It walks through:

- the winter problem and the live board,
- real accounts, role setup and the single-viewport auth screen,
- the no-signup donor map and real street routing,
- volunteers claiming, the simultaneous-claim conflict experience, alternative pickups, two-leg routes and opt-in live location (including the honest blocked-GPS state),
- shelter requests, edits/cancels, surplus handling, Arrivals and receipt confirmation,
- keeper intake/handovers/stock, organiser impact dashboards, and live updates,
- real AWS console views of the DynamoDB tables, Lambda function and EventBridge sweep rule.

## Challenges I ran into

- **DynamoDB transactions are not expressions on a request.** `TransactWriteItems` has no top-level `ConditionExpression`/`ExpressionAttributeNames`/`ExpressionAttributeValues`; every item carries its own maps and empty maps are rejected. `DynamoStore` builds per-item expression registries and only attaches maps that have entries.
- **Concurrency under DynamoDB's transaction rules.** In a simultaneous claim burst, DynamoDB cancels some losers with `TransactionConflict` rather than `ConditionalCheckFailed`. I added jittered-backoff retries for retryable cancellation codes so the retried loser reaches the real conditional check and gets the normal helpful conflict or idempotent result.
- **Idempotency beyond the 10-minute client-token window.** Deterministic claim IDs from `sha256(clientToken)` plus an early idempotent return make retries and double-taps safe at any time.
- **Editing a request while claims are in flight.** Releasing, shrinking or converting held claims to surplus happens inside the same transaction as the request change; carriers can reroute or return surplus without a support ticket.
- **Conflicts that actually help.** A naive "nearest point" alternative sometimes offered 2 blankets when a slightly farther point had all 6 the shelter needed. Alternatives now rank by usable quantity, distance and urgency, and only consider points within 100 km.
- **One origin for UI, API and SSE auth.** Function URLs remove CORS preflights, but `EventSource` cannot send custom headers, so the client passes `?token=` and both the Node and Lambda SSE handlers validate it like any bearer token (401 JSON otherwise).
- **Live updates on Lambda.** Instances do not share memory, so in-process broadcast only works locally. The Lambda SSE handler polls the `Events` table, sends a `retry: 1500` hint, and recycles each stream after 60 seconds; `EventSource` reconnects automatically. This also avoids pinning the account's concurrency limit with abandoned tabs (Lambda bills streamed responses for their full duration).
- **Response-streaming prelude on a Function URL.** Calling `HttpResponseStream.from(stream, {statusCode, headers}).end(body)` emitted no prelude on Node 22 until the first `write()`, so Function URL returned a bare 502 while direct invokes looked fine. Switching to `write(body); end()` fixed it, and the smoke suite now checks `/api/health` and the HTML shell against the deployed URL.
- **Local reproduction without Docker.** DynamoDB Local ran as a standalone Java jar on Windows, plus a small Function URL response-streaming shim for the bundled Lambda handler.
- **Honest, private live location.** Sharing is opt-in per pickup, only the carrying volunteer can post fixes, only that volunteer and the matching shelter can see them, pings stay out of the activity feed, fixes older than two minutes are shown as stale, and coordinates clear on stop/deliver.
- **Real maps without an API key or surprise bill.** Leaflet + OpenStreetMap tiles in the browser, an OSRM proxy with warm-instance caching, timeouts and clearly labelled straight-line fallback keep the route sheet and public donor map real when online and truthful when not.
- **Motion that respects people.** Every spring, tilt, fill and skeleton is gated by `prefers-reduced-motion` in CSS and hooks, and hold/glide controls keep keyboard and touch equivalents.

## What I am proud of

- Real accounts with properly hashed passwords, hashed session tokens in DynamoDB and role-specific map setup — plus a no-signup donor map — wired end to end without faking any of it.
- A claim race that is genuinely safe under concurrency, with a loser experience that is more useful than a generic error.
- A transparent urgency score with no hidden model, and one transaction per user action all the way down.
- The same domain code running on an in-memory store, DynamoDB Local and a deployed streamed Lambda Function URL.
- A product that is honest about its limits: no fake photo intake, no fake GPS, no fake tracking, and impact numbers that only count shelter-confirmed deliveries.

## What's next

Deliberately left out to make the must-haves solid first:

- Production identity hardening — email verification, password reset, MFA, sign-in rate limiting/lockout, or swapping local scrypt + `Sessions` for Amazon Cognito.
- Photo intake for donor drop-offs and delivery proof (S3 presigned uploads).
- WhatsApp share links for shelter requests and pickup details.
- In-app turn-by-turn navigation and background location (the route sheet opens Google Maps directions; live sharing runs only while the volunteer keeps My claims open).
- Offline map tiles or an AWS basemap such as Amazon Location Service (Leaflet + OpenStreetMap tiles + cached OSRM keep the demo keyless); DynamoDB Streams + AppSync for multi-region/fan-out beyond SSE.
- Hindi and Bengali UI (`languagePref` is already stored on users), and a Strands-agent dispatcher that suggests where surplus should go next.

## AI tools used

- **OpenCode** (AI coding agent, DeepSeek V4.1 Flash model) — used throughout the event under the team's direction for scaffolding, the React UI, TypeScript domain layer, DynamoDB adapter, auth/onboarding/donor endpoints, motion primitives, CDK stack, tests and documentation, and for writing the Remotion/FFmpeg caption and audio build scripts used to edit the demo video. All output was reviewed and run by the team (typecheck, 25 automated tests, 59-check smoke suite, DynamoDB Local + Lambda shim, deployed-stack checks).
- **The demo video voiceover was recorded by me.** No TTS or AI-generated speech was used in the video; caption timings were aligned to the recorded narration.
- **Web search and AWS / library documentation** — used for desk research (hackathon rules and judging criteria, Lambda response streaming with Function URLs, DynamoDB `TransactWriteItems` specifics, Leaflet/OSRM/Open-Meteo references), captured in `research/`.
- **Remotion 4 + FFmpeg** — programmatic video composition, audio mix/fades and final caption burn-in (production tools, not part of the deployed app). Sound effects were synthesized in Python; no third-party music was used.
- **No AI image or video generator was used.** The fox mascot made as hand-coded SVG, shelters, collection points and stock are project-authored/simulated data in `server/src/seed.ts` and `app/public/logo.png`.

## Credits and licenses

Everything in `app/`, `server/` and `infra/` was written during the event unless credited here. Third-party components and data:

| Component / asset | How it is used | License / terms |
| --- | --- | --- |
| React 18.3, React DOM, Vite 6, TypeScript 5.7, tsx, concurrently | App runtime, build, tests | MIT / Apache-2.0 |
| Leaflet 1.9.4 | Interactive street maps in the browser | BSD-2-Clause |
| AWS SDK for JavaScript v3 (`@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`) and AWS CDK | DynamoDB client and infrastructure-as-code | Apache-2.0 |
| Inter variable font | Self-hosted UI typeface (`app/public/fonts`) | SIL Open Font License 1.1 |
| OpenStreetMap tiles and map data | Street maps and pin pickers (attribution shown on every map) | © OpenStreetMap contributors, ODbL 1.0; tiles via `tile.openstreetmap.org` under the OSMF tile usage policy |
| OSRM | Road geometry, distance and ETA through our cached backend proxy; OSRM is open-source routing software and the public demo server is used for this demo | BSD-2-Clause (software); demo server is best-effort |
| Open-Meteo | Live low-temperature forecast and cached weather for urgency scoring; no API key | Free non-commercial API, data CC BY 4.0 |
| Google Maps directions links | Outbound "Open in Google Maps" links only; no Google Maps API or paid SDK is used | Google Maps link/terms on click |
| Remotion 4, FFmpeg | Demo video composition, encoding and muxing; not bundled in the deployed app | Used as production tools under their respective free/open-source licenses |

## Hackathon notes and rules compliance

- **Built inside the event window.** First commit `c226aa0` is dated **17 Dec 2026, 12:02 IST** and the latest commit is dated **20 Dec 2026**, all inside the Winter Hacks 2026 window (17 Dec 8:00 am – 20 Dec midnight IST). This is a new project, not a repurposed old one.
- **Uses AWS and shows it.** The production stack runs on DynamoDB, Lambda, a response-streaming Function URL and EventBridge, provisioned with CDK; `/api/health` reports `mode: "dynamo"` on the deployment, and the demo video includes real footage of the app and the AWS console.
- **Submission pieces.** Public GitHub repository, demo video under three minutes uploaded to YouTube (public/unlisted, checked signed-out), and this writeup covering the problem, the build and where AWS fits. Submit once per team before the deadline; each member registers and verifies student status on AWS Builder Center.
- **Simulated data, real mechanics.** Demo personas, shelters, collection points and stock are simulated and labelled DEMO. Real accounts created in the app are stored with scrypt hashes and per-user salts, and sessions only as token hashes; neither hashes nor credentials are returned by the API. No real shelter, donor or beneficiary personal data is included.
- **Map, routing and weather attribution.** Map data © OpenStreetMap contributors; routing by OSRM; forecast data by Open-Meteo. Provider terms can rate-limit the public demo services; the app caches responses and labels its straight-line / estimated-temperature fallbacks rather than hiding failures.
