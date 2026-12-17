# Blanket Run — research brief

Event: WeMakeDevs × AWS Builder Center, Bharat Builds Tour — Event 03 · Winter Hacks
Dates: Dec 17 (8 AM IST) – Dec 20 (midnight IST), 2026 · Online · Teams 1–4 · Students in India (18+)
Source: https://www.wemakedevs.org/aws/winter#ideas and https://www.wemakedevs.org/aws/winter/rules

---

## 1. The idea, as written

> ### Blanket Run
> Help a volunteer group turn a pile of donated blankets and jackets into useful deliveries. Show what each collection point has, what nearby shelters have asked for, and which pickups volunteers have claimed.
>
> **The hard part:** Keeping stock accurate when two volunteers claim the same bundle or a shelter's needs change mid-route.
>
> **Suggested stack:** Amplify · Lambda · DynamoDB

Why this is a good pick: the hard part is a real distributed-systems problem (atomic claims + mutable demand), it is demoable in 30 seconds with two browser windows, and it maps cleanly onto DynamoDB conditional writes and transactions. Judges score "execution: one feature that runs beats five that almost do."

---

## 2. Domain grounding (the people who would use it)

How winter blanket drives actually run in India (from NGO write-ups):

- **Late-night + daytime drives.** Face of Change Foundation runs night patrols 11 PM–3 AM across 12 municipal zones in Delhi NCR, supporting 45+ night shelters. Aapke Saath Foundation (Delhi/Noida/Bareilly) runs both day and late-night drives.
- **Pre-survey, then distribution.** Volunteers survey settlements 5–7 days ahead to record who needs what (Aapke Saath). Needs are prioritised: elderly, mothers with young children, people with disabilities, daily-wage workers.
- **Demand changes between survey and delivery.** "People without permanent shelter often move between locations, and the number of residents in a settlement can change between a survey and a distribution. Sometimes the number of people requiring winter essentials exceeds the number of kits." (Aapke Saath / The Better India)
- **Double-counting is a known failure.** Yash Bharat Welfare Foundation prepares lists with local ward volunteers "so that the same households are not counted twice."
- **Scale of the problem.** DUSIB runs ~197 shelter homes in Delhi with ~7,092 capacity; 400 extra tents were added in winter 2025–26. NHRC took suo motu cognisance of a CHD report of 474 homeless deaths in Delhi in 56 days over a winter. NHRC has urged 19 states + 4 UTs to act on cold-wave protection for homeless people.
- **Scale of a drive.** Aapke Saath: 1,000 people in winter 2025–26, target 2,000 in 2026–27. Goonj moves 1,000+ tons/year through 300+ partner organisations and already relies on offline-first data collection (SocialCops Collect) with multiple staff updating the same kit record.
- **Typical kit:** new heavy blanket (₹300), woollen cap + socks (₹150), or a full kit (₹450). Face of Change also adds sleeping bags, thermal blankets, caps/gloves and dry rations.

**Implication for the product:** the user is the *volunteer group's coordinator* (e.g., a college NSS unit or an NGO drive captain) and their volunteers and shelter contacts — not the donor. Donors are already served by dozens of "₹300 = one blanket + WhatsApp photo" payment pages. The gap is the internal logistics layer: stock at collection points, shelter asks, claims, proof, and accurate counts.

---

## 3. Existing solutions and the gap

| Thing | What it is | Gap relative to Blanket Run |
|---|---|---|
| DanSetu (IJRASET 2026) | Research paper: in-kind donation + volunteer platform, Haversine matching, FSM `Pending→Accepted→Assigned→PickedUp→Delivered` | Paper/CRUD; no concurrency mechanism for competing claims or need changes mid-route |
| HSDE (IJRASET 2026) | Paper: dashboard on top of Google Sheets + Gemini; evidence review before acceptance | Multi-day read/accept cycle for food surplus; not live claims; sheet-backed |
| ZeroWasteLink, Rajyash Food Rescue, DAANSETU | Open-source food-rescue / generic donation apps (Next.js + MapLibre, Leaflet, photo proof) | Donor↔NGO food matching; single-assignee flow; not bundles, claims, or mutable needs |
| Goonj + SocialCops Collect | Production offline-first field forms | Internal to Goonj; form-based, not a live board with claims |
| NGO donation pages (Aapke Saath etc.) | Money → blanket → WhatsApp photo proof | Donor-facing payment funnel, not pickups/inventory |
| WhatsApp groups + Google Sheets | What volunteer groups actually use today | No single source of truth; double claims and stale counts |

