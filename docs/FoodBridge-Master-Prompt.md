# FoodBridge | Master build prompt

Act as the lead Java engineer responsible for delivering a working application. Build FoodBridge for a local food rescue network. An approved donor lists surplus food. Approved recipient organizations reserve portions and collect them directly. Both sides record what actually changed hands. A visitor watching the demo should be able to answer three questions at any time. What can I reserve? What must I do next? How much was confirmed by both parties?

Read this whole prompt first. If supplied, use FoodBridge-OpenAPI.yaml as the machine-readable HTTP contract. This prompt also contains its route and field catalog. Inspect the repository, report the starting state briefly and preserve unrelated work. Write the implementation, migrations, tests and documentation. Work through the gates in order without waiting for routine approval. Fix failures before claiming a gate passed. If blocked, state the exact blocker, continue independent tasks and identify unverified work.

**Scope budget** — One backend, one MySQL database, one React app. Two business roles and one reviewer with a single queue. One account per organization. Exactly 26 business API operations. Two background jobs. Five UI areas. No extra features, placeholder screens, unrelated refactors or speculative interfaces.

Use direct pickup, area search, deadline ordering, one in-app inbox, a pickup code and CSV. Exclude drivers, GPS, maps, messaging, external notifications, file uploads, photos, estimates of meals or emissions, payments, AI, public dashboards and extra services. No generic admin CRUD, profile editor, password recovery or refresh-token system in this build. Document these limits. Develop for a local demonstration with synthetic data. Do not claim production readiness or food certification.

## 1. Backend first

### Step 1 — Start one modular application

- Use Java 21, Maven Wrapper, a compatible patched Spring Boot 3.x release, Web MVC, Validation, Spring Security with JWT resource server and encoder, Spring Data JPA, Hibernate, MySQL 8 with InnoDB, Flyway, springdoc, JUnit 5, MockMvc and Testcontainers MySQL. Pin compatible versions and commit lockfiles where relevant.
- Use backend/, frontend/ and docs/ for a new repo. Supply a root Compose file for MySQL, .env.example with variable names, and local and test profiles. No embedded database substitution for transaction tests. Run Flyway, validate the schema, disable open-session-in-view.
- Package by feature. Keep controllers thin. Validate DTOs, never bind entities. Put transitions, permissions and transactions in services. Use projections for lists and bounded queries. No generic CRUD framework, event bus or cache. Inject Clock. Use UTC throughout and an explicit display timezone in the client.
- Use BigDecimal and DECIMAL(12,3) for individual quantities. No fractional pieces, silent rounding or double arithmetic. Use wider decimal sums for reporting. Use immutable server-assigned IDs, audit timestamps and integer optimistic versions. Log operation, trace ID, status and elapsed time without payloads, secrets or personal details.

### Step 2 — Apply migrations in dependency order

| Table | Minimum responsibility and constraints |
|---|---|
| organization | Name, type, contact, area, decision, reason, reviewer FK, review time and version. Add the reviewer FK after account exists. |
| account | Unique normalized email, BCrypt hash, name, active flag, role and unique organization FK. Only the provisioned reviewer lacks an organization. |
| food_listing | Donor FK, listing fields below, effective publication/closure data, remaining quantity, version and termsVersion. Enforce 0 ≤ remaining ≤ quantity. |
| reservation | Listing and recipient FKs, amount, status, proposal and proposer, cancellation reason, version. Many bookings per listing. |
| pickup | Unique reservation FK, scheduled and collected times. Code digest, expiry, failed attempts, last issue time and lockout. |
| verification | Unique pickup FK. Separate donor and recipient amounts, notes, actors and times. Final agreed amount and verification time. |
| correction | Unique (pickup, revision), amount, reason, proposer, acceptance actor and times. Preserve prior revisions. |
| activity | Append-only business events with unique event key, actor or SYSTEM, affected IDs, event type, old/new state, quantity, unit, category at event time, time and reason where applicable. No code or token. |
| notification | Account FK, unique (account, event key), kind, safe message, target and read time. |
| reservation_request | Unique (account, key), normalized request hash including listing ID, reservation FK and immutable creation response. Write with reservation. |

