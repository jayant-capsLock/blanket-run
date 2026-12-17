# Blanket Run

**Warmth shouldn't wait.** Blanket Run turns donated blankets and jackets sitting in hostel rooms and community halls into confirmed shelter deliveries on cold nights — with **conflict-safe claiming**, a **live urgency-ranked board**, and an **impact dashboard that only counts what a shelter actually received**.

Built for **WeMakeDevs × AWS Winter Hacks 2026** (Dec 17–20, 2026) by team **Jae**.

![Volunteer board deciding which shelter needs warmth first](docs/screenshots/conflict-sheet.jpg)

---

## The problem

On a December night in Delhi, three things happen at once and none of them talk to each other:

- A donor drops four blankets at a community hall. Nobody knows it happened.
- A night shelter runs out of adult blankets at 9 pm and needs ten before 2 am.
- Two volunteers in the same WhatsApp group both say "I'll get it" — and both walk to the same hostel room, where there are only eight.

Blanket Run is the shared board those three people look at. Every claim moves stock and the shelter's request **in the same DynamoDB transaction**, so a bundle can only be promised once. A volunteer who loses a race immediately sees who took it, what's left, and the next-closest pickup that still helps the most urgent shelter.

## What it does

| Role | What they do in the app |
| --- | --- |
| **Volunteer** (Aarav, Aarti, Kabir) | See shelter requests ranked by a transparent cold-night urgency score, pick a donation point, claim exact quantities (45-minute lease), collect, deliver, re-route a surplus that the shelter no longer needs, or return it to the point. |
| **Shelter coordinator** (Sister Anjali, Farah, Dev) | Post what tonight needs, edit quantity/urgency/needed-by, cancel, and confirm receipt so a delivery counts as impact. |
| **Point keeper** (Meera, Rohan, Imran) | See free vs. reserved stock at their point and log donor drop-offs. |
| **Donor** (no account) | Walks up to a point; the keeper logs the drop-off in seconds. |

Everyone gets the same live board: changes stream to open tabs in real time (SSE locally, Event-table-backed SSE on Lambda), with a 30-second poll as a safety net.

### The four must-haves

**1. Conflict-safe claiming.** When 25 volunteers tap "Claim" on the last 8 blankets at the same instant, exactly one wins. The 24 losers get a reason, not a generic error:

> **Just missed it** — Aarav Sharma just took it — stock and the request moved together.
> *At this point:* 2 free · *Request:* 0 open of 10 · *Held by:* Aarav Sharma, 8 × collected, lease 44m
> **Better options right now:** 6 adult blankets for Kashmere Gate Shelter from Kamla Nagar Gurdwara (closest point with all 6) · 4 …

![Conflict sheet](docs/screenshots/conflict-sheet.jpg)

**2. Live updates.** Stock, requests, pickups and the impact feed refresh on every open device within about a second. A shelter cutting a request from 10 to 6 mid-route instantly shows the carrier a surplus card ("4 adult blankets are no longer needed by Paharganj Night Shelter") with two buttons: **Attach to another shelter** or **Return to point**.

![Mid-route cut creates a surplus card with one-tap reroute](docs/screenshots/mid-route-cut.jpg)

**3. Cold-night urgency score, formula on screen.** Every request is ranked 0–100, and "Why this score?" shows the exact arithmetic:

```
score = 40 × clamp((20 − forecastLow°C) / 20, 0, 1)   how cold tonight will be
      + 25 × clamp(remaining / 20, 0, 1)               how big the unmet gap is
      + 20 × clamp(hoursWaiting / 24, 0, 1)            how long the shelter has waited
      + 15 × (urgency === 'urgent' ? 1 : 0)            whether the shelter flagged it urgent
```

Tonight's low comes live from [Open-Meteo](https://open-meteo.com/) (no API key) per shelter location, cached for an hour; if the network is down the app falls back to a 5 °C estimate and labels it as an estimate rather than inventing a number.

**4. Impact dashboard.** Delivered tonight (confirmed by the shelter), open requests and unmet items, median **claim → delivered** time, the live pipeline (claimed not collected → in transit → awaiting confirmation → confirmed), and a stream of what just happened.

![Impact dashboard](docs/screenshots/impact-dashboard.jpg)

More screenshots: [shelter requests](docs/screenshots/shelter-requests.jpg) · [my pickups after delivery](docs/screenshots/pickups-delivered.jpg) · [keeper stock](docs/screenshots/keeper-stock.jpg).

---

## How it's built