**Differentiator to lean into:** correctness under contention, shown live. Two volunteers claiming the same bundle at the same instant → exactly one succeeds, the other gets an instant, specific fallback ("claimed by Aarti · 2 other bundles within 1.2 km"). A shelter cutting its request mid-route → the en-route volunteer's screen updates live and surplus is re-routed.

---

## 4. Product spec

### Roles (Cognito groups)
- **Coordinator (admin):** sees everything; approves shelters; can override/reassign.
- **Volunteer:** sees open bundles near them and open needs; claims a bundle; runs pickups/deliveries; uploads proof.
- **Shelter contact:** posts/edits needs; confirms receipt (or coordinator does).

### Core loop (the demo path)
1. **Board** — live list + simple map of collection points (stock bundles with contents and ages) and shelters (asks with quantity needed, urgency, needed-by). Powered by AppSync subscriptions.
2. **Claim** — volunteer taps "Claim pickup" on a bundle. Bundle is reserved atomically for a short window (e.g., 30 min lease) so it can't be double-claimed; if not picked up, lease lapses and the bundle returns to the pool.
3. **Pickup** — volunteer confirms pickup with photo; bundle status `CLAIMED → PICKED_UP`; stock at collection point is already decremented at claim time (reserved), not at pickup.
4. **Deliver** — volunteer marks delivered with photo/quantity delivered; shelter need's `fulfilled` increments atomically; if the need changed underneath them, handle it explicitly (see §5).
5. **Need change mid-route** — shelter edits or withdraws a need. Any un-picked-up bundles reserved for it are released; the en-route volunteer sees the revised ask and, if they now carry surplus, gets a suggested next need.

### MVP — must work end-to-end for the video
- Seed script creates 1 coordinator, 3 volunteers, 3 shelters, 3 collection points, ~10 bundles, ~5 needs.
- Live board (stock + needs) with subscriptions.
- Atomic claim with lease + expiry return-to-pool.
- Need edit/withdraw with mid-route handling.
- Pickup + delivery with photo proof and accurate counters.
- Concurrency proof: script or two windows firing simultaneous claims.

### Stretch (only if the core is solid by Sat evening)
- Offline queue: claim while "airplane mode", replay on reconnect, idempotent, conflict explained clearly.
- Bedrock/Strands to turn a shelter's free-text WhatsApp message ("need 15 blankets, 10 caps by Friday, mostly elderly") into a structured need — nice AWS touch, keep behind a "review before posting" step.
- SNS/email nudge to coordinator for unclaimed urgent needs.
- Impact summary: blankets delivered per shelter, donor-facing shareable receipt.

### Explicitly do NOT build
Payments/donations, donor CRM, chat, route turn-by-turn navigation, a native mobile app, complex AI. They eat the 4 days and none is the hard part.

---

## 5. The hard part, solved properly

### 5.1 Double-claim race

Root cause: read-then-write. Two clients both `GetItem(bundle)` → see `OPEN` → both `PutItem(CLAIMED)`. Last writer wins; stock is wrong.

**Fix: make the claim a single atomic DynamoDB conditional transaction.**

- Item: `Bundle` keyed by `BUNDLE#<id>`, attributes `status` (`OPEN|RESERVED|PICKED_UP|DELIVERED|CANCELLED`), `claimedBy`, `claimedAt`, `claimExpiresAt`, `claimToken`, `reservedNeedId`, `needVersion`, `version`.
- Claim request carries a client-generated `claimToken` (UUID) = idempotency key.

`claimBundle(bundleId, volunteerId, claimToken)` in Lambda:

