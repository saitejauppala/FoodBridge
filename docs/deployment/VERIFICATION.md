# Deployment evidence, 18 December 2026

**Partial deployment.** The public frontend is live. Sign-in and registration submission are disabled pending an actual API URL. The application is not ready for judging.

| Item | Observed result |
|---|---|
| Source | [Application revision 6360459](https://github.com/saitejauppala/FoodBridge/commit/63604596356eb3b320dc08efbc94a692ff8249eb), pushed normally to main and matched with git ls-remote |
| Render | Official Windows x64 CLI 2.45.0 authenticated to saiteja's workspace. Blueprint validation succeeded before and after site creation. [Blueprint plan](https://dashboard.render.com/blueprint/exs-dcibm6mgekts73eft050/sync/exe-dcibm76gekts73eft1r0) requested backend creation and adoption of the existing site. No sync approved. |
| Frontend | [Public login](https://foodbridge-frontend-jssf.onrender.com/login), service `srv-dcibds6gekts73eep67g`, deployment `dep-dcibnscipgvc738hlokg` live at 63604596356eb3b320dc08efbc94a692ff8249eb. GitHub clone and CLI promotion worked. Automatic deploy is configured but the second push produced no automatic deployment event. Confirm GitHub app access before relying on it. |
| Backend and database | No assigned backend URL, health URL, service ID or authorized persistent MySQL provider. Singapore is planned. No paid infrastructure was created. |

## Resumed deployment check

On 18 December 2026 the CLI authenticated to the same workspace and revalidated render.yaml. [Refreshed plan](https://dashboard.render.com/blueprint/exs-dcibm6mgekts73eft050/sync/exe-dcic2f5bedkc73eb6m50) at [69a195d](https://github.com/saitejauppala/FoodBridge/commit/69a195de590eef0fb21a133c6bea91ca95e6b80f) proposed one free Docker backend in Singapore, adoption of the existing site and a publish-path update. The pending local input for UI_ORIGINS matched the live site. DB_URL, DB_USER and DB_PASSWORD were unpopulated. The workspace had no environment groups, no FoodBridge API and no MySQL service. No sync was approved.

The static site still had NODE_VERSION only, with the existing rewrite intact. GET /login returned HTTP 200. The `--guarded` Chrome test confirmed the setup notice and disabled login and registration submission. All ten anonymous entry paths passed the six-width checks. No credentials were submitted to the public site.

The separate `--roles` check used a new local production bundle with a local proxy and disposable MySQL. Donor, recipient and reviewer logins reached /donor, /discover and /review respectively, and all three signed out. The packaged render,cloud-demo rehearsal separately passed both handovers, dispute resolution, reports, CSV and restart persistence. Both database inspections returned three successful migrations, eleven InnoDB tables, twenty-two foreign keys and two verified receipts. No cloud database or live authenticated results are implied.

## Public HTTPS observations

Chrome and the HTTP client received 200. The title, JavaScript, CSS and bridge SVG loaded. The UI uses system fonts. Chrome reused assets after successful 304 cache validation. The Render API returned the /* to /index.html rewrite. Direct loads passed for /, /login, /register, /status, /review, /donor, /donor/new, /discover, /pickups and /reports. Anonymous protected visits redirected to login, which reloaded successfully. Login and registration had visible submit controls and no horizontal overflow at 360, 390, 768, 1024, 1440 and 1920 pixels. The deployment guard blocked submission as intended.

Live API calls, CORS, authenticated layouts, dynamic routes with real IDs, role workflows, CSV, cloud migration history, sleep recovery and persistence are blocked pending MySQL and the backend.

## Independent test results

- Windows with MySQL 8.0.46 and JDK 25 targeting 21 passed 11 unit tests, 19 integration tests and 2 HTTP contract checks. The contract covers 26 business operations. Health was empty HTTP 200, unapproved preflight returned 403, protected access returned 401 and development documentation remained isolated.
- npm ci, lint, typecheck, all 15 Vitest tests and build passed. Vite 7.3.8 produced about 121 kB gzip for the main JavaScript, 56 kB for the material chunk, 112 kB for lazy reports and 4 kB for CSS. A separate HTTPS-configured build contained the expected API target and no loopback endpoint or tested secret names.
- [GitHub Actions Linux run](https://github.com/saitejauppala/FoodBridge/actions/runs/50227307232) passed both Maven gates on Java 21, built the root Dockerfile and ran the image with a 512 MiB limit against disposable MySQL 8.4.8. The script exercised login, bad credentials, authorization, pending registration, approval, 9 pieces listed, 6 reserved and 3 remaining, pickup acceptance, participant scope, code, collection, receipt, a separate 7 kg versus 6 kg dispute, correction, 1 kg shortfall, notifications, filtered reports and CSV. Verified receipts and read status survived an API container restart.
- The local packaged JAR ran twice under render,cloud-demo on isolated MySQL. V1–V3 applied once, validated on restart and yielded 11 InnoDB tables including Flyway history, 22 foreign keys, 5 organizations including the approved test applicant, 6 accounts, 4 lots and 2 verified receipts. Counts stayed constant after restart. No personal database was used.

- Local headless Chrome against the production Vite bundle and disposable local API passed the browser, views, boundaries and separate approval scripts. These covered rejection, approval, stale responses, competing reservations, matching and disputed handovers, inbox, CSV retry, reload, session expiry, report accessibility and network recovery. Donor and discovery had zero horizontal overflow at all six requested widths plus 320 px. This run used temporary test copies with added widths and redirected screenshots to preserve previous local evidence.

## Recheck after provisioning

Before provisioning, run `node frontend/tests/deployment.mjs https://foodbridge-frontend-jssf.onrender.com --guarded`. Once connected, run `node frontend/tests/deployment.mjs <site-origin> <api-origin> <listing-id> <reservation-id> --roles` with only DEMO_PASSWORD, REVIEWER_EMAIL and REVIEWER_PASSWORD supplied privately to the browser runner. Use verified origins only. The check requires enabled submission, a successful login POST to the expected backend for each role, correct landing routes and sign-out. It does not perform the business transactions below.

Follow the [runbook](RENDER-DEPLOYMENT.md) and [mentor guide](DEMO-GUIDE.md). Use the actual HTTPS origins without trailing slashes. With Chrome installed and frontend dependencies present, run `node frontend/tests/deployment.mjs <site-origin>` for the public checks. Append the API origin, real listing ID and real reservation ID to test health, documentation restrictions, CORS and the remaining deep links. Check direct refresh and reauthentication for each role.

On an isolated synthetic database only, supply the demo and reviewer credentials and UI_ORIGINS through a secure process environment. Run `node scripts/check-demo.mjs <api-origin> --create` once. It creates durable test records and stores only identifiers and the API origin in ignored .local. After a safe restart run the same command with `--verify` to check those records. Compare migration history, stock, verified amounts and fixture counts. Test expiration across a genuine idle interval, check the first read and subsequent job processing, then record the live deployment IDs, SHAs and results here. Never publish token-bearing traces, codes or passwords.
