# Review of "Blanket Run: Winter Hacks plan" (Jae, Dec 10 2026)

Reviewed against: the event brief/rules (wemakedevs.org/aws/winter), the domain research in `research/blanket-run.md`, and DynamoDB/AppSync behaviour. Includes the three diagram images embedded in the PDF (claim flow, architecture, 4-day plan).

## Verdict

Strong, buildable plan and sharper than a generic hackathon spec: four roles, counter-based stock/request tables, a single-transaction claim, expiry sweep, urgency score, and explicit gates/cut lines. It is more feature-loaded than the 4-day clock comfortably allows, so the gates matter. The biggest open hole is the second half of the hard part: shelter edits/cancels a request *while claims exist against it*. The plan says Streams will "flag affected claims as needing a new plan" but doesn't define the counter arithmetic or who fixes stock. There are also a few factual/implementation traps that would cost hours or look bad in a writeup.

---

## 1. Corrections (don't put these in the writeup as-is)

### 1.1 "DynamoDB conditions ... cannot do arithmetic" — wrong as stated (p.2)
DynamoDB **does** do arithmetic in `UpdateExpression`:
`SET available = available - :qty, reserved = reserved + :qty`
and `ConditionExpression: "available >= :qty"` is evaluated atomically against the item before the update. What DynamoDB *cannot* do is arithmetic inside a condition (no `available - :qty >= 0`).

Reword the writeup to: *"A counter column lets one atomic write check a plain comparison and apply a relative update (`available = available - :qty`), so no read-modify-write race exists and screens can show remaining stock without summing claims."* Same design, correct reasoning — the current sentence would get picked apart in an Amazon interview.

### 1.2 Idempotency must be structural, not just "ID and token unused" (p.3 diagram)
`TransactWriteItems` `ClientRequestToken` dedupes **identical** transactions for ~10 minutes, but a double-tap that generates a fresh `claimId` is not identical and would pass `attribute_not_exists(claimId)` twice.
Fix: derive `claimId` deterministically from the token (`claimId = "CLM#" + sha256(clientToken)`, or use the token itself), then `attribute_not_exists(claimId)` in the transaction makes a retry collide instead of claiming twice. On collision, read that claim and return it as the first result.
Do **not** rely on a unique GSI on `clientToken`: GSI writes are not checked atomically in a transaction. (A GSI is fine for listing by `volunteerId`/`requestId` as planned.)

### 1.3 "Before Dec 17: verify student status before 8 AM IST" — stricter than the rules (p.8–9)
Rules: verification is mandatory but can be done **before or after you submit**. Fine to do it now (it should already be done — today is Dec 17), just don't tell teammates they're disqualified if it's pending. The "no repo/code before 8 AM Dec 17" rule is correctly stated.

### 1.4 Impact metric "median hours from donation to delivery" has no data behind it (p.4)
Stock is aggregated per `pointId + category#size` with no intake timestamps, and Claims only exist from claim onward. Donation→delivery is therefore not computable.
Options: (a) record intake lots (receivedAt, qty, category, pointId) in `Events` and FIFO-match at delivery for an estimate; or (b) change the metric to what the data supports: **median hours claim → delivered**, plus "delivered tonight" and "unmet requests tonight". Option (b) costs nothing; state the definition on the dashboard.

---

## 2. The real gap: request edited/cancelled after a claim exists

The plan stops at "Streams trigger flags the affected claims as needing a new plan". Missing pieces:

### 2.1 Do the reconciliation in the edit transaction, not in the Streams consumer
DynamoDB Streams are at-least-once and per-partition ordered; a consumer must not be the place that adjusts counters. Use Streams → Publish **only** for live fan-out/notification. The `updateRequest` / `cancelRequest` Lambda must, in one transaction:
1. Update the Request with condition `version = :seenVersion` (this is where `version` is needed: a shelter edit is a read-modify-write on the request).
2. Recompute over-commitment. With only `qtyNeeded` and `remaining` you can't cleanly tell reserved vs collected, so add a `committed` counter on Requests (or derive it from Claims). The invariant to maintain:
   `delivered + activeClaimQty <= qtyNeeded` and `remaining = max(0, qtyNeeded - delivered - activeClaimQtyWithUncollected...)` — pick one precise definition and put it in the README.