```
┌──────────────────────────── Browser (React 18 + Vite) ─────────────────────────────┐
│  Volunteer board · My pickups · Shelter requests · Keeper stock · Impact dashboard  │
│  EventSource(/api/events) for live refresh   ·   persona picker for the demo        │
└───────────────────────────────────┬─────────────────────────────────────────────────┘
                                    │  same-origin HTTP + SSE
┌───────────────────────────────────▼─────────────────────────────────────────────────┐
│  AWS Lambda  (Node 22, arm64)  behind a Function URL with RESPONSE_STREAM           │
│    /              serves the built React app                                        │
│    /api/*         JSON API (server/src/http/router.ts)                              │
│    /api/events    SSE hello + watches the Events table, nudges boards on change     │
└───────────────────────────────────┬─────────────────────────────────────────────────┘
                                    │  every mutation = ONE TransactWriteItems
┌───────────────────────────────────▼─────────────────────────────────────────────────┐
│  Amazon DynamoDB (on-demand)                                                        │
│    Points(pointId) · Stock(pointId, sku) · Requests(shelterId, requestId)           │
│    Claims(claimId) · Users(userId) · Events(scopeId, eventId)                       │
└─────────────────────────────────────────────────────────────────────────────────────┘
        ▲
        │  EventBridge rule (every minute) ──► Lambda: release expired claim leases
```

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

Open http://localhost:5173, pick a persona (e.g. **Aarav Sharma**, volunteer) and you're on tonight's board.

- The API seeds itself on first start with 9 personas, 3 Delhi collection points, stock, and 5 shelter requests. Data is in memory: restart the API (or press **Reset demo data** in the header) to get a clean night.
- Try the conflict yourself: open two tabs as two volunteers, expand the 10 adult blankets request at Paharganj, choose NSS Hostel Room 114, and hit **Claim 10 adult blankets** in both tabs at nearly the same time. One gets the lease; the other gets the conflict sheet with alternatives. Keep both tabs visible to watch the live updates.
- Weather comes from Open-Meteo; set `WEATHER=off` to use the 5 °C estimate (the UI labels which one is in use).

**Single-process production-style run** (server serves the built app too):

```bash
npm run build            # builds app/dist
npm start                # http://localhost:8787 serves UI + API
```

### Tests

```bash
npm test                 # 14 domain tests (server/src/tests/domain.test.ts)
npm run smoke            # HTTP end-to-end checks against http://localhost:8787 (or set API_URL)
```

- `npm test` covers: 25-way claim race (1 winner, 24 useful conflicts with full-quantity alternatives), idempotent token, edit-vs-claim race, expiry + collect race, full happy path with authorization, mid-route cut → surplus → reroute/return, cancel, reopen, keeper stock, urgency ordering.
- `npm run smoke` drives a running server over public HTTP only: race, conflict payload, double-tap idempotency, wrong-volunteer and wrong-shelter auth, post/cancel request, keeper stock, dashboard count, SSE hello. It mutates data, so reset the local demo afterwards.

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

The whole app is one CDK stack: **6 on-demand DynamoDB tables + 1 Node 22 Lambda behind a Function URL with response streaming + an EventBridge rule that sweeps expired leases every minute**. The Function URL serves the React app, the JSON API and the SSE stream from one origin, so there is no CORS setup, no API Gateway, and no separate static host to configure.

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

First API request seeds the tables (`seedIfEmpty`); unlike local mode, **Reset demo data** is disabled against DynamoDB. Tear everything down with `npm --prefix infra run destroy`.

Check the deployment with the same smoke suite:

```bash
API_URL=https://<id>.lambda-url.ap-south-1.on.aws npx --prefix server tsx server/scripts/smoke.ts
```

> **Lambda + live updates**: Lambda instances don't share memory, so the SSE handler in `server/src/lambda.ts` doesn't rely on in-process broadcast. It streams `hello` immediately, then polls the `Events` table and emits a generic `change` event when a newer row appears; every open board refreshes from the API. Streams close cleanly before Lambda's 15-minute limit and the browser's `EventSource` reconnects automatically. Locally (`npm run dev` / `npm start`) the same `/api/events` endpoint broadcasts instantly from memory.

### Environment variables