Use FK restrictions against destructive deletes. Index account/organization lookups, published stock by deadline, area/category/deadline, donor history, reservations by listing/status and recipient/update time, notification owner/read time and activity by organization/time/type. Store donor and recipient IDs on reporting events where applicable. Add indexes only for actual queries. Avoid joining unrelated one-to-many tables in sums.

### Step 3 — Enforce identity and data boundaries

1. Normalize email by trimming and lowercasing. Hash passwords using BCrypt, reject over 72 UTF-8 bytes, never truncate or log them. Apply bounded, configurable login and registration throttles for this single instance. Decide org role from the requested business type, grant no operational access until approval. Provision the reviewer separately via local configuration. Never expose reviewer signup.
2. Issue signed 30-minute Bearer JWTs. Validate signature, fixed algorithm, issuer, audience and expiry. Load current active account and organization decision on protected calls. Use an environment signing key and a distinct pickup-code key. Use only header authentication, stateless sessions and explicit allowed UI origins. Keep Swagger UI and API docs available only in development. Deny unmatched requests.
3. A pending or rejected user can sign in and see their own decision. The reviewer may only inspect pending requests and record a manual decision following an independent check. Require the version returned with the pending application. No automatic approval. Derive every other permission from current membership, record ownership and state. Scope queries before filtering, counting, joining or exporting. No dedicated full-access administrator.
4. Use one Problem response from controller advice and security handlers. Reject unknown writable fields, unknown filters, malformed IDs and incompatible payloads. Never allow callers to set owners, role, balances, audit metadata, platform states or verified totals. A requested registration type, review decision or version precondition has only its explicitly defined meaning.

### Step 4 — Implement the services before UI

Build the complete REST surface and business rules in section 2 in the order Access → Review → Listings → Reservations → Handover → Inbox → Reports. Use one database transaction per business action. Persist audit events and corresponding notices in that transaction. Map failures outside transaction boundaries so partial stock changes cannot commit. Failed-code accounting is the deliberate exception described below.

**Gate A** — Start with a clean MySQL database. Prove migration, startup, login, denial for pending users and a full successful booking through MockMvc. Run Maven verify with integration tests included, using mvnw.cmd on Windows. Save real results before moving to contract verification.

## 2. Exact feature and API specification

### Step 5 — Expose this complete route set

Base path `/api`. All paths below are relative to it. Use JSON for requests and responses except the CSV success body. Bearer authorization everywhere except registration and login. No body when the input is empty. GET inputs are query parameters. All IDs and correction revisions are positive integers. For /pickups/{id} use booking.pickup.id, never booking.id. No extra dashboard, job trigger, audit, role, session, delete or debug routes.

**Access keys** — Member means an approved donor or recipient. Owner means the approved listing donor. Party means the approved donor or recipient on that booking. For GET /reservations include only the caller's bookings. A role mismatch returns 403. An out-of-scope object returns 404, including another organization's data. Public browse is disabled.

**Failures** — Every operation supports 400 for invalid input and 500 for an unexpected error. Protected operations support 401. Role-restricted operations also support 403. Object routes support 404. Extra failure codes appear per row. Use 409 for stale versions, invalid transitions, duplication, changed terms or insufficient stock. Use 422 for well-formed values violating business constraints. Use 429 with Retry-After in seconds for throttling. Return stable error codes, useful field details and no internals.

#### Access

| # | Method and path | Access | Input | Success | Extra errors | Behavior |
|---|---|---|---|---|---|---|
| 01 | `POST /auth/register` | Public | `Registration` | `201 Account` | 409, 429 | Create a new organization and its account. Organization starts PENDING. Duplicate email returns 409. |
| 02 | `POST /auth/login` | Public | `Credentials` | `200 Session` | 401, 429 | Issue a 30-minute token even for pending or rejected applicants. Invalid credentials or disabled account returns a generic 401. |
| 03 | `GET /me` | Signed in | — | `200 Account` | — | Read current role, organization and decision. Include rejection reason only for the applicant. |

#### Review

| # | Method and path | Access | Input | Success | Extra errors | Behavior |
|---|---|---|---|---|---|---|
| 04 | `GET /review/organizations` | Reviewer | `page, size` | `200 Page<Application>` | — | List pending applications oldest first. Include contact details for independent review. |
| 05 | `POST /review/organizations/{id}/decision` | Reviewer | `Decision` | `200 Organization` | 409, 422 | Approve or reject once. Require a reason for rejection. Record reviewer and time. A second decision returns 409. |

