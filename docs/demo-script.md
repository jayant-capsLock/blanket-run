# Demo video script (≤ 3 minutes)

Target: **2:45**. Record two browser windows (or two tabs side by side) against the deployed URL — `AppUrl` from `infra/cdk-outputs.json` — so the AWS console shots match what's on screen. Reset/seed notes: on AWS the seed happens on the first request, and **Reset demo data** is local-only, so do a clean run or use the local server for a retake.

| Time | On screen | Say / do |
| --- | --- | --- |
| 0:00–0:15 | Title slide or the app home (persona picker). | "On a December night in Delhi, three people need the same blanket: a donor who dropped four at a community hall, a shelter that needs ten before 2 am, and two volunteers who both just said 'I'll get it'. Blanket Run is the board they all share." |
| 0:15–0:35 | Tab A as **Aarav Sharma** → Tonight board. | "Every open request is ranked by a cold-night urgency score: forty percent tonight's forecast low, twenty-five the unmet gap, twenty the time waited, fifteen whether the shelter flagged it urgent. Tap **Why this score?** — the formula is on screen, with the live Open-Meteo low for that shelter." |
| 0:35–1:05 | Open the 10 adult blankets request at Paharganj. Choose **NSS Hostel Room 114**. Tab B as **Aarti Verma** on the same request. | "Aarav picks NSS Hostel — twelve free — and claims ten. At the same moment, Aarti claims the same ten. In DynamoDB that's one transaction: stock decremented, the request's committed count incremented, the claim written, the event logged — with conditions on every item." Click **Claim** in both tabs at once. |
| 1:05–1:25 | Conflict sheet in the losing tab. | "One wins. Aarti gets *Just missed it*: Aarav is holding it, two are still free at this point, and here are the best alternatives — six adult blankets for Kashmere Gate, from the closest point that actually has six. Not a generic 409." |
| 1:25–1:55 | Aarav: **Mark collected** → **Mark delivered**. Switch Tab B to **Sister Anjali** → Pickups → **Confirm receipt**. | "Aarav collects, then delivers. Only the receiving shelter can confirm receipt — and watch the other tab: it refreshes live through the event stream without a reload." |
| 1:55–2:20 | Shelter's Requests tab: edit the Paharganj request from 10 to 6. Switch to Aarav → **My pickups**. | "Halfway there, the shelter updates its need from ten to six. Inside the same transaction, the claim shrinks to six and the extra four become a **surplus** — Aarav sees a card: attach it to Kashmere Gate with one tap, or return it to the point. He attaches it and delivers." |
| 2:20–2:35 | **Meera Nair** (keeper) logs a drop-off; then **Impact** tab. | "A keeper logs a donor drop-off in seconds. The impact dashboard counts what shelters confirmed: units delivered tonight, unmet need, median claim-to-delivered time, and the pipeline from claimed to confirmed — plus a live feed of every step." |
| 2:35–2:55 | AWS console: Lambda `blanket-run-api` (Function URL), DynamoDB table list showing the six `BlanketRun_*` tables, EventBridge rule. | "On AWS it's one CDK stack: six on-demand DynamoDB tables, one Node 22 Lambda behind a streamed Function URL that serves the app, the API and the SSE stream from one origin, and an EventBridge rule that sweeps expired leases every minute. Everything you saw was a single DynamoDB transaction per action." |
| 2:55–3:00 | Back to the board / repo URL. | "Blanket Run — warmth shouldn't wait." |

## Pre-recording checklist

- [ ] Fresh deployment (or reset local data) so the 10-blanket Paharganj request is open and unclaimed.
- [ ] Two browser profiles (or a normal + incognito window) so the two personas have separate `localStorage` and EventSource connections.
- [ ] Both windows sized so the conflict sheet and the live toast are visible.
- [ ] Confirm the deployed `/api/health` reports `"mode":"dynamo"` (shows AWS is doing the work).
- [ ] AWS console tabs pre-opened: Lambda function + Function URL, DynamoDB tables, EventBridge rule.
- [ ] If the run gets messy, local `Reset demo data` restores the seed; on AWS, delete and redeploy or accept the mutated state.