| Variable | Default | Used by | Meaning |
| --- | --- | --- | --- |
| `PORT` | `8787` | `server.ts` | Local HTTP port |
| `STORE` | local memory | `server.ts` | Set to `dynamo` to use the DynamoDB adapter |
| `TABLE_PREFIX` | `BlanketRun_` | DynamoDB | Prefix for the six table names (must match CDK) |
| `AWS_REGION` | `ap-south-1` | DynamoDB | Region of the tables |
| `DYNAMODB_ENDPOINT` | — | DynamoDB | Point the adapter at DynamoDB Local |
| `WEATHER` | Open-Meteo | all | `off` disables live forecast (falls back to 5 °C estimate) |
| `SWEEP_MS` | `15000` | `server.ts` | Expired-claim sweep interval |
| `LEASE_MINUTES` | `45` | all | How long a claim holds stock before it expires |
| `WEB_ROOT` / `SERVE_STATIC` | `app/dist` / on if built | `server.ts` | Serve the built web app from the API port |
| `LOG_REQUESTS` | on | `server.ts` | `0` silences request logging |

### API

All routes are JSON under `/api`. Auth is a demo stand-in: send `x-user-id: <persona>` (or `?userId=`); swap for Cognito before real-world use.

| Method & path | Who | What |
| --- | --- | --- |
| `GET /api/health` | anyone | Mode (`local`/`dynamo`) and server time |
| `GET /api/personas` | anyone | Seeded demo users for the login picker |
| `GET /api/events` | anyone | SSE stream: `hello`, then `change` events |
| `GET /api/bootstrap` | any persona | Points + stock, scored requests, claims, activity, dashboard |
| `GET /api/dashboard` | any persona | Impact metrics |
| `POST /api/claims` | volunteer | `{pointId, sku, shelterId, requestId, qty, clientToken}` → `201 {claim, idempotent}` or `409` with `details` + `alternatives` |
| `POST /api/claims/:id/collect` | owning volunteer | `CLAIMED → COLLECTED` |
| `POST /api/claims/:id/deliver` | owning volunteer | `COLLECTED → DELIVERED` |
| `POST /api/claims/:id/confirm` | receiving shelter | `DELIVERED → CONFIRMED` |
| `POST /api/claims/:id/reroute` | owning volunteer | Move a surplus claim to `{shelterId, requestId}` |
| `POST /api/claims/:id/return` | owning volunteer | Return a surplus claim to its point |
| `POST /api/stock` | keeper | `{pointId, category, size, qty}` log a donor drop-off |
| `POST /api/requests` | shelter | `{category, size, qtyNeeded, urgency, neededBy, note?}` |
| `PATCH /api/requests/:id` | owning shelter | Edit `qtyNeeded`/`urgency`/`neededBy`/`note`; reconciles claims in the same transaction |
| `POST /api/requests/:id/cancel` | owning shelter | Cancel; releases held claims in the same transaction |
| `POST /api/admin/sweep` | any persona | Run the expiry sweep now (demo button) |
| `POST /api/admin/reset` | any persona | Reset to seed — local mode only |

---

## Project layout

```
app/                 React 18 + Vite 6 single-page app (no UI kit; hand-written CSS)
  src/components/    VolunteerView, ShelterView, KeeperView, ImpactView, shared ui
server/
  src/domain/        claims.ts, requests.ts, stock.ts, dashboard.ts, urgency.ts, weather.ts
  src/store.ts       Store interface + LocalStore (DynamoDB-shaped transactions)
  src/store/dynamo.ts DynamoStore (TransactWriteItems)
  src/service.ts     Read models, conflict alternatives, orchestration
  src/http/router.ts Transport-neutral API router
  src/server.ts      Local Node HTTP server + SSE broadcast + sweeper
  src/lambda.ts      Lambda Function URL handler (API + SSE watcher + static web)
  scripts/           smoke.ts (HTTP end-to-end), create-tables.ts
  src/tests/         domain.test.ts
infra/               AWS CDK stack (6 DynamoDB tables + streaming Lambda Function URL)
docs/                writeup.md, demo-script.md, screenshots/
research/            desk research brief + spec review notes (written during the event)
```

## What's deliberately not built yet

Kept out to make the must-haves solid first: real authentication (Cognito), photo intake, WhatsApp share links, an Amazon Location map view, Hindi/Bengali UI, and a Strands-agent dispatcher that suggests which shelter a surplus should go to. The data model already carries `lat`/`lng`/`createdAt` on requests, `languagePref` on users, and an `Events` table, so each is an additive change rather than a rewrite.

## AI tools used

See [docs/writeup.md](docs/writeup.md#ai-tools-used) for the full list and how each was used.

## Hackathon notes

- Everything in this repository was written inside the Winter Hacks 2026 build window (Dec 17–20, 2026).
- The seeded people, shelters and collection points are simulated demo data, not real organisations or donors.
- Free tier / credits: on-demand DynamoDB tables and one 256 MB Lambda; no always-on resources. `cdk destroy` removes everything.