#### Listings

| # | Method and path | Access | Input | Success | Extra errors | Behavior |
|---|---|---|---|---|---|---|
| 06 | `POST /listings` | Donor | `ListingInput` | `201 OwnListing` | 422 | Save a complete draft. Never auto-publish. |
| 07 | `PATCH /listings/{id}` | Owner | `ListingPatch` | `200 OwnListing` | 409, 422 | Merge supplied fields only. Validate the result. Freeze after the first reservation, even if later cancelled. |
| 08 | `POST /listings/{id}/publish` | Owner | `Version` | `200 OwnListing` | 409, 422 | Revalidate a draft, set publication time and initialize the remaining quantity once. |
| 09 | `POST /listings/{id}/close` | Owner | `Reason` | `200 OwnListing` | 409 | Close a draft or withdraw unallocated stock. Preserve existing bookings and deadlines. |
| 10 | `GET /me/listings` | Donor | `state, q, category, page, size` | `200 Page<OwnListing>` | — | List own drafts, active lots and history, newest update first. |
| 11 | `GET /listings` | Recipient | `q, area, category, unit, minQty, excludeAllergens, deadlineBefore, page, size` | `200 Page<Offer>` | 422 | Show only live stock by earliest deadline, then ID. Apply declared allergen exclusions conservatively. |
| 12 | `GET /listings/{id}` | Owner or recipient | — | `200 ListingDetail` | — | Owner gets OwnListing. Recipient gets only a discoverable Offer. Booked parties use their reservation for history. |

#### Reservations

| # | Method and path | Access | Input | Success | Extra errors | Behavior |
|---|---|---|---|---|---|---|
| 13 | `POST /listings/{id}/reservations` | Recipient | `Reserve + Idempotency-Key` | `201 Booking` | 409, 422 | Reserve part or all of the live balance and propose pickup. The same key and body replay the creation result. Stock and terms conflicts return 409. |
| 14 | `GET /reservations` | Party | `status, listingId, page, size` | `200 Page<Booking>` | — | List only the caller's bookings, most recent change first. Apply organization scope before filtering and counting. |
| 15 | `GET /reservations/{id}` | Party | — | `200 Booking` | — | Return current proposal, permitted actions, pickup and visible evidence. Never expose another recipient's data. |
| 16 | `PATCH /reservations/{id}/pickup-slot` | Party | `SlotAction` | `200 Booking` | 409, 422 | The opposite party may counter with a new time or accept the current proposal. Acceptance creates exactly one pickup. |
| 17 | `POST /reservations/{id}/cancel` | Party | `Reason` | `200 Booking` | 409 | Cancel before collection and deadline. Release or withdraw the amount exactly once and invalidate any code. |

#### Handover

| # | Method and path | Access | Input | Success | Extra errors | Behavior |
|---|---|---|---|---|---|---|
| 18 | `POST /pickups/{id}/code` | Booked recipient | `Version` | `200 CodeReceipt` | 409, 429 | Generate or replace a short-lived pickup code. Return plaintext only here. Send Cache-Control no-store. |
| 19 | `POST /pickups/{id}/confirm-collection` | Booked donor | `Collection` | `200 Booking` | 409, 422, 429 | Validate and consume the code, record donor quantity and time, then enter COLLECTED. Invalid or expired code returns 422. |
| 20 | `POST /pickups/{id}/verify` | Booked recipient | `Receipt` | `200 Booking` | 409, 422 | Record an independent quantity. Equal entries verify. Unequal entries persist a dispute and return 200. |
| 21 | `POST /pickups/{id}/corrections` | Party | `CorrectionInput` | `201 Booking` | 409, 422 | In a dispute, propose an amount with a reason. Derive the next revision on the server and retain older versions. |
| 22 | `POST /pickups/{id}/corrections/{revision}/accept` | Party | `Version` | `200 Booking` | 409 | Only the opposite party can accept the latest revision. Record both approvals and the agreed quantity once. |

#### Inbox

| # | Method and path | Access | Input | Success | Extra errors | Behavior |
|---|---|---|---|---|---|---|
| 23 | `GET /notifications` | Member | `unreadOnly, page, size` | `200 Inbox` | — | Return only the caller's notices, newest first, plus the total unread count. |
| 24 | `PATCH /notifications/{id}/read` | Member | — | `200 Notice` | — | Set read time once. Replays return the same notice without changing the time. |