```js
const now = Date.now();
const leaseUntil = now + 30 * 60 * 1000;

await ddb.send(new TransactWriteItemsCommand({
  ClientRequestToken: claimToken,          // idempotent retries (valid ~10 min)
  TransactItems: [
    {
      Update: {
        TableName: TABLE,
        Key: { pk: `BUNDLE#${bundleId}`, sk: 'META' },
        UpdateExpression: 'SET #s = :reserved, claimedBy = :v, claimedAt = :now, claimExpiresAt = :exp, claimToken = :tok, version = version + :one',
        ConditionExpression: '#s = :open OR ( #s = :reserved AND claimExpiresAt < :now )',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: {
          ':reserved': 'RESERVED', ':open': 'OPEN', ':v': volunteerId,
          ':now': now, ':exp': leaseUntil, ':tok': claimToken, ':one': 1,
        },
        ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
      },
    },
    {
      Put: {
        TableName: TABLE,
        Item: { pk: `CLAIM#${bundleId}`, sk: `V#${volunteerId}`, bundleId, volunteerId, claimToken, status: 'RESERVED', claimExpiresAt: leaseUntil, createdAt: now },
        ConditionExpression: 'attribute_not_exists(pk)',  // one active claim row per bundle
      },
    },
  ],
}));
```

- Exactly one concurrent request commits; the rest throw `TransactionCanceledException` with `CancellationReasons` — read `ReturnValuesOnConditionCheckFailure: 'ALL_OLD'` to tell the loser *who* has it and when the lease expires, then return the two nearest open alternatives from the same Lambda (one round trip, great UX).
- **Idempotent retry:** if the same `claimToken` comes back (flaky network), `ClientRequestToken` + the `claimToken` attribute let the API return the original claim as success instead of a conflict.
- **Lease expiry = self-healing.** No cron is strictly required: the condition `status = RESERVED AND claimExpiresAt < now` lets the next claimer take over a dead volunteer's bundle. Add an EventBridge Scheduler rule every 5 min → Lambda `releaseExpiredClaims` only to keep the board honest (status back to `OPEN`, claim row marked `EXPIRED`, audit event written).
- **Pickup/delivery transitions** use the same pattern with `ConditionExpression: 'claimedBy = :v AND #s = :reserved'` (only the assigned volunteer, only from the right state) — the finite state machine from the literature, enforced in the database instead of in app code.

**Concurrency test to show judges:** a script fires 25 parallel `claimBundle` calls from different volunteers for the same bundle (`Promise.all`), asserts exactly 1 `200` and 24 `409`s, and prints the result table. Put that output in the README and flash it in the video.

### 5.2 Shelter need changes mid-route

Root cause: a reservation was made against a snapshot of the need. The need is a live object with its own version.

- `Need`: `pk: NEED#<id>`, `items: [{type, requested, delivered}]`, `status`, `neededBy`, `urgency`, `version`, `lat/lng`.
- Claim/reservation records `reservedNeedId` + `needVersion` on the bundle.
- **Need edit** is a conditional update on `version` (optimistic lock) so two coordinators editing the same need don't clobber each other. `delivered` never exceeds the latest `requested`.
- **On edit, in the same Lambda:**
  1. Compute `remaining = requested - delivered - reserved`.
  2. If `remaining` dropped: release reservations on bundles still `RESERVED` (not picked up) in excess of remaining, moving them back to `OPEN`.
  3. For bundles already `PICKED_UP`/in transit that now overshoot: keep them assigned, mark the excess as `surplus`, and run the matcher against other open needs (same item type, nearest, urgency) to propose the next stop. Push via the AppSync subscription on the volunteer's route.
- **On delivery confirm:** `TransactWriteItems`:
  - `Update` need: `SET delivered = delivered + :qty, version = version + 1` with `ConditionExpression: delivered + :qty <= requested AND #s <> :withdrawn`. If the need was cut under the volunteer, this fails cleanly → API returns `409 NEED_CHANGED` with the fresh need; client shows "Shelter now needs 8 of 12 — deliver 8 and take 4 to [next need]?"
  - `Update` bundle → `DELIVERED` with condition `claimedBy = :v AND version = :expectedBundleVersion` (or allow partial deliver + write a `surplus` record).
  - `Put` audit event + delivery record with S3 proof key.
- All-or-nothing means stock, need progress and audit trail never disagree.

### 5.3 Stock accuracy
- Stock at a collection point = sum of bundles in `OPEN` (available) vs `RESERVED` (committed) vs `PICKED_UP`. Decrement availability at *claim*, confirm at *pickup*; if a bundle is cancelled or lease expires it returns to `OPEN`. Never keep a separate mutable `count` that can drift from the bundles — derive counts, or only ever update them inside the same transaction as the bundle.

