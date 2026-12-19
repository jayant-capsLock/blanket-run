# Blanket Run

**Warmth shouldn't wait.** Blanket Run turns donated blankets and jackets sitting in hostel rooms and community halls into confirmed shelter deliveries on cold nights — with **real accounts and role setup**, **conflict-safe claiming**, a **live urgency-ranked board**, a **no-signup donor map with real street directions**, and an **impact dashboard that only counts what a shelter actually received**.

Built for **WeMakeDevs × AWS Winter Hacks 2026** (Dec 17–20, 2026) by team **hacking2thegate**.

![Volunteer open pickups board, phone-width layout](docs/screenshots/pickups-board.jpg)

---

## The problem

On a December night in Delhi, three things happen at once and none of them talk to each other:

- A donor drops four blankets at a community hall. Nobody knows it happened.
- A night shelter runs out of adult blankets at 9 pm and needs ten before 2 am.
- Two volunteers in the same WhatsApp group both say "I'll get it" — and both walk to the same hostel room, where there are only eight.

Blanket Run is the shared board those three people look at. Every claim moves stock and the shelter's request **in the same DynamoDB transaction**, so a bundle can only be promised once. A volunteer who loses a race immediately sees who took it, what's left, and the next-closest pickup that still helps the most urgent shelter.

## What it does

| Role | Tabs in the app | What they do |
| --- | --- | --- |
| **Volunteer** (Aarav, Aarti, Kabir) | Pickups · My claims · Stock | See shelter requests ranked by a transparent cold-night urgency score, search and pick a donation point, claim exact quantities (45-minute lease); the route sheet opens with the road route from their live location to the **collection point**, then switches to the **shelter** after collection (OpenStreetMap tiles + OSRM, honest location prompt if GPS is off, optional **Share live location**, Google Maps link); collect, deliver, re-route a surplus that the shelter no longer needs, or return it to the point. |
| **Shelter coordinator** (Dev, Farah, Sister Anjali) | Requests · Arrivals · History | Post what tonight needs, edit quantity/urgency/needed-by, cancel, watch **live volunteer dots** on the Arrivals maps while volunteers opt in to share, and confirm receipt in **Arrivals** so a delivery counts as impact. New shelter accounts first set up their shelter name, area, contact and pin on a real map. |
| **Point keeper** (Meera, Rohan, Imran) | Intake · Handovers · Stock | Count donor drop-offs on steppers in **Intake**, watch reserved pickups in **Handovers**, and see free vs. reserved stock in **Stock**. New keeper accounts first set up their collection point (name, area, open hours, contact and pin on a real map). |
| **Organiser** (Nisha) | Overview · Shelters · Volunteers | Read-only picture of the whole night: delivered/median/unmet tiles, most urgent unmet requests, the pickup pipeline, live activity, shelter-by-shelter need and volunteer activity. Also sees real sign-ups alongside demo personas. |
| **Donor / helper** (no account) | — | Open **Donate without an account** for a public street map of every collection point, what shelters still need tonight, search/filter by stock, and road directions from their own GPS location or a pin tapped on the map. No sign-up, no mutation, no personal data. |

The UI is a light, mobile-first column (430 px) with a fixed bottom tab bar per role, sticky top bar with a live dot and role pill, bottom sheets for claim/confirm actions, and a self-hosted Inter variable font. The role pill opens an **origin-aware account sheet** (it grows out of the pill you tapped): your name, email, role and area, **Edit collection point / Edit shelter**, live stream state, **Release expired leases** and, locally, **Reset demo data** (hold-to-confirm), sign out, and a **Switch to a demo account** list to jump between the 10 seeded personas.

### Real accounts, role setup and the donor map