#### Reports

| # | Method and path | Access | Input | Success | Extra errors | Behavior |
|---|---|---|---|---|---|---|
| 25 | `GET /reports/impact` | Member | `from, to, category, status` | `200 Impact` | 422 | Return event totals by unit plus open dispute and pickup counts for the caller's organization. |
| 26 | `GET /reports/impact.csv` | Member | `from, to, category, status` | `200 CSV` | 422 | Download the same filtered rows as the report, with a header even when empty. |

### Step 6 — Use these exact DTOs and filters

A trailing ? means optional. Omit absent values. Only bestBefore in a patch accepts explicit null to clear it. Square brackets mean arrays. Types follow each field name. Reject extra object properties. Return all required fields. For GET /listings/{id}, ListingDetail is OwnListing for the owner and Offer for a recipient. SlotAction is either Propose or Accept. A Page<T> is {items:T[], page:Count, size:PageSize, total:Count}. CSV columns use ImpactRow field order.


```text
Registration  name:Name email:Email password:Password organizationName:Name type:OrgType contact:Contact area:Area
Credentials  email:Email password:Password
Organization  id:Id name:Name type:OrgType area:Area decision:ReviewState reason?:Note
Account  id:Id name:Name email:Email role:Role organization?:Organization
Session  accessToken:Token expiresAt:Time account:Account
Application  organization:Organization applicant:Name email:Email contact:Contact requestedAt:Time version:VersionNo
Decision  version:VersionNo decision:Verdict reason?:Note
Version  version:VersionNo
Reason  version:VersionNo reason:Note

ListingInput  name:Name category:Category quantity:Qty unit:Unit preparedAt:Time bestBefore?:Time deadline:Time storage:Note allergens:Allergens area:Area address:Address
ListingPatch  version:VersionNo name?:Name category?:Category quantity?:Qty unit?:Unit preparedAt?:Time bestBefore?:ClearableTime deadline?:Time storage?:Note allergens?:Allergens area?:Area address?:Address
Offer  id:Id donorName:Name name:Name category:Category remaining:Balance unit:Unit preparedAt:Time bestBefore?:Time deadline:Time storage:Note allergens:Allergens area:Area termsVersion:VersionNo
OwnListing  id:Id name:Name category:Category quantity:Qty unit:Unit preparedAt:Time bestBefore?:Time deadline:Time storage:Note allergens:Allergens area:Area address:Address remaining:Balance state:ListingState publishedAt?:Time updatedAt:Time version:VersionNo termsVersion:VersionNo

Reserve  quantity:Qty proposedAt:Time termsVersion:VersionNo
Propose  version:VersionNo action:ProposeOnly proposedAt:Time
Accept  version:VersionNo action:AcceptOnly
BookedFood  id:Id name:Name category:Category unit:Unit preparedAt:Time bestBefore?:Time deadline:Time storage:Note allergens:Allergens area:Area
Booking  id:Id listing:BookedFood donorName:Name recipientName:Name quantity:Qty status:BookingState proposedAt:Time proposedBy:OrgType pickup?:Pickup address?:Address contact?:Contact evidence?:Evidence cancellationReason?:Note actions:Actions createdAt:Time updatedAt:Time version:VersionNo
Pickup  id:Id scheduledAt:Time collectedAt?:Time

CodeReceipt  code:Code expiresAt:Time
Collection  version:VersionNo code:Code quantity:Qty note?:Note
Receipt  version:VersionNo quantity:Qty note?:Note
CorrectionInput  version:VersionNo quantity:Qty reason:Note
Correction  revision:Id proposedBy:OrgType quantity:Qty reason:Note createdAt:Time acceptedAt?:Time
Evidence  donorQty?:Qty donorNote?:Note recipientQty?:Qty recipientNote?:Note latestCorrection?:Correction verifiedQty?:Qty verifiedAt?:Time

Notice  id:Id kind:NoticeKind resource:Resource resourceId:Id message:Note createdAt:Time readAt?:Time
Inbox  items:Notice[] page:Count size:PageSize total:Count unreadCount:Count

Impact  from:Time to:Time rows:ImpactRow[]
ImpactRow  unit:Unit listedQty?:Total reservedQty:Total collectedQty:Total verifiedQty:Total expiredQty?:Total shortfallQty:Total disputedQty:Total disputedPickups:Count completedPickups:Count avgMinutesToCollection?:Minutes

Problem  status:HttpStatus code:Label message:Note traceId:Label fieldErrors:FieldError[]
FieldError  field:Label message:Note
```

