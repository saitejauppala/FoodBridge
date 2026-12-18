# Organization feedback and donor dispute management

Feedback describes a recipient's experience of a specific handover. It is optional and does not certify food safety, verify quantities, or affect donation reports. The new donor dispute workspace uses the existing reservation, verification and correction workflow.

## Access and behavior

- An authenticated, approved recipient can submit feedback only for their organization's handover after collection and an independently recorded receipt. Both `DISPUTED` and `VERIFIED` handovers are eligible, so an unresolved quantity disagreement does not prevent feedback.
- Overall experience requires 1–5 stars. Food quality, taste, perceived freshness, packaging, quantity accuracy and pickup coordination accept 1–5 stars or Not applicable (omitted/null). Comments allow up to 2,000 Unicode code points.
- One immutable feedback entry is allowed per handover. The donor organization and recipient ownership are derived from pickup → reservation → listing; clients cannot choose or override them.
- Only the participating approved organizations can read feedback. There are no public ratings, public averages, reviewer moderation, edit or delete operations.
- The donor can record one response of 1–2,000 characters, displayed separately. Its actor and timestamp are retained. Concurrent submissions and responses have one winner; duplicates return 409.
- Donor summaries cover all feedback received, rather than just the current page. The distribution and overall average use the overall rating. Category averages exclude Not applicable values and include their sample counts; averages with no ratings are absent.

The recipient's **Feedback** page shows their submission history. The donor's **Feedback** page contains summaries, recent feedback, associated handovers, dates and responses. Handover pages contain the optional submission form. Star choices use native radio groups, keyboard navigation, visible focus and 44-pixel targets.

## Quantity disputes

The donor's **Disputes** page lists only their genuine quantity discrepancies. Unresolved maps to `DISPUTED`; resolved maps to `VERIFIED` with differing original measurements. Ordinary matching verified handovers are excluded. Date filters refer to the independent receipt that opened the dispute, with an inclusive start and exclusive end. The UI converts inclusive local calendar dates to this interval.

Both original amounts and their notes remain visible. Opening a dispute uses the existing handover detail/actions. Either participant can make the first correction proposal. Subsequent proposals alternate sides; only the opposite side can accept the latest proposal with the current reservation version. Correction history is paginated and preserves every revision, reason and acceptance timestamp. Stale versions, superseded revisions, self-acceptance and unrelated organizations are rejected by the existing backend operations.

This feature does not add a second dispute state machine or a way for a donor to reopen a verified handover or force verification. Quantity disagreements still originate from differing independently recorded receipts. Food-quality complaints remain feedback and never create quantity corrections automatically.

## Database and API

`V4__handover_feedback.sql` adds `handover_feedback` with a unique pickup foreign key, recipient author, seven ratings, comments, creation time, response author/text/time and an optimistic version. Database checks constrain ratings and response attribution. The pickup lock serializes duplicate submissions; the feedback row lock serializes donor responses. Existing migrations and quantity tables are unchanged.

The new JPA entity/repository handles feedback persistence. The service follows the existing actor authorization and scoped SQL query conventions. All errors use the existing Problem response. Pagination defaults to 10 and caps at 50.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/pickups/{id}/feedback` | Recipient submission |
| GET | `/api/me/feedback` | Private organization history; optional `pickupId`, `page`, `size` |
| GET | `/api/me/feedback/summary` | Private donor aggregate |
| POST | `/api/feedback/{id}/response` | Immutable donor response |
| GET | `/api/me/disputes` | Donor disputes; optional `status`, `from`, `to`, `page`, `size` |
| GET | `/api/reservations/{id}/corrections` | Participant-only correction history |

Existing `/pickups/{id}/corrections` and `/pickups/{id}/corrections/{revision}/accept` perform every correction mutation. The OpenAPI contract now contains 32 operations; `frontend/src/schema.ts` is regenerated from it.

## Verification

All database checks use newly initialized, disposable local MySQL 8 instances. No production database credentials or Render service configuration are used.

- `node scripts/verify-mysql.mjs`: Maven verify (11 unit tests, 23 integration tests) and the HTTP OpenAPI contract gate (2 tests).
- `node scripts/verify-mysql.mjs --check-render`: despite its existing name, this runs the packaged backend locally twice against one disposable database. It compares persisted feedback, donor responses, summaries, resolved disputes, correction history, verified quantities and read notices after restart. Four migrations and twelve InnoDB tables are verified.
- Frontend: `npm run lint`, `npm run typecheck`, `npm test` (15 tests), `npm run build`.
- Browser: `tests/feedback.mjs`, `tests/browser.mjs`, `tests/views.mjs`, `tests/boundaries.mjs`, `tests/approval.mjs`, and local role/routing checks in `tests/deployment.mjs`.

`FeedbackIT` covers submission, N/A values, all category bounds/types, required overall rating, comment limits, duplicates and concurrent requests, incomplete handovers, anonymous/pending/wrong-role/wrong-organization access, spoofed donor/recipient IDs, summaries and denominators, responses, quantity/report isolation, dispute ownership, date/status filters, proposal history, invalid actions and bilateral resolution. Rejected writes are checked against a digest of all application tables, including feedback.

The browser feature test covers keyboard stars, N/A, submission and response immutability, correction proposal/acceptance, original quantities, error recovery, accessibility scans and 320/390/1440-pixel layouts. Existing browser regressions also exercise reservation races, lost responses, reports, accessibility, approval and zoom.

To reproduce the browser fixture without reading the developer `.env`, start `node scripts/verify-mysql.mjs --rehearse-synthetic`, then start Vite in another terminal. From `frontend` in PowerShell:

```powershell
$env:FB_SYNTHETIC='1'
$env:FB_SCREEN_DIR='../.local/feedback-regression-screens'
npm.cmd run test:feedback
npm.cmd run browser
node tests/views.mjs
node tests/boundaries.mjs
node tests/approval.mjs
```

Use a fresh fixture for this sequence. It contains only synthetic example.test accounts. Stop it with Ctrl+C or the runner's documented `stop` file. `FB_SCREEN_DIR` preserves unrelated screenshot evidence by directing existing regression captures under `.local`.

Local Maven runs used the installed JDK 25 with Java 21 release targeting. The pull-request workflow runs Maven and frontend/contract checks using JDK 21 and Node 22. No dependency versions were changed.

## Screenshots

Synthetic data only. Full-width and mobile variants are in [evidence/feedback](evidence/feedback).

![Private donor feedback dashboard](evidence/feedback/donor-feedback-1440.png)

![Donor quantity disputes](evidence/feedback/donor-disputes-1440.png)

[Recipient mobile feedback form](evidence/feedback/recipient-form-390.png) · [Correction history on mobile](evidence/feedback/correction-history-390.png) · [Resolved disputes](evidence/feedback/resolved-disputes-1440.png)

## Intentional limits

Feedback and donor responses are immutable, with one response per entry. There is no moderation or public reputation system. The existing workflow supports corrections only after independent quantities disagree, and does not support reopening verified quantities. This change adds no external notifications, attachments, food safety certification, or automatic adjustments to quantity reports.
