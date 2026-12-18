# Operating FoodBridge on Render

See the [verification record](VERIFICATION.md) for what is live. The source is [saitejauppala/FoodBridge](https://github.com/saitejauppala/FoodBridge) on main. The [Blueprint](../../render.yaml) targets the existing static site and one free Docker service with an independently provisioned MySQL 8 database. It creates no database or paid disk.

| Component | Placement | Configuration |
|---|---|---|
| foodbridge-frontend | Render global CDN | [Static site](https://foodbridge-frontend-jssf.onrender.com), ID `srv-dcibds6gekts73eep67g`. Build in frontend with `npm ci && npm run build`, publish dist, rewrite /* to /index.html. Existing files take precedence. |
| foodbridge-backend | Singapore, planned | Root Dockerfile and context. Temurin Java 21, Maven Wrapper 3.9.11, Spring Boot 3.5.16 and non-root JRE. Public GET /health checks application readiness and a pooled database connection. Empty 200 when ready, 503 on failure. Swagger is disabled. |
| MySQL 8 | Prefer Singapore | External provider pending. Require persistent storage, InnoDB, utf8mb4, UTC, TLS and restricted network access. The four-connection Hikari pool needs additional headroom for maintenance and overlapping deployments. |

## Before promotion

Use the [official CLI](https://render.com/docs/cli) and check the current account before changes. The Windows installation used the official amd64 release and a verified SHA-256 digest. Open a new PowerShell terminal after a PATH change.

```powershell
render --version
render workspace current
render workspace set tea-d6aa8qmr433s738j7fg0
render services -o json
render blueprints list -o json
render blueprints validate render.yaml
node scripts/verify-mysql.mjs
node scripts/verify-mysql.mjs --check-render
Set-Location frontend
npm.cmd ci
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
Set-Location ..
```

Run `render login` in a browser only when authentication is missing. The local verification commands start new disposable MySQL instances. The second runs the packaged JAR twice with isolated credentials. The Linux workflow builds the container after tests and exercises it under a 512 MiB limit. Build manually with `docker build -t foodbridge:check .` at repository root. The resource outside backend is docs/FoodBridge-OpenAPI.yaml.

## Provision and connect

1. Confirm an isolated empty MySQL 8 schema and approved provider. Check version, TLS certificate, InnoDB, utf8mb4, foreign_key_checks, time zone, transaction support and quotas. Grant the dedicated user schema-local SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX and REFERENCES as needed by Flyway and the app. Keep credentials in [service settings](ENVIRONMENT-VARIABLES.md).
2. Reuse Blueprint `exs-dcibm6mgekts73eft050`. The initial plan uses adoption for the existing site and creation for the missing API. Blueprint auto-sync is off. Inspect the plan for unrelated changes and charges. Unapproved plans expire after 24 hours. Refresh with `render blueprints plan exs-dcibm6mgekts73eft050` before entering values, because replanning replaces the pending input file. Do not create duplicate services.
3. Provide DB_URL, DB_USER, DB_PASSWORD and UI_ORIGINS through the CLI's private manual-values input. Prefer a JSON array piped from a secret manager to `render blueprints approve exs-dcibm6mgekts73eft050 --manual-env-vars-file - --confirm`. Each object uses serviceType, serviceName, key and value from the plan. Do not approve empty fields. Render generates the four independent secrets once. Never enable local profiles or upload local data. CLI 2.45.0 omits Blueprints awaiting their first approval from `render blueprints list`. Use the known ID to plan again. Verify exactly one CreateService for foodbridge-backend and CaptureService for foodbridge-frontend on the first sync.
4. Inspect services, deployment status and sanitized logs. Verify Flyway V1 through V3, Hibernate validation, reviewer and fixture startup, then GET /health on the assigned URL. Use a secure provider session to check the queries below. Use approved private connectivity for database work.
5. Set VITE_API_URL on the existing static site via the [single-variable API](https://api-docs.render.com/reference/update-env-var) or Environment settings. Rebuild once. Confirm the exact approved origin and preflight methods. Review the [rewrite](https://render.com/docs/redirects-rewrites) before testing direct links.

```sql
SELECT VERSION(), @@foreign_key_checks, @@session.time_zone, @@character_set_database;
SELECT version, success FROM flyway_schema_history ORDER BY installed_rank;
SELECT table_name, engine, table_collation FROM information_schema.tables WHERE table_schema=DATABASE();
SELECT COUNT(*) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE();
SELECT decision, COUNT(*) FROM organization GROUP BY decision;
SELECT COUNT(*) FROM verification WHERE verified_at IS NOT NULL;
```

Expect ten business tables plus Flyway history, 22 foreign keys at V3 and successful migrations 1–3. Before additional registrations the fixture creates three approved organizations and one pending. Keep applied migrations immutable. Add forward-compatible versioned SQL. Investigate checksum failures against the actual deployed Git revision. Never clean a working schema.

## Evaluating a zero-cost database

[Seemi Cloud's MySQL 8 development tier](https://cloud.seemi.net/products/mysql) advertises a free base instance with 10 GB of persistent SSD and native MySQL TLS. Availability, region, network controls and billing must be checked in the authorized account. Select only a zero-cost configuration. Additional storage or backup capacity can incur charges. Verify the firewall supports Render's regional outbound ranges before opening access. Use the assigned DNS hostname and port. Do not expose an unrestricted listener.

For that provider, verify the [CA bundle and fingerprints](https://cloud.seemi.net/pki/) before using the root in a dedicated JDBC trust store. Scope trust to the database connection. Require `sslMode=VERIFY_IDENTITY`, supply the provider's trust store to Connector/J, and test a new connection before changing any live settings. A verified download alone does not prove server identity or database availability.

## Updates and recovery

Push reviewed changes normally to main. Inspect `render deploys list <service-id> -o json` for the target SHA. If no deployment is pending or live for that change, use `render deploys create <service-id> --wait`. Check `render logs --resources <service-id> --limit 80` privately before retrying failures. Confirm the [Render GitHub app](https://render.com/docs/github) has repository access if automatic deploys are missing. A successful clone alone does not verify push delivery.

For build failures, check Linux import case, npm lockfile, Maven Central, wrapper LF endings, Docker inputs and JAR resources. For 502 or 503 inspect PORT binding, memory, migration failures, DB account grants, allowlist and CA trust. For 401 inspect token expiry and account activation. For CORS check the site origin and a single /api suffix. For SPA 404s check the rewrite and dist path.

Before changes, take encrypted logical backups with a dedicated backup account. Schedule them daily outside the application, monitor success and test recovery into a new isolated schema. For example, use a protected client option file with TLS identity checks and run `mysqldump --defaults-extra-file=client.cnf --single-transaction --quick --no-tablespaces --set-gtid-purged=OFF --result-file=backup.sql foodbridge_demo` on a secure maintenance host. Encrypt and transfer off-host promptly, restrict retention and keep backups out of Git. Restore with the mysql client's SOURCE command in a new schema, check counts, constraints and migration history, verify readiness and receipts, then switch configuration during a maintenance window. Retain the prior database until verified.

For application rollback, use a compatible known-good revision and retain stable secrets. Prefer a reviewed revert on main, or a Render rollback for immediate recovery. Check auto-deploy settings afterward. Never roll back a schema by deleting migration records. Rehearse restoration separately if code and schema are incompatible.

The [free web plan](https://render.com/docs/free) sleeps after 15 idle minutes. Cold starts may take a minute. Workspace limits include 750 shared free instance hours per month, bandwidth and build minutes. Sleeping pauses the minute jobs. Queries derive expiry at the deadline, and bounded jobs process outstanding records on waking. No keep-alive is needed. [Render MySQL](https://render.com/hosting/mysql) would require separate approval for a paid private service and a persistent /var/lib/mysql disk. Use logical backups for recovery.