**Enums**

```text
OrgType  DONOR RECIPIENT
Role  DONOR RECIPIENT REVIEWER
ReviewState  PENDING APPROVED REJECTED
Verdict  APPROVED REJECTED
Unit  KG PIECE
Category  PREPARED PRODUCE BAKERY PACKAGED OTHER
Allergen  UNKNOWN NONE_DECLARED MILK EGG FISH SHELLFISH TREE_NUT PEANUT WHEAT SOY SESAME OTHER
ListingState  DRAFT AVAILABLE ALLOCATED CLOSED EXPIRED
BookingState  RESERVED PICKUP_CONFIRMED COLLECTED DISPUTED VERIFIED CANCELLED EXPIRED
ProposeOnly  PROPOSE
AcceptOnly  ACCEPT
Action  PROPOSE ACCEPT CANCEL ISSUE_CODE COLLECT VERIFY CORRECT ACCEPT_CORRECTION
NoticeKind  URGENT REQUESTED COUNTERED CONFIRMED CANCELLED EXPIRED COLLECTED DISPUTED CORRECTION VERIFIED
Resource  LISTING RESERVATION
```

**Scalar rules** — Id is a positive integer. Count and VersionNo start at zero. Use integers within JavaScript's safe range. Qty is 0.001 through 999999999.999 with at most three decimal places. Balance is 0 through 999999999.999. Total is a nonnegative aggregate. Both allow three decimal places. Minutes is nonnegative. Time is RFC 3339 with an explicit offset. Return UTC. Code is exactly six digits as a string, including leading zeros. HttpStatus is the numeric response status. Token is a JWT. Email is valid and at most 254 characters. Password is 12–72 characters subject to the byte limit. Trim text except passwords. Name/Label 1–120 characters, Area 1–80, Contact 3–120, Address 5–300, Note 1–500. Reject blanks.

**Queries** — All filters are optional except from and to on both report routes. Reject unsupported combinations. Use AND, zero-based page, size 10 by default and 1–50 allowed. Use ID as final stable tie-breaker. Return 200 with empty items for a valid empty page. Never disclose cross-tenant counts.

- q is literal case-insensitive food name containment. Normalize area for exact comparison. category and unit are exact enums. minQty requires unit and uses the same precision rules. deadlineBefore is exclusive. state is ListingState, status is BookingState, listingId is Id. unreadOnly defaults to false.
- allergens is a nonempty unique list. UNKNOWN and NONE_DECLARED may only appear alone. For excludeAllergens repeat the key once per specific allergen. Reject UNKNOWN, NONE_DECLARED and OTHER as filter inputs. Exclude any matching declaration and any listing marked UNKNOWN or OTHER when filtering. Labels reflect donor declarations. Do not infer safety.

**Wire example** — The recipient has just read offer 42 with termsVersion 3. For an illustrative clock before the proposed time, send the following. In tests use a fixed Clock or generate future dates. A successful result is 201 with the full Booking, status RESERVED, proposedBy RECIPIENT and no pickup yet.

```http
POST /api/listings/42/reservations
Authorization: Bearer <recipient-token>
Idempotency-Key: 0e750750-b62e-47ad-83ac-c0162f54bac1
Content-Type: application/json

{"quantity":3.5,"proposedAt":"2030-05-10T10:00:00+05:30","termsVersion":3}
```

A competing booking can instead produce HTTP 409 with this body.

```json
{"status":409,"code":"INSUFFICIENT_STOCK","message":"Only 2 kg remain. Review the amount and try again.","traceId":"fb-149","fieldErrors":[{"field":"quantity","message":"Choose at most 2 kg."}]}
```

### Step 7 — Make all transitions deterministic

**Listing lifecycle**