3. Handle affected claims by their status:
   - **CLAIMED but not collected, now exceeds the request:** shrink the claim to the still-needed qty and return the difference `reserved → available` on Stock and `remaining += diff` on the Request; or cancel the whole claim and release it. Notify the volunteer.
   - **COLLECTED / in transit:** do **not** return goods to the collection point's `available` — they are in the volunteer's vehicle. Reduce the claim's useful qty, mark the excess as `surplus`, and have the app propose the next matching request (nearest + urgency). The volunteer delivers the needed part and is offered the surplus as a second drop, or returns it later via a separate "returned to point" action.
   - **CANCEL request:** release every CLAIMED (uncollected) claim back to stock and reopen/close the request; collected-but-undelivered claims become surplus with a suggested new request; tell each volunteer.
4. Write the `Events` rows for each state change in the same transaction (or an idempotent follow-up keyed by claimId+change).

### 2.2 Claim should not condition on `version` if shelter edits bump it for any field
Diagram p.3 has the claim transaction checking "Request: remaining, version". If a shelter edits only `neededBy` or urgency, `version` bumps and in-flight claim taps fail with a misleading "request changed". Cleaner split:
- **Claim:** condition `#status = OPEN AND remaining >= :qty` (+ stock `available >= :qty`, + claim `attribute_not_exists`). Relative updates only; no version needed.
- **Shelter edit:** optimistic lock on `version` + recompute/resync as in 2.1.

### 2.3 Missing fields that the plan's own features need
- **Requests have no `lat/lng`** (only `shelterId`); Points have `location`, but "next-closest pickup", shelter weather lookup, and the live map all need the shelter/request coordinates. Add `lat`, `lng` to Requests (or a Shelters table).
- **Requests have no `createdAt`**, which the urgency score's "how long the request has waited" needs. Add `createdAt`, `updatedAt`.
- **Stock `reserved` lifecycle** should be written down: claim = `available -= q`, `reserved += q`; release = reverse; **collected = `reserved -= q`** (goods leave the point; `available` does not change); delivered changes no stock.

### 2.4 Expiry sweep race
The release Lambda must flip the claim with `ConditionExpression: #status = CLAIMED AND expiresAt < :now` inside its transaction, so a volunteer tapping Collect at the same instant and two overlapping sweeps cannot both act. Store `expiresAt` as epoch ms (number), pick a lease (45–60 min is realistic for a pickup; 30 min for a demo so expiry is easy to show). Don't use TTL for release (plan already says this — correct).

---

## 3. Architecture notes (p.6 diagram)