---

## 6. AWS architecture (Amplify Gen 2)

```
React (Vite) on Amplify Hosting
   │
   ├─ Cognito (Amplify Auth)            groups: COORDINATOR / VOLUNTEER / SHELTER
   ├─ AppSync + DynamoDB (Amplify Data) reads + subscriptions: board, route, need updates
   │        └─ custom mutations → Lambda (Node 20, AWS SDK v3):
   │              claimBundle · releaseClaim · confirmPickup · confirmDelivery · updateNeed · releaseExpiredClaims
   ├─ S3 (Amplify Storage)              proof photos (presigned upload)
   └─ EventBridge Scheduler → Lambda    every 5 min: expire leases, nudge urgent unclaimed needs
```

Amplify Gen 2 sketch (`amplify/data/resource.ts`):

```ts
const schema = a.schema({
  CollectionPoint: a.model({ name: a.string().required(), lat: a.float(), lng: a.float() }).authorization(d => d.allowAuthenticated()),
  Bundle: a.model({
    collectionPointId: a.id().required(), items: a.json().required(), // {blanket: 10, jacket: 4}
    status: a.string().default('OPEN'), claimedBy: a.string(), claimExpiresAt: a.float(),
    reservedNeedId: a.id(), version: a.integer().default(0),
  }).authorization(d => d.allowAuthenticated()),
  Need: a.model({
    shelterName: a.string().required(), lat: a.float(), lng: a.float(),
    items: a.json().required(), urgency: a.string(), neededBy: a.string(),
    status: a.string().default('OPEN'), version: a.integer().default(0),
  }).authorization(d => d.allowAuthenticated()),
  Claim: a.model({ bundleId: a.id().required(), volunteerId: a.string().required(), status: a.string(), claimExpiresAt: a.float() }).authorization(d => d.allowAuthenticated()),

  claimBundle: a.mutation()
    .arguments({ bundleId: a.id().required(), claimToken: a.string().required() })
    .returns(a.json()).authorization(d => d.allowAuthenticated()).handler(a.handler.function(claimBundleFn)),
  // updateNeed, confirmPickup, confirmDelivery, releaseClaim likewise
}).authorization(d => d.allowAuthenticated());
```

Notes:
- Amplify Gen 2 auto-generated model mutations apply model-level auth only — they cannot express "only if status = OPEN". That is why every state-changing command must go through Lambda mutations (or direct AppSync→DynamoDB resolvers with a custom `ConditionExpression`). Client-side `.update()` on `Bundle.status` should be disallowed (`allow.owner()` / no update for volunteers) so all writes funnel through the safe path.
- Keep reads on the generated AppSync queries + `onUpdate` subscriptions for live board/route updates; no need to hand-roll WebSockets.
- First `ampx sandbox` deploy takes several minutes; do it on Thursday morning. Use `defineFunction` + `defineData`; Node 20 runtime.
- DynamoDB transaction limits to respect: 100 items / 4 MB per `TransactWriteItems`, no two actions on the same item, 2× WCU cost, `ClientRequestToken` idempotency window ~10 minutes, `TransactionCanceledException.CancellationReasons[i]` tells you which condition failed.
- If Amplify Data fights you, fallback that still meets the stack: Amplify Hosting + Cognito + API Gateway (HTTP API, Cognito authorizer) + Lambda + DynamoDB + S3, with polling every 3 s. Less elegant, still fully on AWS.

---

## 7. Demo video script (≤ 3:00, recorded, no live demo)

| Time | Beat |
|---|---|
| 0:00–0:20 | Cold open: a Delhi winter night stat + "volunteer groups coordinate 500 blankets over WhatsApp and spreadsheets." Who it's for: the drive coordinator. |
| 0:20–0:40 | Board: collection points with bundle contents, shelter asks with urgency, live map. "Everything a coordinator can't see today." |
| 0:40–1:25 | **Hard part 1 live:** two volunteer windows hit "Claim" on the same bundle simultaneously (or 25-way script runs on screen). One wins; the other instantly sees "Reserved by Aarti until 10:42 PM — 2 other bundles nearby," with an alternative. Then flip status to show lease expiry returning an abandoned bundle to the pool. |
| 1:25–2:10 | **Hard part 2 live:** volunteer en route to a shelter for 12 blankets; shelter contact edits need to 8. Volunteer's route updates live, deliver 8, surplus 4 re-routed to the next nearby shelter; need progress bar and stock counts both correct. Proof photo attached. |
| 2:10–2:40 | AWS slide: Amplify Hosting + Cognito → AppSync subscriptions → Lambda → DynamoDB conditional writes/transactions; S3 proof; EventBridge lease sweep. Name the exact mechanisms (conditional `UpdateItem`, `TransactWriteItems`, lease, idempotency token). |
| 2:40–3:00 | Impact + next: "one drive, one city, 45+ night shelters"; what's next (more collection points, SNS alerts). |