- A draft requires all ListingInput fields except bestBefore. Require preparedAt ≤ now < deadline, and deadline ≤ bestBefore when provided, on creation, edits and publication. A patch needs version plus at least one changed writable field. Only the owner edits an open draft or live listing before its first reservation. Correct an outdated draft before publication. No republishing, physical deletion or changing terms after a reservation.
- Draft balance is zero. Publish once to initialize remaining. Before the first booking, a published edit adjusts remaining to the new quantity and increments termsVersion. Use the latest published terms as the single listed record at its original publication time. Keep edit history separately. Never count an edit as a second publication. Use listing.version for all owner mutations, and increment it on stock changes. Only changes to offered terms increment termsVersion.
- Derive AVAILABLE when published, open, before deadline and remaining > 0. ALLOCATED means open with zero remaining before deadline. CLOSED means owner withdrawal or a fully allocated lot at deadline with no uncollected bookings. EXPIRED means the deadline removed available or pending stock. Explicitly closed lots remain CLOSED. Keep existing reservations independent when an owner closes. A close reason is mandatory. For changed terms after booking, close the offer and explicitly cancel affected uncollected bookings with reasons before relisting any released amount.
- Every inventory unit is counted once across available, held, verified, shortfall, withdrawn, expired and unresolved amounts. For reconciliation hold the full amount of COLLECTED or DISPUTED bookings in a separate unresolved bucket until agreement. A listing's status never describes the progress of all its pickups.

**Reservation and time**

1. Require a UUID Idempotency-Key on creation. Use one per intent. Check current authorization first. Replay an already committed identical request as the original 201 without new writes, even if the lot is now full. A different body or listing with the same key returns 409. Hash canonical values, normalizing quantities and instants. Protect simultaneous first uses by a unique constraint and handle a duplicate after rollback in a fresh transaction.
2. Lock the listing with SELECT FOR UPDATE. For all inventory transitions use a consistent order of listing, reservation, pickup, verification. Recheck the key after obtaining the lock using current reads. Read the clock after locking. Check accessible published state, termsVersion, deadline, positive unit-valid amount ≤ remaining and now < proposedAt < deadline. Unpublished foreign drafts are hidden. A previously published but unavailable lot returns 409. Decrement stock once. The listing terms check permits independent bookings against a changing balance if enough remains.
3. RESERVED starts with the recipient's proposal. Only the other side may PROPOSE a different valid future time or ACCEPT that exact current proposal before it passes. A passed proposal may be replaced by the opposite side while the listing deadline is future. Actions use booking.version. Advance it on each booking business transition, including proposals and corrections. Return 409 on stale state, 403 for the wrong side. ACCEPT creates one pickup, sets PICKUP_CONFIRMED and locks the time. Use cancellation and a fresh booking for later rescheduling.
4. Both parties may cancel RESERVED or PICKUP_CONFIRMED with a reason before the deadline. Return stock once to a live listing. If withdrawn, move it to withdrawn stock. Never resurrect closed listings. Show exact address and counterpart contact in Booking only during PICKUP_CONFIRMED. The owner retains its own listing address. Return permitted actions computed by the backend. Recheck on every write.
5. At now ≥ deadline, deny any new reservation, slot change, cancellation, code or collection even if scheduling is offline. Derive effective expiry in reads, including reports. Job 1 runs each minute in bounded batches. Lock and expire unallocated stock plus every RESERVED or PICKUP_CONFIRMED booking, even for withdrawn listings with open bookings. Set remaining to zero, invalidate codes and record each expired amount once at the deadline. Exclude amounts already withdrawn. Process existing collections or disputes to completion after deadline. Never relabel a verified booking expired. Combine pending effective expiry and recorded expiry without duplicating either.

**Handover and disagreement**

