# FoodBridge

FoodBridge models direct pickup between approved organizations. A donor publishes a lot. Recipients reserve portions, negotiate pickup times and record their own measurements. Agreement determines the verified quantity.

Approved recipients can optionally rate their completed handover experience. Donors have private feedback and quantity-dispute workspaces. See [feedback and dispute management](docs/feedback-disputes.md) for eligibility, endpoints, migration details, screenshots and local verification.

The React collection desk uses one Spring Boot API with MySQL. See the [Render runbook](docs/deployment/RENDER-DEPLOYMENT.md), [environment settings](docs/deployment/ENVIRONMENT-VARIABLES.md), [verification record](docs/deployment/VERIFICATION.md) and [mentor guide](docs/deployment/DEMO-GUIDE.md). The original [partial run](docs/evidence/backend-partial.txt) is historical.

## Quick start with installed MySQL binaries

Use a JDK that targets Java 21, MySQL Server 8 binaries, Node 22.12+ and npm. Run as a regular user. Keep the existing ignored .env private. On a fresh clone run `node scripts/local-env.mjs` once from the repository root. It refuses to replace an existing file. Ensure no other server owns 8080 or 5173. Use separate terminals.

1. From the root, run `node scripts/verify-mysql.mjs`. This builds the JAR and runs both gates against a new private instance. On Unix set MYSQL_BIN to the directory containing mysqld and mysqladmin if they are outside PATH.
2. From the root, run `node scripts/verify-mysql.mjs --rehearse`. Wait for startup and the fixture to finish. This uses an isolated foodbridge_demo schema, a random loopback port and fresh signing keys. It reads the synthetic example.test reviewer identity and two passwords from .env. It does not connect to an installed database service. Keep this terminal running.
3. In another terminal run `cd frontend`, `npm ci` and `npm run dev`. On Windows use `npm.cmd` if PowerShell blocks npm.ps1. Visit [FoodBridge](http://localhost:5173/login) with the synthetic accounts in the mentor guide. Use localhost for the frontend so the origin matches UI_ORIGINS. The Vite proxy forwards /api once to loopback port 8080. Leave VITE_API_URL unset locally. On Render set it to the deployed HTTPS API ending in /api. Never place secrets in VITE variables.
4. Stop Vite and the rehearsal with Ctrl+C. Alternatively create an empty file named stop inside the exact rehearsal directory printed at startup and wait for the shutdown message. Each new rehearsal starts empty, preserving previous data directories under ignored .local. Stop the running JAR before rebuilding on Windows. Keep .local private and exclude it from shared archives.

These commands work from Windows and Unix shells. The Compose and Maven alternatives below are for an independently configured database. Choose one startup method at a time.

## Frontend and full-stack checks

From frontend run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. Regenerate types after changing the contract with `npx openapi-typescript ../docs/FoodBridge-OpenAPI.yaml -o src/schema.ts`.

With Chrome installed, both servers running and a disposable fixture, run `npm run browser`, then `node tests/views.mjs` and `node tests/boundaries.mjs`. They create synthetic transactions, capture views and exercise lost responses, concurrency, focus, validation and zoom. Run once per fresh fixture for predictable history. Use a separate fresh rehearsal for Postman. Do not upload the environment or run these scripts against shared data.

Approved donors can save recurring food details from **Templates** in the donor dashboard. A template includes donor reference notes and reusable listing fields, but never stores preparation, best-before, or pickup timestamps. **Use template** opens the normal listing editor with a fresh, unpublished draft workflow; review the quantity and food details and enter current dates before saving.

## Prerequisites

Use JDK 21, the included Apache Maven Wrapper, and access to Maven Central or a populated Maven cache. The POM pins [Spring Boot 3.5.16](https://spring.io/blog/2026/06/25/spring-boot-3-5-16-available-now/) and [springdoc 2.8.17](https://central.sonatype.com/artifact/org.springdoc/springdoc-openapi-starter-webmvc-ui/2.8.17). This is a local demonstration with synthetic data. The Spring Boot 3.5 community release line has ended.

The default test path uses Docker and Testcontainers MySQL 8.4.8. The optional local runner uses installed MySQL 8 binaries and Node.js 20 or newer. It creates an isolated MySQL instance and never connects to a system service. Run the commands from the repository root unless specified.

## Verify the backend first

With Docker running, use PowerShell on Windows.

```powershell
Set-Location backend
.\mvnw.cmd -B verify
if ($LASTEXITCODE -eq 0) { .\mvnw.cmd -B "-Dtest=ContractCheck" test }
Set-Location ..
```

On Unix, run the following.

```sh
(cd backend && sh mvnw -B verify && sh mvnw -B -Dtest=ContractCheck test)
```

Gate A runs Surefire unit tests and Failsafe integration tests named `*IT` with MockMvc. Flyway and Hibernate run during application startup. Check `backend/target/surefire-reports` and `backend/target/failsafe-reports`. Gate B starts a real HTTP server on a random port with development documentation enabled and compares `/v3/api-docs` to the supplied YAML. Run the Postman workflow against the local fixture after both checks succeed.

### Local MySQL without Docker

On Windows with MySQL Server 8.0 installed in the default directory, use this alternative. Set `MYSQL_BIN` only for a different binary directory.

```powershell
$env:MAVEN_USER_HOME="$PWD\.local\maven"
$env:MAVEN_OPTS="-Dmaven.repo.local=$env:MAVEN_USER_HOME\repository"
node scripts/verify-mysql.mjs
```

On Unix with MySQL binaries on the path, use `node scripts/verify-mysql.mjs` as a non-root user. If needed, set `MYSQL_BIN=/path/to/mysql/bin` before the command.

The runner initializes a private database on a free loopback port, creates test-only credentials and runs the same two gates in order. It shuts down its instance on exit. MySQL files and startup logs stay under an ignored `.local/verify-*` directory. Each invocation creates a new directory. If running Maven directly with an existing test server, supply `FB_TEST_URL`, `FB_TEST_USER` and `FB_TEST_PASSWORD` for a fresh, disposable database named `foodbridge_test`. Never point tests at a working database.

## Local demonstration

1. Run `node scripts/local-env.mjs` once to generate a private root `.env` from [.env.example](.env.example). It refuses to overwrite an existing file. Alternatively, supply independent random keys and passwords manually. Use at least 32 bytes for each signing key, and passwords of 12–72 characters within 72 UTF-8 bytes.
2. Run `docker compose up -d --wait mysql` from the root. It binds MySQL to loopback port 3307 by default. Alternatively, configure `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER` and `MYSQL_PASSWORD` for a new empty MySQL 8 schema, with privileges restricted to that schema.
3. Start the backend from the backend directory using one of the commands below. The local profile imports `../.env`. Use only `local` for reviewer provisioning without sample organizations. The optional `demo` fixture runs only alongside `local` on a database containing just the reviewer.

**Windows**

```powershell
Set-Location backend
.\mvnw.cmd "-Dspring-boot.run.profiles=local,demo" spring-boot:run
```

**Unix**

```sh
cd backend
sh mvnw -Dspring-boot.run.profiles=local,demo spring-boot:run
```

On startup, Flyway applies pending versioned migrations and Hibernate validates mapped entities. Add future migrations in dependency order. Leave applied scripts unchanged. Inspect the local [Swagger UI](http://127.0.0.1:8080/swagger-ui/index.html) or the [machine-readable document](http://127.0.0.1:8080/v3/api-docs). The API begins at `http://127.0.0.1:8080/api`. Login uses an in-memory short-lived bearer token and an HttpOnly persistent session cookie. Tokens expire after 15 minutes by default; the UI renews them while a valid persistent session remains. `ACCESS_TOKEN_TTL` and `PERSISTENT_SESSION_TTL` configure these bounds.

The local profile reads ../.env from the backend working directory. The normal JDBC configuration uses MYSQL_PORT (default 3307), MYSQL_DATABASE, MYSQL_USER and MYSQL_PASSWORD. Existing DB_URL, DB_USER and DB_PASSWORD overrides are supported. Check for stale overrides including SPRING_DATASOURCE_* before launching. Do not use a root login. Use a dedicated schema account and UTC session settings. Use separate reviewer and demo passwords. Keep the two random keys distinct. Local seeding requires local,demo and one provisioned reviewer. Changing .env does not reset existing accounts or refresh inventory.

Open Swagger without an Authorization header. Public GET access requires development configuration. If it returns 401, check the process owning 8080, working directory, local profile, copied resources and actual /v3/api-docs response. A protected call from Swagger needs a valid token. The UI already uses the /api server prefix.

The seed creates two sample offers with relative deadlines on first load. Normal registrations always start pending. A reviewer must perform an independent check before deciding. All credentials, organizations and food data used for demonstrations should be synthetic.

## Short API walkthrough

Import both Postman files into a local workspace. Keep the base URL on loopback. Fill in the environment's `reviewerPassword` and `demoPassword` locally and match `reviewerEmail` to the file. Do not sync secrets or save request and response history containing credentials. Run the collection in order against a clean demo dataset. Tokens and the pickup code use run-local variables. The collection saves resource IDs and versions, and exercises synthetic approvals, retries and negative cases.

1. Sign in as the reviewer. Inspect the pending sample's organization, contact and version. Use the reviewed version to record one decision.
2. As the donor, save and publish 10 kg. As two recipients, reserve 7 kg and 3 kg. Cancel the second request. The balance returns to 3 kg.
3. Counter and accept the first proposal from opposite sides. Use the returned `pickup.id` to request a code, then confirm collection of 7 kg as the donor.
4. Record an independent 6 kg receipt with a note. Verify that the dispute receives zero verified credit. Propose a 6 kg correction and accept from the other side.
5. Open both report formats with the same date range. Confirm 6 kg verified and 1 kg shortfall. The automated reconciliation test advances a controlled clock to expire the remaining 3 kg. The Postman sequence withdraws that balance to avoid waiting.

Stop the application with Ctrl+C. From the root, `docker compose down` retains data. For a **destructive reset of the local Compose demo only**, stop the application, run `docker compose down --volumes`, then start MySQL and the app again. This deletes the project's Compose database and refreshes the fixture deadlines. Leave unrelated databases intact.

## Limits

This build models direct pickup, area search, an in-app inbox and verified handover reporting. It excludes dispatch, drivers, location tracking, maps, chat, external notifications, uploads, photos, payment, estimates of meals or emissions, AI, public dashboards, generic administration, profile changes and password recovery. Persistent authentication uses bounded, rotating, server-side refresh sessions. Throttles are per instance. Quantities use three decimal places, and the database stores UTC instants to microsecond precision. This local demo makes no production-readiness, food certification, consumption or social-impact claim.

Donors provide food information. Recipients must inspect food at pickup.