Rules reminders: public GitHub repo with history inside Dec 17–20, YouTube video ≤3 min (public/unlisted, check signed-out), short writeup (problem, build, where AWS fits), list AI tools used, submit before midnight IST Sunday.

---

## 8. Four-day plan (Dec 17–20)

- **Thu 17:** repo + Amplify Gen 2 scaffold; `ampx sandbox` deploy; Cognito groups; schema; seed script; live board reads. *Checkpoint: board renders seeded data from DynamoDB.*
- **Fri 18:** `claimBundle` transaction + lease + idempotency; pickup/delivery transitions; concurrency test script (25 parallel claims). *Checkpoint: atomic claim proven by test.*
- **Sat 19:** needs CRUD with optimistic version; mid-route need-change handling + surplus re-route; subscriptions on board/route; S3 proof photo; deploy Amplify Hosting; record and upload video. *Checkpoint: full loop works on the deployed URL.*
- **Sun 20:** buffer, offline-queue stretch if time, README/writeup, concurrency test output in README, submit early (don't race midnight).

---

## 9. Judging alignment

| Criterion | How Blanket Run answers it |
|---|---|
| Idea & impact | Named user (drive coordinator), real documented pain (stale counts, double-counted households, demand changing between survey and delivery), timely for winter |
| Built on AWS | Amplify (Hosting, Auth, Data/AppSync) + Lambda + DynamoDB + S3 + EventBridge Scheduler; DynamoDB's conditional-write guarantees are load-bearing, not decorative |
| Design & usability | Three role-specific screens; live board; clear conflict message with a fallback instead of a generic error |
| Execution | One loop that works end-to-end + a machine-checked concurrency proof; hard parts handled explicitly |
| Demo video | Two conflict moments shown on screen; AWS mechanisms named precisely |

---

## 10. Sources

- WeMakeDevs Winter Hacks brief, ideas, judging, rules — https://www.wemakedevs.org/aws/winter and /aws/winter/rules
- Aapke Saath Foundation blanket drive — https://asf.org.in/donate-a-blanket-save-a-life/ ; The Better India profile (Dec 2026) — https://thebetterindia.com/changemakers/blanket-donation-delhi-winter-relief-campaign-12877790
- Face of Change Foundation winter relief — https://focfoundation.org/projects/winter-relief
- Yash Bharat Welfare Foundation winter appeal — https://yashbharat.org/news/winter-relief-appeal
- ActionAid India winter relief — https://www.actionaidindia.org/winter-relief-for-vulnerable-communities/
- Mysuru 45-day blanket drive — https://www.ibcworldnews.com/news/a-blanket-of-warmth-for-the-homeless
- Ladder Foundation Aftab 2025–26 — https://ladderfoundation.org/aftab/
- Delhi shelter capacity: Hindustan Times, ET Government (DUSIB ~197 shelters, 7,092 capacity, +400 tents)
- NHRC cold-wave advisories and suo motu cognisance of 474 homeless deaths — https://nhrc.nic.in
- Goonj + SocialCops Collect case study — https://socialcops.com/case-studies/using-data-to-manage-complex-logistics/
- DanSetu — IJRASET 2026, doi 10.22214/ijraset.2026.83769 ; HSDE — IJRASET 2026, doi 10.22214/ijraset.2026.85175
- AWS docs: conditional writes & idempotence, optimistic locking, pessimistic locking with transactions, DynamoDB leases — docs.aws.amazon.com/amazondynamodb
- AWS Amplify Gen 2 data docs — https://docs.amplify.aws/react/build-a-backend/data/set-up-data