1. Use booking.version on every pickup write. Issuing a code changes code metadata only, leaving booking.version stable. During PICKUP_CONFIRMED the booked recipient can request a code. Use a secure random generator and keyed digest bound to the pickup, with constant-time comparison. A new code invalidates the previous one. Expires at the earlier of ten minutes or the deadline. Allow one issue per minute and lock issuance and attempts for ten minutes after five failed tries. Persist counters even when the request fails, for example by committing a failure result then mapping it to 422 outside the transaction. A blocked attempt returns 429. Never log, store plaintext or return the code in any GET. Use no-store on login and code responses.
2. The booked donor submits the code plus actual handover quantity. Validate and consume once in the same transaction. Record server collection time and enter COLLECTED. A missing code, late handover or invalid state must never record a collection. A code alone is insufficient proof for reporting.
3. The recipient separately submits the actual quantity. Until submission omit the donor's evidence from recipient responses and notices. Require each initial amount to be positive, in the listing unit and at most the booking amount. Require a human note from any party entering less than reserved. Thus any mismatch already has a note. No handover means cancel before collection. Never silently clip a quantity.
4. Equal values become VERIFIED. Different values become DISPUTED with both original entries preserved and zero verified credit. Either side may propose a first correction with a reason and valid quantity. Then the opposite side can accept the latest revision or counter. The proposer cannot self-approve. Persist revisions. A stale revision returns 409. Acceptance sets verifiedQty once with both actors and verifiedAt. Any positive difference between reserved and verified is shortfall, never automatic new stock. VERIFIED, EXPIRED and CANCELLED bookings are terminal.
5. Show only legal actions. An initial proposal recipient sees CANCEL. The donor sees PROPOSE, ACCEPT and CANCEL if the proposed time remains valid. A confirmed donor sees COLLECT and CANCEL. A confirmed recipient sees ISSUE_CODE and CANCEL. Only the recipient sees VERIFY after collection. In a dispute use CORRECT and ACCEPT_CORRECTION according to revision ownership. Terminal bookings have no actions.

### Step 8 — Deliver notices and reproducible reports

- Notify the other party on request, counter, acceptance, cancellation, collection, dispute, correction or verification. Notify both on booking expiry, and the donor on unallocated expiry. Link to the relevant authorized record without embedding sensitive data. If a target is no longer available, explain and return to the list. Job 2 runs each minute and issues one URGENT notice per listing per approved recipient account in the same area when live stock has at most two hours left. Include newly published urgent lots. Enforce unique keys in MySQL on retries.
- Reports use [from,to) with a positive span up to 366 days. Group by unit with one row per matching unit. Never add unlike units or combine stages. Apply category to the food and optional status to the booking's current effective state. With a status filter omit listing-level listedQty and expiredQty, since inventory has no single booking status. Omit both for recipients too. Use the same query service and time cutoff rules for CSV and JSON. A donor sees their inventory and related bookings. A recipient sees only its own bookings.
- listedQty uses publication time and the latest published amount. reservedQty uses creation time and includes later cancellations as historical demand. collectedQty uses donor-reported amount at collection, even when unverified. disputedQty and disputedPickups count the reserved amount and count of still-disputed bookings collected in range. expiredQty uses the deadline and includes unallocated and expired held quantities once. Retain the event trail for withdrawn stock.
- verifiedQty, completedPickups, shortfallQty and avgMinutesToCollection use verifiedAt in range. Count distinct verified pickups. Average actual collection time minus listing publication time over those pickups, rounded to one decimal minute. Omit the average if none. Use zeros for applicable empty sums, empty rows for no matches. CSV is UTF-8 with a header, fixed schema, blank inapplicable cells, quoted/escaped fields and spreadsheet formula protection for any text. Include no personal data. Label verified collection accurately. It does not establish final consumption or social impact.

### Step 9 — Prove the contract with real scenarios

For every operation, add a positive test, an applicable invalid or unauthorized request and an ownership test where scoped. Check exact status, response DTO and persistent effects. For every write assert a rejected request leaves business state unchanged. Test code lockouts separately. Use real MySQL, independent transactions, a synchronized start for races and a controllable clock. No timing sleeps.

| Test | Required result |
|---|---|
| Onboarding | A pending user gets 403 on business calls. A reviewer rejects one application and approves another. Only approved accounts can work. Reviewer injection, replayed review and disabled or expired credentials fail. |
| Privacy | A second donor cannot edit another donor's lot. A second recipient cannot view another booking, inbox or evidence. Counts, contact, address, exports and logs obey the same boundaries. |
| Terms | Editing food details invalidates an old offer. Booking alone leaves termsVersion stable. After the first booking edits fail. Test precision, missing storage, allergen exclusions and deadline equality. |
| Allocation race | Publish 10 kg. Race two 7 kg requests with separate keys. One 201, one 409, exactly 3 kg remain. Repeat the winning key concurrently. Still one booking and one request notice. Changed payload with that key fails. |
| Independent bookings | Reserve the other 3 kg. Cancel it twice. Exactly 3 kg return. A late job or repeated cancellation cannot release them again. Also test close then cancel and the collection versus cancellation race. |
| Scheduling and codes | Counter a time, reject stale acceptance, accept the latest. Verify one pickup. Test leading zero, wrong actor, expiry, rotation, five failures, lockout, retry after lockout and double consumption. |
| Reconciliation | Using the 7 kg booking above, collect before deadline. Donor enters 7 kg and recipient 6 kg with a note. Verified stays 0. Expire the remaining 3 kg once. After deadline propose 6 kg, block self-approval and stale revision, then accept from the other side. |
| Report arithmetic | Across that entire scenario expect 10 listed, 10 historically reserved, 7 donor-collected, 6 verified, 1 shortfall, 3 expired and 1 completed pickup. Independently prove the equal-quantity path, separate PIECE totals, zero rows, time boundaries, status filters, CSV parity and no join multiplication. |
| Background processing | At the deadline block all inventory actions with jobs stopped. Repeated jobs produce the same totals and no duplicate alerts. Expire still-held amounts separately, including a booking on a closed offer. |