- **Sign up / sign in for real.** Email + password (8+ characters) creates a real account. Passwords are hashed with **scrypt** (64-byte key, random 16-byte salt per user) and verified with `timingSafeEqual`; a dummy hash is burned for unknown emails and for demo personas so timing doesn't leak which emails exist. Sessions are opaque 32-byte random tokens; only their SHA-256 hash is stored in the **Sessions** table with a 30-day expiry (DynamoDB TTL). Clients send `Authorization: Bearer <token>` (SSE uses `?token=`), and sign-out revokes that session only. The API never returns password hashes/salts, and `Users` rows only reach the organiser as sanitized profiles.
- **Role setup after sign-up.** A new **point keeper** is taken to *Set up your collection point* — name, area, open hours, optional address/phone and a real map pin (Leaflet/OpenStreetMap; tap, drag, or use the browser's own geolocation). Saving creates the `Points` row and links `Users.pointId` in one transaction. A new **shelter coordinator** sets up the shelter's name, area, address, phone and pin (`Users.shelterId`). Both can reopen the form from the account sheet to edit the same record without duplicates. Volunteers and organisers go straight to their board.
- **Demo personas stay clearly labelled.** The ten seeded accounts are one-tap **DEMO** sign-ins that still get a real server session; they never expose credentials and real sign-ups are never listed there. A real account shows **Real account** in the account sheet. Locally, **Reset demo data** puts the simulated night back to its start while keeping real accounts signed in (their user rows, live sessions, keeper points and stock carry over); it is disabled on DynamoDB.
- **Donate without an account.** The public donor screen lists citywide shelter needs (aggregated counts only) and every collection point on a Leaflet + OpenStreetMap street map, with search and a stock filter. **Use my location** asks the browser for a genuine GPS fix (always opt-in; no fake coordinates) or the donor taps the map to place a starting pin. Selecting a point requests a real road route from `GET /api/donor/route` (OSRM, cached per warm instance) with distance/ETA and an **Open directions in Google Maps** link; if OSRM is unavailable it draws and labels a straight-line estimate instead. The public endpoints only read aggregate board data — no keeper/shelter identities, emails, phones or account data — and nothing on the screen can mutate state without signing in.

### Motion and interaction details

Small, purposeful interactions make the 430 px board feel physical without getting in the way. Every animation is disabled or shortened under `prefers-reduced-motion` both in CSS and in the React hooks, and every control works with touch, mouse and keyboard:

- **Squash toggle** — stock filter pills on the donor map press in slightly and spring back as the selection changes.
- **Hold to confirm** — cancelling a shelter request or resetting demo data requires holding a button for 850 ms (Space/Enter works too); a fill sweeps across and releasing early cancels.
- **Tap pill glide** — one pill slides between auth tabs, role pickers and bottom tabs instead of jump-cutting. On the account screen the same slide moves the whole card area horizontally between **Account** and **Demo accounts** (finger-following drag with axis lock, edge resistance and snap threshold; reduced-motion turns it into an instant cut).
- **Skeleton handoff** — boards and persona lists shimmer while loading, then cross-fade into real content.
- **Button to progress** — auth, setup, post-request, save-stock and add-stock submits turn into a progress bar and a brief success state.
- **Origin-aware menu** — the account sheet scales from the exact role pill you tapped.
- **Search expand** — search icons expand into a real input inline (Esc collapses and clears), filtering pickups or collection points as you type.
- **Liquid button** — primary claim, deliver, confirm-receipt and donor-locate buttons fill completely on hover/focus and carry a busy fill while saving.

Everyone gets the same live board: changes stream to open tabs in real time (SSE locally, Event-table-backed SSE on Lambda), with a 30-second poll as a safety net.

### The four must-haves

**1. Conflict-safe claiming.** When 25 volunteers tap "Claim" on the last 8 blankets at the same instant, exactly one wins. The 24 losers get a reason and a way forward, not a generic error. The claim sheet stays honest while it is open: if someone else covers the request mid-choice, it flips to *"the request moved while you were choosing"* and offers **See next closest pickup** — which asks the server for the conflict and alternatives. The conflict screen reads:

> **Claim not saved — Just taken**
> Kabir Singh claimed these 8 adult blankets a moment before you. Nothing changed on your side, and no stock was held for you.
>
> **Next closest pickup** — NSS Hostel Room 114 · *Normal* · by 10:25 pm today
> **6 adult blankets for Kashmere Gate Shelter** · 3 km to shelter
> Shelter still needs 6 of 6 · 10 free at this point.
> `[Claim this pickup]` `[Back to all pickups]`
>
> Claims are checked and saved together, so only one volunteer can hold a bundle.

The headline adapts to the failure — stock gone, request covered or cancelled, request shrunk, or both moving together — and alternatives maximise usable quantity per request, then shortest distance, then urgency.

![Conflict screen with reason and next closest pickup](docs/screenshots/conflict.jpg)

**2. Live updates.** Stock, requests, pickups and the activity feed refresh on every open device within about a second; the top-bar dot shows the stream is connected. A shelter cutting a request from 6 to 4 mid-route instantly shows the carrier a surplus card ("2 adult blankets no longer needed by Kashmere Gate Shelter") with two buttons: **Attach to Paharganj Night Shelter** or **Return to [point]**.

![Mid-route cut creates a surplus card with one-tap reroute](docs/screenshots/mid-route-cut.jpg)

**2b. Two-leg real street routes.** Each active pickup in **My claims** shows a real street-map preview (Leaflet + OpenStreetMap tiles) of the volunteer's current leg, drawn along the OSRM driving geometry from our cached `/api/route` endpoint, with road distance and ETA. Before collection the route is **your location → collection point** (Step 1); tapping **Mark collected** switches it to **your location → shelter** (Step 2). Right after claiming, the **Route to the pickup point** sheet opens automatically; marking collected inside that sheet flips it live to **Route to the shelter**, listing both stops, the lease or pickup time, the next action (**Mark collected** / **Mark delivered**) and **Open in Google Maps** for turn-by-turn directions. Each map starts from the volunteer's real browser GPS position; if location has not been allowed yet (or is denied/unavailable) the app shows an honest prompt with **Try again** instead of drawing a route from a made-up start point. If OSRM is unreachable the app draws a straight line and labels it `straight-line` — a guess is never presented as a road route.

Live location is **real browser GPS, in two layers**. While a pickup is active, `navigator.geolocation.watchPosition` supplies the volunteer's position to draw their own route in the tab (the coordinates are sent to `/api/route` only to fetch road geometry, and are not attached to the claim). Tapping **Share live location** additionally feeds real GPS fixes to `POST /api/claims/:id/location` (first fix, then at most every ~7 s or after ~35 m of movement) so the receiving shelter sees the same dot on **Arrivals**. Only the carrying volunteer and the receiving shelter receive those shared coordinates; other volunteers, other shelters and the organiser never do, and pings stay out of the activity feed. The volunteer's sheet and the shelter's Arrivals card show the live pin, GPS accuracy radius, distance/ETA and last-update age. Sharing stops and the coordinates are cleared when the volunteer taps **Stop sharing**, marks delivered, or leaves My claims — and a shelter treats a fix older than two minutes as stale (*Last seen…*), so a closed tab never looks live. Without a GPS fix the pin and progress line follow the claim status only and are labelled accordingly; no fake live tracking.

![Your route sheet with real OSM street map, OSRM road route, stops and open-in-maps](docs/screenshots/route-sheet.jpg)

![Route progress with an opt-in live GPS fix while carrying the pickup](docs/screenshots/route-on-the-way.jpg)

![Volunteer's live GPS dot on the receiving shelter's Arrivals map](docs/screenshots/shelter-arrivals.jpg)

**3. Cold-night urgency score, formula on screen.** Every request is ranked 0–100, and "why this rank?" expands to the exact arithmetic:

```
score = 40 × clamp((20 − forecastLow°C) / 20, 0, 1)   how cold tonight will be
      + 25 × clamp(remaining / 20, 0, 1)               how big the unmet gap is
      + 20 × clamp(hoursWaiting / 24, 0, 1)            how long the shelter has waited
      + 15 × (urgency === 'urgent' ? 1 : 0)            whether the shelter flagged it urgent
```

![Urgency breakdown on a pickup card](docs/screenshots/urgency-breakdown.jpg)

Tonight's low comes live from [Open-Meteo](https://open-meteo.com/) (no API key) per shelter location, cached for an hour; the board shows it in a forecast chip, and if the network is down the app falls back to a 5 °C estimate labelled as an estimate rather than inventing a number.

**4. Impact dashboard — the Organiser tabs.** Read-only views of the whole night, built on the same bootstrap data as everyone else:

- **Overview** — delivered tonight (confirmed by the shelter), median **claim → delivered** time, unmet requests (with urgent count), a category footnote, **Unmet requests, most urgent first** with progress bars and scores, **Pickups in motion** (Claimed → Collected → Delivered → Confirmed) with active/released/lifetime figures, and a **Live activity** feed of every step.
- **Shelters** — every shelter grouped with its open, in-motion and closed requests, badge (urgent/open/on the way/covered), and delivered + committed bars against the original ask.
- **Volunteers** — who is active tonight, who has a pickup in hand, confirmed units, and a per-volunteer list of confirmed pickups, items awaiting confirmation and last move.

![Organiser overview with tonight's metrics, unmet requests, pipeline and live activity](docs/screenshots/organiser-overview.jpg)

More screenshots: [choose a demo user](docs/screenshots/role-switch.jpg) · [claim sheet](docs/screenshots/claim-sheet.jpg) · [my claims with real route preview](docs/screenshots/my-claims.jpg) · [shelter requests](docs/screenshots/shelter-requests.jpg) · [shelter arrivals](docs/screenshots/shelter-arrivals.jpg) · [keeper intake](docs/screenshots/keeper-intake.jpg) · [keeper stock](docs/screenshots/keeper-stock.jpg) · [organiser shelters](docs/screenshots/organiser-shelters.jpg) · [organiser volunteers](docs/screenshots/organiser-volunteers.jpg).

---

## How it's built

```
┌──────────────────────────── Browser (React 18 + Vite) ─────────────────────────────┐
│  Auth (real sign-up/in, role setup, demo accounts) · Account sheet (origin-aware)   │
│  Volunteer pickups · Shelter requests/arrivals · Keeper intake · Organiser overview │
│  Public Donor map (no account) · Bottom sheets for claim/confirm · 430 px column     │
│  Leaflet + OSM tiles · OSRM geometry via /api/route & /api/donor/route · opt-in GPS  │
│  EventSource(/api/events?token=) for live refresh   ·   self-hosted Inter            │
└───────────────────────────────────┬─────────────────────────────────────────────────┘
                                    │  same-origin HTTP + SSE  (Authorization: Bearer)
┌───────────────────────────────────▼─────────────────────────────────────────────────┐
│  AWS Lambda  (Node 22, arm64)  behind a Function URL with RESPONSE_STREAM           │
│    /              serves the built React app                                        │
│    /api/auth/*    scrypt sign-up/in, hashed session tokens, demo persona sessions   │
│    /api/donor/*   public collection points + road route (no account, read-only)     │
│    /api/*         JSON API (server/src/http/router.ts, Bearer session required)     │
│    /api/route     cached OSRM driving geometry (straight-line fallback)             │
│    /api/events    SSE hello + watches the Events table, nudges boards on change     │
└───────────────────────────────────┬─────────────────────────────────────────────────┘
                                    │  every mutation = ONE TransactWriteItems
┌───────────────────────────────────▼─────────────────────────────────────────────────┐
│  Amazon DynamoDB (on-demand)                                                        │
│    Points(pointId) · Stock(pointId, sku) · Requests(shelterId, requestId)           │
│    Claims(claimId) · Users(userId) · Sessions(sessionId, TTL) · Events(scopeId, eventId) │
└─────────────────────────────────────────────────────────────────────────────────────┘
        ▲
        │  EventBridge rule (every minute) ──► Lambda: release expired claim leases
```

**Map stack, no API key:** Leaflet draws the map in the browser; raster tiles load directly from OpenStreetMap with visible attribution. Our `/api/route` endpoint calls the public OSRM demo server (or `OSRM_URL`), caches the geometry in the warm instance and falls back to a straight line tagged `straight-line` on timeout/error. On Lambda that is ordinary outbound HTTPS — no VPC or NAT needed. Live location uses the browser's own geolocation API (which requires `https://` or `localhost`) and writes a small fix onto the active claim row, plus an `Events` row (`LOCATION`) solely to wake the Lambda SSE watcher; location pings are filtered out of the activity feed.

The same code runs three ways from one `Store` interface:

| Mode | Store | Live updates | Use |
| --- | --- | --- | --- |
| `npm run dev` | `LocalStore` — in-process, DynamoDB-shaped transaction engine | SSE broadcast | local demo, zero AWS setup |
| `STORE=dynamo` | `DynamoStore` → real DynamoDB (or DynamoDB Local) | SSE broadcast | deploy, DynamoDB Local tests |
| Lambda bundle | `DynamoStore` | SSE stream polling `Events` | AWS deploy (`infra/`) |

### The concurrency core

Everything hard lives in `server/src/domain/` and goes through `ctx.store.transact(ops)`:

- **Claim** (`POST /api/claims`) is a single transaction of four items: conditional decrement of `Stock.available` / increment of `Stock.reserved`, conditional increment of `Requests.committed`, conditional put of the `Claim` (`attribute_not_exists(claimId)`), and an `Event` row. Conditions are `status = OPEN AND remaining >= qty` and `available >= qty` — **not** a client-supplied request version, so a stale screen can never overwrite newer state; it just loses cleanly.
- **Deterministic claim id**: `claimId = "clm_" + sha256(clientToken).slice(0, 24)`. A double-tap or network retry with the same token hits the same primary key; the service recognises it as the same claim and returns it (`idempotent: true`) instead of claiming twice. DynamoDB's `TransactWriteItems` also gets the token as `ClientRequestToken` (idempotency window ~10 minutes) — the deterministic key covers retries after that window too.
- **Invariant**: `delivered + committed ≤ qtyNeeded`, and `remaining = max(0, qtyNeeded − delivered − committed)` is maintained by relative updates, never read-modify-write.
- **Request edits and cancels** (`PATCH /api/requests/:id`, `POST /api/requests/:id/cancel`) reconcile every affected claim **inside the same transaction** as the request change: shrinking a request releases or shrinks claims (oldest-expiring first), turning the freed part into a **surplus** claim the volunteer can reroute or return. Streams/events are only for notifications — correctness never depends on them.
- **Expiry sweep**: claims carry a 45-minute lease. `releaseExpiredClaims` returns expired `CLAIMED` claims to stock and their request. Locally it runs on a 15-second timer; on Lambda it runs from an EventBridge schedule every minute, and from the API/SSE request paths (throttled to once per 15 s per warm instance) so a lease never lingers while someone is using the app. A collect that loses the race with expiry fails with a clear message instead of resurrecting a dead claim.
- **Lifecycle**: `CLAIMED → COLLECTED → DELIVERED → CONFIRMED`, plus `RELEASED`; only the owning volunteer can collect/deliver/reroute/return, only the receiving shelter can confirm. Every transition is transactional and checks the expected previous status.

Why this shape: DynamoDB has no joins and no server-side stored procedures, so the unit of consistency has to be one `TransactWriteItems` call (up to 100 items, all-or-nothing, per-item conditions). Keeping all writes for one user action in one transaction is what makes "two people can't promise the same blanket" true under load. The `LocalStore` implements the same pre-state condition semantics so the domain tests exercise the real logic; `DynamoStore` compiles each `TxOp` into a transaction item (conditions → `ConditionExpression`, counters → `SET n = if_not_exists(n, :zero) + :delta`).

### Verified against real DynamoDB semantics before deploying

`DynamoStore` isn't just "it typechecks". During the build we ran the full HTTP smoke suite against:

1. the local in-memory store,
2. **DynamoDB Local** (`STORE=dynamo`, real `TransactWriteItems`, conditions, arithmetic updates, `ClientRequestToken`), and
3. the **bundled Lambda handler** (`infra/lambda-dist/index.cjs`) behind a local Function URL + response-streaming shim pointed at DynamoDB Local — including the event-table SSE watcher firing a `change` event when another request wrote an `Event`.

---

## Run it locally

Requirements: Node 20+ (built on Node 24), npm. Nothing else — no AWS account needed for the local demo.

```bash
npm run install:all      # server + app + root (concurrently)
npm run dev              # API http://localhost:8787 · web http://localhost:5173
```

The account screen is a single phone viewport with no page scroll. **Account** and **Demo accounts** sit side by side and slide horizontally — swipe the card area or tap the pill at the top. The Account pane holds **Sign in** / **Create account** (choose Volunteer, Shelter, Point keeper or Organiser — keepers and shelters set up their place on the map next); the Demo pane holds the ten clearly-labelled one-tap **demo accounts** (e.g. **Aarav Sharma**, volunteer) that still get a real server session. **Donate without an account** opens the public donor map with no sign-up.

- The API seeds itself on first start with **10 demo personas** (3 volunteers, 3 shelter coordinators, 3 collection-point keepers, 1 organiser), 3 Delhi collection points, stock, and 5 shelter requests. Local data is in memory: restart the API, or open the role pill → account sheet → **Reset demo data** (hold; local mode only) to put the demo night back to its start. Real accounts signed up locally keep their sessions, keeper points and stock across a reset.
- Try the conflict yourself: open two **separate browser profiles** (for example a normal window and a private/incognito window, since a session token lives in that profile's `localStorage`) as two different volunteers, open the first **Most urgent** pickup (**10 adult blankets for Paharganj Night Shelter**) and the claim sheet in both, and hit **Claim** in both at nearly the same time. One gets the lease; the other's sheet flips to *the request moved while you were choosing* → **See next closest pickup** → *Just taken* with alternatives. Keep both tabs visible to watch the live updates.
- Switch between demo personas with the account sheet in the top bar: **Sister Anjali** (Paharganj Night Shelter) posts/edits/cancels requests and confirms arrivals; **Imran Qureshi** (Lajpat Nagar) logs drop-offs in Intake or adds stock; **Nisha Rao** (organiser) watches the overview update live. Use **Edit** in the account sheet to move a keeper's point or shelter pin.
- Try a real account: **Create account** as a Point keeper or Shelter, complete the map setup, sign out, and sign back in with the same email and password. Wrong passwords and duplicate emails are rejected by the server, not the UI.
- Weather comes from Open-Meteo; set `WEATHER=off` to use the 5 °C estimate (the UI labels which one is in use).
- Maps load OpenStreetMap tiles in the browser and road geometry from OSRM through `/api/route` (signed in) and `/api/donor/route` (public); set `ROUTING=off` to skip outbound OSRM calls and draw the labelled straight-line fallback. To try routes and live location locally, open a volunteer's **My claims**, allow the browser location prompt, and watch the route draw from your real fix to the pickup point, then switch to the shelter after **Mark collected**. Tapping **Share live location** additionally shares the dot with the receiving shelter — switch to Sister Anjali and open **Arrivals**. Localhost is a secure context, so browser geolocation works.

**Single-process production-style run** (server serves the built app too):

```bash
npm run build            # builds app/dist
npm start                # http://localhost:8787 serves UI + API
```

### Tests

```bash
npm test                 # 25 tests: 15 domain + 2 DynamoDB transaction-retry + 8 auth/onboarding/donor tests
npm run smoke            # 59 HTTP end-to-end checks against http://localhost:8787 (or set API_URL)
```

- `npm test` covers the 25-way claim race (1 winner, 24 conflicts with full-quantity alternatives), idempotent token, edit-vs-claim and cancel-vs-claim races, expiry + collect race, full happy path with authorization, mid-route cut → surplus → reroute/return, cancel, reopen, keeper stock, urgency ordering, live-location privacy/clearing, `DynamoStore` retrying a `TransactionConflict` but not a real `ConditionalCheckFailed`, and real auth: scrypt hashing/salts, wrong password/duplicate email/weak password rejection, demo-only one-tap login, hashed session storage + logout revocation, keeper point setup/edit, shelter setup, donor-board privacy and aggregate needs.
- `npm run smoke` drives a running server over public HTTP only: root HTML, demo persona privacy, public donor board/route/proxy limits, Bearer session checks (no old `x-user-id`), real sign-up/sign-in/logout and session isolation, keeper + shelter setup, race + conflict payload, double-tap idempotency, wrong-volunteer/wrong-shelter auth, route geometry/fallback, live-location privacy and clearing, requests/stock/dashboard, and authenticated SSE hello. It creates uniquely-named test accounts and mutates data, so reset the local demo afterwards (on AWS wipe/reseed the tables before recording).

### Run against DynamoDB Local (optional)

```powershell
# 1. start DynamoDB Local on :8000 (java -jar DynamoDBLocal.jar -inMemory -port 8000)
$env:AWS_ACCESS_KEY_ID="local"; $env:AWS_SECRET_ACCESS_KEY="local"; $env:AWS_REGION="ap-south-1"
$env:DYNAMODB_ENDPOINT="http://localhost:8000"; $env:TABLE_PREFIX="BlanketRun_"
npx --prefix server tsx server/scripts/create-tables.ts

# 2. run the API against it
$env:STORE="dynamo"; npx --prefix server tsx server/src/server.ts
```

---

## Deploy to AWS

The whole app is one CDK stack: **7 on-demand DynamoDB tables (Points, Stock, Requests, Claims, Users, Sessions, Events) + 1 Node 22 Lambda behind a Function URL with response streaming + an EventBridge rule that sweeps expired leases every minute**. The Function URL serves the React app, the JSON API and the SSE stream from one origin, so there is no CORS setup, no API Gateway, and no separate static host to configure.

```bash
npm run install:infra    # installs aws-cdk + aws-cdk-lib in infra/
# configure credentials: `aws configure` or `aws sso login` (region defaults to ap-south-1)
npm run deploy           # builds the web app + Lambda bundle, then `cdk deploy`
```

`cdk deploy` prints the outputs (also saved to `infra/cdk-outputs.json`):

| Output | What it is |
| --- | --- |
| `AppUrl` | Open this — the entire product |
| `HealthUrl` | Should return `{"ok":true,"mode":"dynamo",...}` |
| `FunctionName`, `TableNames` | For the console / demo video |

First API request seeds the demo personas and tables (`seedIfEmpty`); unlike local mode, **Reset demo data** is disabled against DynamoDB. Tear everything down with `npm --prefix infra run destroy`.

> The smoke suite signs up real test accounts (unique `smoke.*@example.com` emails) and runs a 6-way claim race, so run it against a fresh deployment — or wipe and reseed all seven tables — before recording the demo. Real sign-ups created through the UI are stored in DynamoDB `Users`; only demo personas appear on the public sign-in list.

Check the deployment with the same smoke suite:

```bash
API_URL=https://<id>.lambda-url.ap-south-1.on.aws npx --prefix server tsx server/scripts/smoke.ts
```

> **Lambda + live updates**: Lambda instances don't share memory, so the SSE handler in `server/src/lambda.ts` doesn't rely on in-process broadcast. It streams `hello` immediately, then polls the `Events` table and emits a generic `change` event when a newer row appears; every open board refreshes from the API. Streams recycle cleanly after 60 seconds (sending a `retry: 1500` hint) so an abandoned tab frees its concurrency slot quickly — the browser's `EventSource` reconnects automatically, and DynamoDB stays the source of truth. Locally (`npm run dev` / `npm start`) the same `/api/events` endpoint broadcasts instantly from memory.

### Environment variables

| Variable | Default | Used by | Meaning |
| --- | --- | --- | --- |
| `PORT` | `8787` | `server.ts` | Local HTTP port |
| `STORE` | local memory | `server.ts` | Set to `dynamo` to use the DynamoDB adapter |
| `TABLE_PREFIX` | `BlanketRun_` | DynamoDB | Prefix for the seven table names (must match CDK) |
| `AWS_REGION` | `ap-south-1` | DynamoDB | Region of the tables |
| `DYNAMODB_ENDPOINT` | — | DynamoDB | Point the adapter at DynamoDB Local |
| `WEATHER` | Open-Meteo | all | `off` disables live forecast (falls back to 5 °C estimate) |
| `OSRM_URL` | `https://router.project-osrm.org` | `/api/route` | Base URL for the OSRM routing server (`/route/v1/driving/...` is appended) |
| `ROUTING` | on | `/api/route` | `off` skips outbound OSRM calls and returns the labelled straight-line fallback |
| `SWEEP_MS` | `15000` | `server.ts` | Expired-claim sweep interval |
| `LEASE_MINUTES` | `45` | all | How long a claim holds stock before it expires |
| `WEB_ROOT` / `SERVE_STATIC` | `app/dist` / on if built | `server.ts` | Serve the built web app from the API port |
| `LOG_REQUESTS` | on | `server.ts` | `0` silences request logging |

### API

All routes are JSON under `/api`. Everything except health, the demo persona list, the auth endpoints and the public donor read endpoints requires `Authorization: Bearer <token>` from sign-up, sign-in or a demo login. Tokens are stored client-side in `localStorage` (`blanketrun.token`) and sent as a header (or `?token=` for SSE); a 401 clears the token and returns to the account screen. The old `x-user-id` demo header and `?userId=` query are no longer accepted.

| Method & path | Who | What |
| --- | --- | --- |
| `GET /api/health` | anyone | Mode (`local`/`dynamo`) and server time |
| `GET /api/personas` | anyone | Seeded **demo-only** personas for the one-tap list (no credentials, no real accounts) |
| `POST /api/auth/signup` | anyone | `{name, email, password, role, phone?}` → `201 {token, user}`; scrypt hash + new session |
| `POST /api/auth/signin` | anyone | `{email, password}` → `{token, user}`; uniform error on wrong email/password |
| `POST /api/auth/demo` | anyone | `{userId}` → one-tap session for a seeded demo persona only (`DEMO_UNAVAILABLE` otherwise) |
| `GET /api/auth/me` | any session | Sanitized current profile |
| `POST /api/auth/logout` | any session | Revokes that session token only |
| `GET /api/donor/points` | anyone (no account) | Collection points with stock + citywide needs aggregated by item; no personal data |
| `GET /api/donor/route` | anyone (no account) | `fromLat,fromLng,toPointId` → road route to a known collection point (same OSRM proxy/fallback) |
| `POST /api/setup` | keeper / shelter | Creates or updates the actor's own collection point (`pointName, openHours, area, address?, phone?, lat, lng`) or shelter (`shelterName, area, address?, phone?, lat, lng`) |
| `GET /api/events` | any session (`?token=`) | SSE stream: `hello`, then `change` events; 401 without a valid session |
| `GET /api/bootstrap` | any session | Sanitized `me`, points + stock, scored requests, claims, activity, dashboard, and `people` (all users, organiser only); live-location fields only for the carrying volunteer and the receiving shelter |
| `GET /api/dashboard` | any session | Impact metrics |
| `GET /api/route` | any session | `fromLat,fromLng,toLat,toLng` → `{route:{source:'osrm'\|'straight-line', distanceM, durationS, path}}`; cached per warm instance |
| `POST /api/claims` | volunteer | `{pointId, sku, shelterId, requestId, qty, clientToken}` → `201 {claim, idempotent}` or `409` with `details` + `alternatives` |
| `POST /api/claims/:id/collect` | owning volunteer | `CLAIMED → COLLECTED` |
| `POST /api/claims/:id/deliver` | owning volunteer | `COLLECTED → DELIVERED`; also clears any shared live location |
| `POST /api/claims/:id/location` | carrying volunteer | `{lat, lng, accuracyM}` share a live fix on an active pickup, or `{sharing:false}` stop and clear it |
| `POST /api/claims/:id/confirm` | receiving shelter | `DELIVERED → CONFIRMED` |
| `POST /api/claims/:id/reroute` | owning volunteer | Move a surplus claim to `{shelterId, requestId}` |
| `POST /api/claims/:id/return` | owning volunteer | Return a surplus claim to its point |
| `POST /api/stock` | keeper | `{pointId, category, size, qty}` log a donor drop-off (own point only) |
| `POST /api/requests` | shelter | `{category, size, qtyNeeded, urgency, neededBy, note?}` |
| `PATCH /api/requests/:id` | owning shelter | Edit `qtyNeeded`/`urgency`/`neededBy`/`note`; reconciles claims in the same transaction |
| `POST /api/requests/:id/cancel` | owning shelter | Cancel; releases held claims in the same transaction |
| `POST /api/admin/sweep` | organiser | Run the expiry sweep now |
| `POST /api/admin/reset` | organiser | Reset demo data — local mode only (`NOT_LOCAL` on DynamoDB) |

---

## Project layout

```
app/                 React 18 + Vite 6 single-page app (no UI kit; hand-written CSS)
  public/fonts/      self-hosted Inter variable font
  src/api.ts         Bearer-token client (localStorage blanketrun.token) + typed endpoints
  src/styles.css     light mobile-first design system (tokens, cards, sheets, tabs, map pins, motion, reduced-motion rules)
  src/route.ts       road-route cache, Leaflet geometry maths, opt-in geolocation watcher
  src/components/    AuthScreen, SetupView, DonorView (public map), DonorMap, PinPicker,
                     VolunteerView, ShelterView, KeeperView, OrganiserView, RouteMap, ClaimRoute,
                     ui.tsx (motion primitives: GlideTabs, SquashToggle, HoldButton, Magnetic,
                     ProgressButton, LiquidButton, ExpandableSearch, Sheet, Skeleton, useVelocityTilt)
server/
  src/domain/        auth.ts (scrypt passwords, hashed sessions, role setup), claims.ts, requests.ts,
                     stock.ts, dashboard.ts, urgency.ts, weather.ts
  src/routing.ts     OSRM proxy with warm-instance cache and straight-line fallback
  src/seed.ts        simulated demo personas, points, stock, requests
  src/store.ts       Store interface + LocalStore (DynamoDB-shaped transactions)
  src/store/dynamo.ts DynamoStore (TransactWriteItems)
  src/service.ts     Read models, conflict alternatives, location privacy filter, orchestration
  src/http/router.ts Transport-neutral API router (Bearer auth, public donor/auth routes)
  src/server.ts      Local Node HTTP server + SSE broadcast + sweeper
  src/lambda.ts      Lambda Function URL handler (API + SSE watcher + static web)
  scripts/           smoke.ts (HTTP end-to-end), create-tables.ts
  src/tests/         domain.test.ts, dynamo-retry.test.ts, auth.test.ts
infra/               AWS CDK stack (7 DynamoDB tables + streaming Lambda Function URL + lease sweep rule)
docs/                writeup.md, demo-script.md, screenshots/
research/            desk research brief + spec review notes (written during the event)
```

## What's deliberately not built yet

Kept out to make the must-haves solid first: production identity extras (email verification, password reset, MFA, sign-in rate limiting/lockout, or swapping the local scrypt auth for Cognito), photo intake, WhatsApp share links, in-app turn-by-turn navigation (the route sheet opens directions in Google Maps), background location (sharing works only while the volunteer keeps the My claims tab open and stops when they leave it), offline map tiles or an AWS basemap such as Amazon Location Service (Leaflet + OpenStreetMap tiles + OSRM keep the demo keyless), Hindi/Bengali UI, and a Strands-agent dispatcher that suggests which shelter a surplus should go to. The data model already carries `lat`/`lng`/`createdAt` on requests and points, `languagePref` on users, and an `Events` table, so each is an additive change rather than a rewrite.

## AI tools used

See [docs/writeup.md](docs/writeup.md#ai-tools-used) for the full list and how each was used.

## Hackathon notes

- Everything in this repository was written inside the Winter Hacks 2026 build window (Dec 17–20, 2026).
- The seeded people, shelters and collection points are simulated demo data, not real organisations or donors. Real accounts people create in the app are stored in DynamoDB `Users` with scrypt password hashes and a random salt; sessions store only a SHA-256 hash of the bearer token, and neither hashes nor salts are ever returned by the API. Only demo personas are listed publicly.
- Free tier / credits: on-demand DynamoDB tables and one 256 MB Lambda; no always-on resources. `cdk destroy` removes everything.
- Map data © OpenStreetMap contributors, routing by the public OSRM demo server (cached; override with `OSRM_URL`), weather by Open-Meteo, directions link by Google Maps. Live location is real browser geolocation, opt-in per pickup, and shown only to the carrying volunteer and the receiving shelter. The public donor map uses the same tiles/routing and never exposes account or contact data.