- **Streams → Publish → AppSync** works. Simplest wiring in Amplify Gen 2 is **AppSync Events** (Lambda publishes to a channel with IAM; clients subscribe over WebSocket) or a custom GraphQL subscription mutation with a `None` data source. Keep the Publish function read-only against DynamoDB so it cannot loop. Polling every 3–5 s remains the sanctioned fallback; decide the fallback trigger early (e.g., if subscriptions aren't live by Sat 10 AM, switch).
- Alternatively, have the claim/update Lambdas publish after commit and keep Streams only as a safety net; commit-then-publish can drop an update on a crash, and a poll/refresh on screen focus covers that. Either is fine for a demo; don't spend Friday night on it.
- **EventBridge Scheduler** runs both the expiry sweep (every 1–5 min) and the urgency refresh (every 1–3 h). The weather-fetch Lambda should cache the forecast per city in DynamoDB (or memory) rather than calling the weather API per request; Open-Meteo is keyless, or use any free API with the key in SSM/Secrets Manager, not in the repo.
- **Amazon Location Service** (should-have, 1 day estimate is optimistic): needs an API key/Cognito identity, map + route + geocode permissions. Have a fallback ready: MapLibre/Leaflet + OSM tiles or a static embed, plus an "Open in Google Maps" deep link for driving directions. Browser geolocation requires HTTPS (Amplify Hosting gives it) and permission; write location only while a claim is CLAIMED/COLLECTED (throttle ~20 s) and stop on delivery — also mention this privacy choice in the writeup, it reads well.
- **Photo intake**: check Bedrock model access in `ap-south-1` early; vision models may need a cross-region inference profile or `us-east-1`. Rekognition `DetectLabels` returns labels/instances but is weak at counting a messy pile — keeper confirms counts either way. Keep it off the critical path and out of the main demo narration unless it's working.
- **Transaction limits to design around**: 100 items / 4 MB per `TransactWriteItems`; no two actions on the same item; `TransactionCanceledException.CancellationReasons[i]` lines up with `TransactItems[i]` — use it to produce "just taken" vs "the shelter's request changed". Add `ReturnValuesOnConditionCheckFailure: ALL_OLD` so the loser's Lambda can say who holds it and when it expires, then query the next-closest alternatives in the same invocation.
- **Seed/demo data**: fake collection points and shelters are expected — say "seeded demo data" in the video/writeup. Do not collect any beneficiary personal data; aggregate counts only (the model already does this; worth stating).

---

## 4. Product/scope notes

- **Donor role**: by the plan's own flow, donors never log in (keepers log arrivals). Don't build a donor app; say one line in the video: "donors drop off, keepers log it in ten seconds." Keep `Users` for keeper/shelter/volunteer profiles.
- **"Two volunteers claim the same bundle"**: with counter stock, "bundle" = the remaining qty of a category at a point (or the request's remaining need). Make the demo deterministic: seed 12 blankets, shelter asks 10 urgent, both volunteers claim 10 (or the full remaining amount) at the same moment. One transaction passes; the other fails on BOTH `available >= 10` (2 left) and `remaining >= 10` (0 left). Show the reason and the next-closest suggestion. Also script a 25-way parallel claim test and put the output in the README — cheap evidence of correctness.
- **Show reserved stock on the board** ("12 blankets: 2 free, 10 reserved") so screens match reality; reserved unknown-to-viewer is the exact confusion the app exists to remove.
- **Video script depends on a should-have**: 0:20–0:50 shows "Keeper adds stock by photo", but photo intake is a Should. Record a fallback segment with manual logging, and keep the 0:00–0:20 problem framing tight (who volunteers/shelters are, the double-claim + stale-count problem in two sentences). Remember: < 3:00, public/unlisted, checked in a signed-out browser, AI tools listed in the writeup.
- **Must/should/stretch split is sensible.** If anything, the urgency score is the most cuttable must-have if time is short (it needs weather API + createdAt + coordinates), whereas live updates and the dashboard are cheap. The planned gate (claim flow on two phones by Friday night; stop and fix if not working by Saturday noon) is the right call — honour it.
- **Team of 1–4**: the four-way split (claim+data, screens+live updates, urgency+dashboard, video+writeup) matches the event's 4-person cap. With fewer people, claim+data and screens come first, as the plan says.

---

## 5. One-page fix list (in priority order)

1. Define request-edit / cancel semantics and over-commit handling (CLAIMED vs COLLECTED) in the `updateRequest` transaction; keep Streams for notification only. Add `committed`/`delivered` or an equivalent invariant.
2. Add `lat`, `lng`, `createdAt` to Requests.
3. Claim transaction: drop `version` from the claim condition (use `status = OPEN AND remaining >= :qty`), make `claimId` deterministic from `clientToken`, keep stock/request/claim + Events in one `TransactWriteItems`.
4. Write down `available`/`reserved`/`remaining` transition rules on claim, collect, deliver, release.
5. Relabel the dashboard metric to claim→delivered (or add intake lots in Events).
6. Reword the "DynamoDB cannot do arithmetic" sentence in the writeup.
7. Verify student status now (not blocking submission), billing alarm, Bedrock region check, register check-in.
8. Decide live-update path and map fallback before Saturday; prepare manual-logging fallback for the video's 0:20–0:50 segment.