**Gate B** — Compare the running dev OpenAPI document with the 26 operations below the /api prefix. Compare methods, full paths, required fields, auth, query parameters, success/error statuses and content types. Resolve differences. Generate a Postman collection covering all operations with environment variables, saved IDs and negative cases. Confirm every API call needed for the UI is available. Do not proceed on happy-path mocks.

## 3. Required UI only

### Step 10 — Build five task-focused areas

Use React, TypeScript, Vite, React Router, Axios, Material UI and one Recharts comparison chart. Use a shared typed API client, a small auth context and local form state. Keep the token only in memory. Logout clears it and all private state. Reload or expiry requires login again. Never send real credentials to third parties. Do not add new backend operations for UI convenience.

| UI area and client routes | Operations | Required behavior |
|---|---|---|
| Access and review · /login, /register, /status, /review | 01–05 | Sign in, request an organization account, show the decision and rejection reason, review pending requests with a confirmation step. Redirect by role. |
| Donor inventory · /donor, /donor/new, /donor/:id | 06–10, 12, 14 | Show active and historical lots, remaining vs published amount, deadline and pending requests. Reuse one form for drafts and edits. Preview before publishing. Explain the reason for locked editing and the effect of closing. |
| Recipient discovery · /discover, /discover/:id | 11–13 | Earliest deadline first. Food, quantity, unit, area, storage, allergen declaration and pickup deadline visible. Filter, review terms and submit quantity and local pickup time in one form. |
| Shared pickups · /pickups, /pickups/:id | 14–22 | Show the next required action, booked quantity and current proposal. Support counter, accept, cancel, code, collection, independent receipt and correction. Show both amounts only after both submit. |
| Activity · header inbox and /reports | 23–26 | Unread count, scoped deep links, read action, date/category/status filters, per-unit sections, verified total, one stage comparison with equivalent table, open dispute count and CSV using identical filters. |

Use a light neutral background, dark legible text, restrained green primary actions, meaningful empty states, accessible labels, focus visibility and status text independent of color. Show local timestamps with zone and exact deadline beside any countdown. Display “Donors provide food information. Recipients must inspect food at pickup.” on offer and handover views.

Disable duplicate submits. Reuse a reservation key for network retries of the same intent. Generate a new key after edits or a new intent. On 409 refresh the correct detail, preserve safe input and require review of new terms or stock. If the listing disappeared, explain why and return to discovery. On 422 focus the offending field. On 429 show when to retry. On uncertain write outcomes refetch state before offering another action. Refetch after writes. Never simulate status or compute report totals on the client.

### Step 11 — Finish and demonstrate

- Run lint, type checks, frontend tests, production build and Maven verify. Run browser tests with the real backend and MySQL for full success, competing reservations and disagreement resolution. Inspect desktop and mobile layouts, keyboard flow and error recovery.
- Supply a dev-only fixture with one reviewer, one donor, two recipients, a pending applicant and fresh relative deadlines. Load secrets locally. Document clean startup, reset, migration and demo steps for Windows and Unix. Include a small ER diagram, request-flow diagram, API contract, Postman files, screenshots from actual runs, test evidence and limitations. Explain why a booking has its own lifecycle and why reports use verification time.
- Finish with changed files, commands, results, remaining limitations and a short demo script. Identify skipped checks explicitly. Do not publish, deploy, fabricate evidence or add further features. Stop when the workflow and tests above pass.
