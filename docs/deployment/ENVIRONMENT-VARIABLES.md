# FoodBridge service settings

[The example file](../../.env.render.example) separates the two services. Its hostnames cannot route. Configure each section on the named service. Never upload the laptop's .env, test credentials, or database.

## foodbridge-backend

| Variable | Setting |
|---|---|
| SPRING_PROFILES_ACTIVE | Use `render,cloud-demo` for a dedicated synthetic demo only. Use `render` without fixtures. Never mix local, demo or test with render. |
| PORT | Render supplies it. The process binds all interfaces and defaults to 8080 outside Render. |
| DB_URL | Supply the full JDBC URL once. Use the actual provider endpoint, port and isolated schema, for example `jdbc:mysql://db.example.invalid:3306/foodbridge_demo?sslMode=VERIFY_IDENTITY`. Keep credentials out of the URL. |
| DB_USER, DB_PASSWORD | Use a dedicated schema account. Keep administrator credentials off the application service. |
| UI_ORIGINS | Set exactly `https://foodbridge-frontend-jssf.onrender.com` with no slash or path. Change this if the site origin changes. |
| JWT_KEY, PICKUP_KEY | Independent, stable, randomly generated keys of at least 32 bytes each. The Blueprint generates these on creation. Preserve them through updates. |
| REVIEWER_EMAIL, REVIEWER_PASSWORD | The demo uses reviewer@example.test and a separately generated password. The ordered startup runner creates the reviewer only when absent. |
| DEMO_PASSWORD | Generated separately for the synthetic members. Required with cloud-demo. Passwords must have at least 12 characters within 72 UTF-8 bytes. |
| LOGIN_LIMIT, REGISTER_LIMIT | Optional. Defaults are 30 and 10 attempts per minute per observed remote address per instance. Shared proxies can share a limit. |
| ACCESS_TOKEN_TTL, PERSISTENT_SESSION_TTL | Optional. Defaults are `15m` and `7d`. Access tokens are restricted to 30 seconds through 30 minutes; persistent sessions are restricted to 1 hour through 30 days. |

Render owns the environment values. Authorized operators can access generated credentials in the backend's Environment settings after provisioning. Keep a recovery copy in the owner's password manager. Never copy secrets into CLI flags, screenshots, browser storage, tickets or Git. JWT rotation ends active sessions. Pickup key rotation invalidates outstanding codes. Updating a password variable alone never changes an existing password hash. Plan a separate authorized account recovery if necessary.

For external MySQL, require TLS hostname and chain verification. Use a CA in the Java trust store or mount the provider's trusted CA store as a Render secret file and configure the MySQL driver to use it. Allow only the backend's [outbound ranges](https://render.com/docs/outbound-ip-addresses) and authorized maintenance sources. Verify network reachability, CA, DNS and port before any migration. Reject a root user, mixed-use schema, disabled foreign keys or an unrestricted public listener. Do not define MYSQL_* or SPRING_DATASOURCE_* overrides alongside DB_* on Render. The local runner has its own isolated configuration.

## foodbridge-frontend

Use Node 22.22.0 and set only the public API location in VITE_API_URL. The value must be the actual backend HTTPS origin followed by `/api`, without a trailing slash. Rebuild the site after changing it. For the Render subdomain, a production build without this value disables account submission. Local Vite uses /api with a development proxy. Nothing under VITE_* is confidential.
