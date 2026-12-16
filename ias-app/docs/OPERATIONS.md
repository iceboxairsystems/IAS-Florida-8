# Operations

How to run, configure, monitor, back up and restore the IAS Florida platform.
Audience: whoever deploys and looks after the servers (and the owner, for the
accounts in "What the owner must set up").

## 1. Processes

One codebase (`apps/api`), two processes, one PostgreSQL database:

| Process | Command (production image) | Command (development) | Does |
|---|---|---|---|
| API | `node apps/api/dist/server.js` | `npm run dev:api` | HTTP API for both apps, Stripe and Twilio webhooks |
| Worker | `node apps/api/dist/worker.js` | `npm run worker -w @ias/api` | Sends messages, reminders, autopay, estimate expiry, cleanup, daily backups |
| Migrations | `node apps/api/dist/db/migrate.js` | `npm run db:migrate -w @ias/api` | Applies schema migrations, then the integrity guards (`src/db/sql/guards.sql`) |
| Provision | `node apps/api/dist/db/provision.js --via pg --owner "Name <email>"` | `npm run db:provision -w @ias/api -- ...` | Everything a production database needs in one idempotent command: migrations (recorded like `db:migrate`), guards, Supabase hardening (RLS plus an event trigger that keeps it on, no privileges for PUBLIC or the Data API roles, private buckets, Data API off, SSL enforcement on), settings + price book, owner accounts with invite links, verification. `--via supabase --project <ref>` runs it over HTTPS through the Supabase Management API (no TCP needed). See section 3. |
| Seed | `node apps/api/dist/seed.js` | `npm run db:seed -w @ias/api` | Default settings + price book; `SEED_DEMO=true` adds demo data (never in production) |
| First owner | `node apps/api/dist/create-owner.js --email ... --name ...` | `npm run create-owner -w @ias/api -- ...` | Prints a one-time invite link for the first owner (`db:provision --owner` does the same for several owners) |

Both processes can run together in one container (`infra/start.sh`), or as two
services. Running several workers is safe: each scheduled task takes a
PostgreSQL advisory lock, so only one of them runs it at a time; one worker runs
at most `WORKER_POOL_MAX / 2` tasks at a time (each holds its lock connection
plus one for queries), the rest start on the following 5-second ticks.

Two ways to build a database, one result: migrated databases (Supabase, the local
launcher's embedded PostgreSQL) carry `drizzle.__drizzle_migrations`, while
`scripts/dev-reset-db.sh` builds the shared development database with
`drizzle-kit push` and has no journal, so `db:migrate` is not for it. Both paths
end with the same catalog (columns, constraints, foreign keys, indexes, enums,
triggers; compared after migration 0003), and `drizzle-kit check` guards the
migration folder.

### Worker schedule

Times are local (`timezone` in Settings, America/New_York). Each run is recorded
in `scheduled_task_runs` (visible in the team app: `GET /team/system/status`).
A failing task is logged and recorded; the others keep running.

| Task | When | What |
|---|---|---|
| `outbox` | every 15 s | Sends queued SMS / email / push (batches, `FOR UPDATE SKIP LOCKED`, retries 1-2-4-8 min, max 5 attempts, never sends twice) |
| `autopay` | every 10 min | Charges invoices queued for autopay (payments module) |
| `visit-reminders` | hourly, 9 AM–8 PM | "Your visit is tomorrow" for every scheduled job of the next local day (once per job and date) |
| `expire-estimates` | hourly | Sent estimates past their validity become `expired` |
| `maintenance-reminders` | daily 09:10 | Membership maintenance visits coming due |
| `backup` | daily 03:00 (+ "Back up now") | Encrypted database backup to the backup bucket |
| `cleanup` | daily 04:30 | Expired sessions, codes and links (security module's `purgeExpiredAuthRecords`), phones not seen in 9 months |

Daily tasks catch up: if the worker was down at 3 AM, the backup runs as soon as it starts.

## 2. Environment variables

Set them in the host's secret manager (Render: environment groups). Never commit
real values. `apps/api/.env.example` is the development template. Empty values
(`VAR=`) count as unset.

### Core

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | yes | `production` on servers. Production refuses to start with console SMS/email, local file storage or missing Stripe keys. |
| `DATABASE_URL` | yes | Supabase session pooler: `postgresql://postgres.<ref>:<DB PASSWORD>@aws-2-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require` (see "Database connection" in section 3). `sslmode` is honored by the app: `require` = TLS without certificate verification (a warning is logged once), `verify-full` = verified with `DATABASE_SSL_CA`. |
| `DATABASE_SSL_CA` | no | The provider's CA certificate (PEM text, or base64 of it) for `sslmode=verify-full`. Supabase: Project Settings → Database → SSL configuration → Download certificate. Also handed to `pg_dump`/`pg_restore` (as `PGSSLROOTCERT`) for the backups. |
| `DATABASE_POOL_MAX` | no | API connections, default **5**. `WORKER_POOL_MAX`: worker connections, default **4** (two tasks at a time, each with its lock connection plus one for queries). Both set per service in `infra/render.yaml`; see "Connection budget" in section 3 before raising them. |
| `APP_ENCRYPTION_KEY`, `APP_HMAC_KEY` | yes | `openssl rand -base64 32` each, different. **Back them up with the backup key**: a restored database needs the same keys (two-step secrets, codes). |
| `PORT`, `HOST`, `LOG_LEVEL`, `TRUST_PROXY` | no | `TRUST_PROXY=1` behind Render's load balancer. `HOST` defaults to `127.0.0.1` outside production (a developer or demo machine never exposes the API to its network); the Docker image sets `HOST=0.0.0.0`, and production defaults to it. |
| `CORS_ORIGINS`, `PUBLIC_CLIENT_APP_URL`, `PUBLIC_TEAM_APP_URL` | yes | App URLs; Capacitor apps add `capacitor://localhost,https://localhost` |
| `STRIPE_*` | yes | See the payments module |
| `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | yes | Supabase Storage for photos, signatures and PDFs (private bucket `SUPABASE_FILES_BUCKET`, default `ias-files`, created by `db:provision`). `SUPABASE_URL` = `https://<ref>.supabase.co`; the service_role key is in Project Settings → API (server only, never in the apps). Backups go to `SUPABASE_BACKUPS_BUCKET` (default `ias-backups`). |
| `STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION=auto` | alternative | Any S3-compatible bucket (Cloudflare R2) instead of Supabase Storage. Production refuses `STORAGE_DRIVER=local`. |

### Messages

| Variable | Required | Notes |
|---|---|---|
| `SMS_PROVIDER` | yes | `twilio` in production, `console` in development (prints messages, including sign-in codes, to the worker log) |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | yes | Twilio Console → Account info |
| `TWILIO_MESSAGING_SERVICE_SID` | yes* | Recommended (carries the A2P 10DLC campaign and opt-out handling). *Or `TWILIO_FROM_NUMBER`. |
| `PUBLIC_API_URL` | yes | Public base URL of the API exactly as browsers and Twilio reach it, e.g. `https://api.iasflorida.com` (no path). Used to verify Twilio's signatures (without it the SMS webhook answers 503) and to make file and PDF links absolute. Leave it empty wherever the apps reach the API through their own origin (the local demo and the e2e suite proxy `/api`): links then stay relative, and the apps' content security policy only allows images from their own origin and `VITE_API_URL`. |
| `EMAIL_PROVIDER` | yes | `smtp` in production |
| `SMTP_URL` | yes | e.g. `smtps://USER:PASS@smtp.postmarkapp.com:465` |
| `EMAIL_FROM` | no | Default `IAS Florida <no-reply@iasflorida.com>`; replies go to `jobs@iasflorida.com` (Reply-To) |

### Push notifications (optional until the apps are in the stores)

| Variable | Notes |
|---|---|
| `PUSH_PROVIDER` | `off` (default: push messages are recorded as skipped "push_not_configured"), `console` (development), `native` |
| `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` | Apple Developer → Keys → APNs key (.p8). The key as PEM text or base64 of the file. |
| `APNS_CLIENT_BUNDLE_ID`, `APNS_TEAM_BUNDLE_ID` | Bundle ids of the client and team iPhone apps |
| `APNS_SANDBOX` | `true` only for builds installed from Xcode |
| `FCM_SERVICE_ACCOUNT_JSON` | Firebase service account JSON (or base64 of it) for Android |

### Backups

| Variable | Required | Notes |
|---|---|---|
| `BACKUP_ENCRYPTION_KEY` | yes | `openssl rand -base64 32`. **Without it no backup can ever be read.** Keep a copy in the owner's password manager and one offline. |
| `BACKUP_S3_BUCKET` | S3 only | With `STORAGE_DRIVER=supabase` nothing else is needed: backups go to the private Supabase bucket `SUPABASE_BACKUPS_BUCKET`. With R2, a separate bucket, e.g. `ias-backups` (same `S3_ENDPOINT`); if both are set, the S3 bucket wins. |
| `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | S3 only | An R2 token limited to the backup bucket (falls back to the `S3_*` keys) |
| `BACKUP_RETENTION_DAYS` | no | Default 35. The newest 7 files are always kept. |
| `BACKUP_HEARTBEAT_URL` | recommended | Healthchecks.io (or similar) URL pinged after each good backup; `/fail` is called on failure |
| `PG_BIN_DIR` | no | Folder with `pg_dump`/`pg_restore` (the Docker image sets `/usr/lib/postgresql/17/bin`) |

## 3. Deploying (Render + Supabase)

The production database and the files live in the owner's **Supabase** project
(`IAS APP`, ref `nuxgncnfmuabxlgfsvvy`, region `us-east-1`, PostgreSQL 17); the
API and the worker run on **Render** (Virginia). The owner-facing version of
this section, in Spanish, is `docs/SUPABASE.md`. Cloudflare R2 + another
Postgres provider remain possible (`STORAGE_DRIVER=s3`, any `DATABASE_URL`).

1. **Secrets**: generate `APP_ENCRYPTION_KEY`, `APP_HMAC_KEY`, `BACKUP_ENCRYPTION_KEY` (`openssl rand -base64 32`), store all three in the owner's password manager.
2. **Provision the database** (idempotent; run it again after every schema change, or let `db:migrate` run before each deploy):
   ```bash
   # From any machine with the repository, through the Supabase Management API (HTTPS only).
   # SUPABASE_ACCESS_TOKEN: a personal access token (supabase.com/dashboard/account/tokens), or unset behind a proxy that injects it.
   npm run db:provision -w @ias/api -- --via supabase --project nuxgncnfmuabxlgfsvvy \
     --owner "Anthony Acosta <anthonyacosta678@gmail.com>" --owner "Oscar Carmona <oscarcarmona@iasflorida.com>" \
     --invites-file owner-invites.txt     # links go to this file (mode 600) instead of the terminal
   # Or with a direct connection (DATABASE_URL or --database-url): node apps/api/dist/db/provision.js --via pg --owner ...
   ```
   It applies the migrations (recorded exactly like `db:migrate`, which is then a no-op), the guards, the Supabase hardening, the settings and price book seeds, the owner accounts (active, role owner, no password; each gets a single-use 72 h invite link, re-issued only with `--reissue-invites`) and prints a verification report; exit code 1 when anything is missing. Run it **without `--owner`** when you only want to apply a schema or hardening change: an owner whose invite expired would otherwise get a new link (that is the hand-over step, not a side effect). Behind a corporate proxy, Node's `fetch` needs `NODE_USE_ENV_PROXY=1`.

   The Supabase hardening, every step idempotent and checked by the report (16 December 2026 run: all `[ok]`, network restrictions `[warn]`):
   - row level security on every table in `public`, and the event trigger `ias_ensure_rls` (function `public.ias_rls_auto_enable`) that turns it on for any table created later outside provisioning;
   - no privilege for **PUBLIC** or the Data API roles `anon`/`authenticated`/`service_role` on the `public` and `drizzle` schemas (USAGE included: Supabase grants it to everyone by default), their tables, sequences and functions, now and by default for new objects. Only `postgres` (the app's role, owner of everything) keeps access; `dashboard_user` loses USAGE on `public` too, which the dashboard does not need (its SQL editor and table editor run as `postgres`): `GRANT USAGE ON SCHEMA public TO dashboard_user;` is the one-line undo if some dashboard page ever needs it;
   - the leftover QA schema `ias_probe` dropped; schemas that are not in the repository are reported;
   - the private buckets `ias-files` and `ias-backups`;
   - through the Management API (only with `--via supabase`): the **Data API turned off** (`PATCH /v1/projects/<ref>/postgrest` with an empty `db_schema`, exactly what the dashboard toggle and the Supabase CLI do; `--data-api keep` only reports it) and **SSL enforcement turned on** (`PUT /v1/projects/<ref>/ssl-enforcement`; `--ssl-enforcement keep` only reports it); the network restrictions and the pooler's pool size are read for the report.

   Secret hygiene: `GET /v1/projects/<ref>/postgrest` returns the project's **JWT secret** next to the Data API setting. `db:provision` keeps only `db_schema` and never quotes that response in logs or errors; never run that GET by hand in a terminal or chat whose output is stored (see docs/SECURITY.md, section 11, for the rotation it caused once).
3. **Data API**: off since 16 December 2026, by `db:provision` (report line `[ok] Data API: Data API off (no exposed schema)`). The app never uses it (it connects to Postgres directly and to Supabase Storage); RLS and the revoked privileges would make it return nothing anyway. To turn it back on for some reason: `--data-api keep` on later runs, then the dashboard (Project Settings → Data API) or `PATCH /postgrest` with `db_schema: "public"`.
4. **Database connection for Render** (`DATABASE_URL`):
   ```
   postgresql://postgres.nuxgncnfmuabxlgfsvvy:<DB PASSWORD>@aws-2-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require
   ```
   - **Session pooler, port 5432**, not the transaction pooler (6543): the worker takes session-level advisory locks (`pg_try_advisory_lock`) so only one worker runs each task, and the app sets `statement_timeout` per connection; both need a dedicated server connection for the life of the client connection, which only session mode gives. Prepared statements and `SET` also work there.
   - **Connection budget.** In session mode every client connection holds one server connection, and Supavisor keeps **15** server connections per user/database pair on the Nano and Micro compute tiers (`default_pool_size`, Project Settings → Database → Connection pooling; the report line `connection pooler` shows the current value). The project's `max_connections` is 60, of which Supabase's own services use some. The limiting number is therefore 15, not the 200 client connections of the pooler:

     | Who | Server connections | Why |
     |---|---|---|
     | API (`DATABASE_POOL_MAX`) | 5 | Short queries; node-postgres queues requests when all 5 are busy and gives up after 10 s |
     | Worker (`WORKER_POOL_MAX`) | 4 | At most 2 tasks at a time (`maxConcurrent = WORKER_POOL_MAX / 2`), each with its lock connection plus one for queries |
     | Pre-deploy migration (`preDeployCommand`) | 1 | Runs while the old API and the worker are still up |
     | **Steady state** | **9 of 15** | |
     | Deploy overlap (old API 5 + new API 5 + worker 4 + migration 1) | 15 of 15 | Render starts the new instance before stopping the old one; pools open lazily and idle connections close after 30 s, so the real peak is lower |
     | `db:provision --via pg` next to the steady state | 2 (11 of 15) | `--via supabase` uses the Management API, not the pooler |

     Raising either pool only makes sense together with a bigger `default_pool_size` (Micro and above keep 15 by default; the dashboard allows more, within `max_connections`) or a larger compute tier.
   - **SSL enforcement** is on (by `db:provision`): the database refuses unencrypted connections; the app already connects with TLS (`sslmode=require`; `verify-full` + `DATABASE_SSL_CA` recommended).
   - **Network restrictions (go-live step).** The database still accepts connections from any address (`[warn] network restrictions`); only the password protects it until then. After the first Render deploy, read each service's static outbound IPs (Render dashboard → the service → **Connect** → **Outbound**; both services list the same three addresses per region) and allow them plus the operator's IP for `psql`: dashboard → Project Settings → Database → **Network Restrictions** → Add, or `POST /v1/projects/<ref>/network-restrictions/apply` with `{"dbAllowedCidrs":["<ip>/32", ...],"dbAllowedCidrsV6":[]}`. Provisioning through `--via supabase` and the dashboard keep working (they do not use the database port); `db:provision --via pg` and restores need a listed address. Re-check the list when Render changes a region or its IP ranges (it announces them).
   - **Not the direct host** `db.nuxgncnfmuabxlgfsvvy.supabase.co`: it resolves to IPv6 only (the IPv4 add-on costs extra) and Render's outbound traffic is IPv4. The pooler host is IPv4.
   - `sslmode=require` encrypts without verifying the certificate (the app logs one warning). For `verify-full`, download Supabase's CA (Project Settings → Database → SSL configuration) and set `DATABASE_SSL_CA` to its text.
   - The password is the project's database password (Project Settings → Database → Reset database password if lost). URL-encode special characters (`@` → `%40`, `#` → `%23`, `/` → `%2F`).
5. **Services**: `infra/render.yaml` describes the API and the worker (Docker image `infra/Dockerfile`, which includes `pg_dump` 17). Copy it to the repository root or create the services by hand. Migrations run before each deploy (`preDeployCommand`). Fill the `ias-secrets` group: `DATABASE_URL` (above), `SUPABASE_URL=https://nuxgncnfmuabxlgfsvvy.supabase.co`, `SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API → service_role; server only), the three keys from step 1, Stripe, Twilio, SMTP.
6. **Invite links**: send each owner their link from step 2 privately (single use, 72 h). They choose a password and set up two-step verification. Re-run step 2 with `--reissue-invites` if a link expired.
7. **Twilio webhook**: Messaging Service → Integration → "Send a webhook", incoming messages to `https://api.iasflorida.com/api/v1/webhooks/twilio/sms` (HTTP POST).
8. **Checks**: `GET https://api.iasflorida.com/api/v1/health` returns `{"status":"ok"}`; in the team app send a test message to yourself (Settings → Messages → Test); press "Back up now" and see the backup listed in Supabase Storage → `ias-backups`.

Image build: `docker build -f infra/Dockerfile -t ias-api .` from `ias-app/`.

**Supabase plan**: the project starts on the Free plan (500 MB database, 1 GB storage, 50 MB per file, paused after a week without traffic, no point-in-time recovery). Upgrade to **Pro ($25/month)** before go-live: 8 GB database, 100 GB storage, daily Supabase backups (7 days) in addition to ours, no pausing. Our encrypted backups work on both plans.

### 3b. Private hosted demo for invited testers (not production)

A throw-away copy of both apps with demo data, for a few invited people: the Blueprint
`render.yaml` at the **repository root** (free plan; step-by-step guide in Spanish:
`docs/DEMO-RENDER.md`). It never creates or changes the production services above.

- **Resources**: a free Render Postgres closed to the internet (`ipAllowList: []`), and two free
  web services built from `infra/Dockerfile.demo`: `ias-demo-team` (team app + API + worker) and
  `ias-demo-client` (customer app + API). Each service serves its web app's build at `/` and the
  API at `/api/v1` on the **same origin** (`plugins/demo-static.ts`), so session cookies keep
  `SameSite=Lax` and `Secure` and the apps call the API with relative URLs (`VITE_API_URL=""`).
- **Gate**: with `IAS_PREVIEW=true` every page, asset, file and API route needs the access code
  first (`plugins/demo-gate.ts`; HttpOnly `ias_demo_gate` cookie, HMAC-signed, 7 days; 10 wrong
  codes per IP per 15 minutes). Only `/health` and `/api/v1/health` answer without it.
  `DEMO_GATE_SECRET` (12+ characters) is typed in the dashboard (`sync: false`); the API and the
  worker refuse to start without it.
- **Demo accounts**: the team service seeds once (`migrate.js` under an advisory lock) with
  `SEED_DEMO_PASSWORD` from the dashboard, checked against the staff password policy and the demo
  names; never the development password of `docs/LOCAL.md`. The customer service only migrates
  (`DEMO_MIGRATE_ONLY=true`).
- **Keys**: `infra/demo-entrypoint.sh` derives `APP_ENCRYPTION_KEY` and `APP_HMAC_KEY` (HKDF-SHA256,
  32 bytes, base64) from `DEMO_KEY_SEED`, a value Render generates in the shared env group, so both
  services use the same keys and nobody types them.
- **Files**: `STORAGE_DRIVER=database` keeps photos and signatures in the demo database
  (`demo_files`, created by `migrate.js` in demo mode, not by a migration), so both services see
  them and a sleeping free service loses nothing. Refused outside `IAS_PREVIEW`.
- **Relaxed on purpose** (`IAS_PREVIEW` only): console message providers, no Stripe keys,
  `MFA_ENFORCED=false`, `DEMO_SIGN_IN_WITHOUT_CODE=true`, database file storage. Every other
  production check stays (HTTPS origins, secure cookies, distinct keys). Demo data refuses Supabase
  hosts and databases with real staff or another application's tables.
- **Rehearsal**: `node scripts/demo-hosted-rehearsal.cjs` builds the image's bundles, starts both
  services through the real entrypoint behind local HTTPS terminators and drives four browser
  sessions through the gate and one shared visit.

## 4. Messages (SMS, email, push)

- Modules call `notify()` inside their transaction; it writes the `notifications` outbox. Only the worker talks to Twilio, SMTP, APNs or Firebase, so a provider outage delays messages instead of failing requests or losing them.
- Language: the customer's (or the portal user's). Text: the owner can edit or turn off every message per channel and language (team app; `/team/notification-templates`). Defaults live in `apps/api/src/modules/notifications/templates/defaults.ts`.
- Consent: texts only go to phones with recorded consent (`smsConsent`), except sign-in codes and staff messages. Email opt-out is respected. Every skipped message is recorded with its reason, visible in the customer's message history.
- Quiet hours: non-urgent texts are held from 9 PM to 8 AM local time; sign-in codes, "technician on the way" and payment receipts go out immediately.
- Opt-out: STOP / STOPALL / UNSUBSCRIBE / CANCEL / END / QUIT (and Spanish PARAR, BAJA...) turn consent off for every customer, contact and portal user with that phone and cancel queued texts (audited `customer.sms_opt_out`); START / UNSTOP turn it back on; HELP replies with the company name and phone. Other replies get one "this number doesn't receive replies, call (786) 372-7744" answer per 12 hours.
  Twilio also answers STOP/START/HELP itself (default or Advanced Opt-Out). Set its HELP text to the same wording (`IAS Florida: AC service alerts. Call (786) 372-7744 or visit iasflorida.com. Msg & data rates may apply. Reply STOP to opt out.`), or turn off our HELP reply, so the customer doesn't get two.
- Texts use the basic SMS alphabet (á → a) so a message stays within 2 parts (306 characters); the template editor shows the part count and refuses longer texts.
- Sign-in codes and private links are hidden in the message history and scrubbed from the outbox once sent.
- Email deliverability: in the DNS of iasflorida.com add the provider's SPF and DKIM records and a DMARC record (`v=DMARC1; p=none; rua=mailto:jobs@iasflorida.com` to start).
- Push: the apps register their token on every launch (`POST /team/push-devices` or `/portal/push-devices`, `{platform, token}`) and remove it at sign-out (`DELETE .../push-devices/:token`). A token Apple/Google reports as dead is deleted automatically.

## 5. Backups and restore

**What**: `pg_dump --format=custom --schema=public --schema=drizzle` of the
application's schemas (the tables with their guards, and the migrations journal),
every day at 3:00 AM local time (and on demand: team app "Back up now", or
`npx tsx src/scripts/backup.ts`). A Supabase project also holds `auth`, `storage`,
`realtime`, `vault`, `extensions` and platform event triggers: they belong to
Supabase, are recreated with every project, and `postgres` could not restore them
into another project or a plain PostgreSQL anyway, so they are left out on
purpose. `DATABASE_SSL_CA`, when set, is handed to `pg_dump` and `pg_restore` as
`PGSSLROOTCERT`, so `sslmode=verify-full` works for them too.

**How**: the dump is streamed through AES-256-GCM with `BACKUP_ENCRYPTION_KEY`
into a temporary file, uploaded to the backup bucket as
`backups/YYYY/MM/DD/ias-<UTC timestamp>.dump.enc` with its sha256, recorded in
`backup_runs`, and files older than `BACKUP_RETENTION_DAYS` are deleted (the
newest 7 always stay). The database password never appears on the command line.
The bucket is Supabase Storage `SUPABASE_BACKUPS_BUCKET` (`ias-backups`, private)
when `STORAGE_DRIVER=supabase`, where the sha256 and size travel in a small
`<file>.sha256` JSON next to each backup; or `BACKUP_S3_BUCKET` on S3/R2, where
they are object metadata. A Supabase backup must stay under the plan's per-file
limit (50 MB free, 5 GB Pro); a dump of this database is a few megabytes.

**File format** (`IASBKP01`):

| Offset | Bytes | Content |
|---|---|---|
| 0 | 8 | ASCII `IASBKP01` (format version 1) |
| 8 | 12 | Random IV |
| 20 | n | AES-256-GCM ciphertext of the pg_dump archive (the 20-byte header is authenticated as AAD) |
| 20+n | 16 | GCM authentication tag |

Any changed byte, a truncated file or the wrong key makes decryption fail.
Photos and PDFs live in the files bucket (`ias-files`), which is already
durable; on Supabase Pro, turn on the project's own daily backups too, or copy
the bucket elsewhere if the owner wants the files in the backup plan.

### Restore

Always restore into a **new, empty** database first, check it, then point the
app at it (change `DATABASE_URL` and redeploy). The target can be a **new
Supabase project** (its session pooler URL; the `public` schema it comes with is
used as is, `drizzle` is created by the archive) or any empty **PostgreSQL 17**.
From a machine with the repository, Node 22 and `pg_restore` ≥ the dump's version:

```bash
cd ias-app/apps/api
# .env with DATABASE_URL (current), BACKUP_ENCRYPTION_KEY and the bucket:
#   STORAGE_DRIVER=supabase + SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY   (Supabase Storage, bucket ias-backups)
#   or S3_ENDPOINT + BACKUP_S3_BUCKET + its keys                          (S3/R2)
npx tsx --env-file=.env src/scripts/restore.ts --list
createdb ...   # or create a new database/project in the provider's dashboard
npx tsx --env-file=.env src/scripts/restore.ts \
  --key backups/2026/12/01/ias-20261201T080000Z.dump.enc \
  --target "postgres://USER:PASS@HOST/ias_restored?sslmode=require"
# Then, against the restored database: migrations newer than the backup, guards and (on Supabase) the hardening and buckets.
npm run db:provision -- --via pg --database-url "postgres://USER:PASS@HOST/ias_restored?sslmode=require"
```

The script downloads the file, checks its sha256, decrypts and verifies it into
a temporary file, lists the archive's table of contents and drops the one entry
for the `public` schema object itself (every target already has that schema; on
Supabase it is owned by the platform), and only then runs `pg_restore --no-owner
--no-privileges --single-transaction --exit-on-error --use-list=...`. It refuses
to write into the live `DATABASE_URL` unless given `--clean --force` (which drops
the archive's objects first, never the schema). `--decrypt-only out.dump`
produces a plain archive for manual inspection (`pg_restore --list out.dump`).
With `DATABASE_SSL_CA` set, `pg_restore` verifies a `sslmode=verify-full` target
against the same CA; a target signed by another CA takes `sslrootcert=/path` in
its URL. No whole-database archive exists from before 16 December 2026 (the first
production backup has not run yet), so every backup follows this format.

Manual equivalent (no Node): strip the 20-byte header and 16-byte tag and
decrypt with any AES-256-GCM tool using the IV at offset 8 and the header as AAD.

### Restore drill (monthly, 15 minutes)

1. In the team app, check the last backup is green and less than 25 hours old.
2. Restore the newest backup into a scratch database (`ias_drill_YYYYMM`) with the command above.
3. Check counts against production: `select count(*) from customers; select count(*) from invoices; select max(created_at) from jobs;` (or the per-table count query below).
4. Delete the scratch database. Note the date and the duration in the operations log.

Drill log:

| Date | Source | Steps | Result |
|---|---|---|---|
| 16 Dec 2026 | Development database (`127.0.0.1:54329/ias`, PostgreSQL 16.15, demo data + QA records: 20 customers, 28 jobs, 7 invoices, 6 payments, 434 price book items) | `npx tsx src/scripts/backup.ts` with the local store (287 KB encrypted archive, **1.8 s**); `CREATE DATABASE ias_drill_202612`; `npx tsx src/scripts/restore.ts --file <archive> --target postgres://…/ias_drill_202612` (**2.0 s**); row counts of all 34 tables, `max(created_at)` of jobs, the 6 guard triggers compared between source and copy; `DROP DATABASE ias_drill_202612` | Identical: 34/34 tables same counts, same last job time, 6 triggers, no foreign schema in the copy |

Per-table count query (`information_schema` only, works on any size):

```sql
select table_name, (xpath('/row/cnt/text()', query_to_xml(format('select count(*) as cnt from %I.%I', table_schema, table_name), false, true, '')))[1]::text::int as n
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1;
```

## 6. Monitoring

| What | How | Alert |
|---|---|---|
| API up and database reachable | Uptime monitor (Better Stack, UptimeRobot, free) on `GET /api/v1/health` every 1–3 min (503 when the database is unreachable; `/health` is a plain liveness check) | Owner's phone + email |
| Backups | Healthchecks.io check, period 1 day, grace 2 h, URL in `BACKUP_HEARTBEAT_URL` | Email when a backup fails or doesn't happen |
| Worker tasks | Team app → System status (`GET /team/system/status`): last run, result and error of each task, queued/failed messages in the last 24 h | Check weekly; failed messages also show in each customer's history |
| Logs | Render logs (JSON). Search `scheduled task failed`, `message failed`, `unhandled error`, `health check: database unreachable` | Render log alerts or a log drain |
| SMS delivery | Twilio Console → Monitor → Logs / Alerts (carrier blocks, 10DLC issues) | Twilio email alerts |
| Payments | Stripe Dashboard → Developers → Webhooks (failed deliveries) | Stripe email alerts |

## 7. Monthly cost estimate (December 2026 prices, check before signing up)

| Item | Choice | Per month |
|---|---|---|
| API server | Render Starter (512 MB) | $7 |
| Worker | Render Starter background worker (or $0 running both in one service with `infra/start.sh`) | $7 |
| Database + files + backups | Supabase: Free while testing ($0: 500 MB database, 1 GB files, pauses after a week idle), **Pro $25** for production (8 GB database, 100 GB files, daily platform backups, no pausing) | $0–25 |
| Alternative | Render Postgres Basic (~$7–20) or Neon Launch (~$15–25) + Cloudflare R2 for files and backups (10 GB free, no egress fees) | $7–27 |
| SMS | Twilio: number $1.15, A2P 10DLC campaign ~$2–10 (+ one-time brand/vetting ~$20), ~800 message parts × ~$0.011 incl. carrier fees | $12–20 |
| Email | Amazon SES ($0.10 per 1,000), SMTP2GO / Brevo free tiers, or Postmark $15 | $0–15 |
| Apple Developer | $99/year (needed for iPhone apps and push) | ~$8 |
| Google Play | $25 one time | — |
| Monitoring | Better Stack / UptimeRobot / Healthchecks.io free tiers | $0 |
| **Total** | | **≈ $41–65**, under the $100 cap |

Savings if needed: one Render service for API + worker (−$7), SES for email.
Costs grow mainly with SMS volume and stored photos.

## 8. Incident checklist

**API down or slow**
1. `GET /api/v1/health`: 503 → database problem (provider status page, connection limit, credentials). Timeout → Render service (logs, restart, last deploy; roll back from the dashboard).
2. After recovery: check System status; queued messages go out by themselves.

**Messages not going out**
1. System status: is `outbox` running (last run seconds ago)? If not, the worker is down: restart it.
2. Customer message history: `failed` with an error → Twilio/SMTP problem (credentials, 10DLC campaign suspended, SMTP rejected). `skipped` → consent, template off or missing phone/email (expected).
3. Twilio Console → Monitor → Logs for carrier errors (30007 = filtered, 30034 = unregistered 10DLC).

**Backup failed** (Healthchecks email or red in the app)
1. Read the error in Team app → Backups. Typical: wrong `SUPABASE_SERVICE_ROLE_KEY` or R2 keys, bucket missing (`db:provision` recreates `ias-backups`), file over the Supabase plan's per-file limit, `pg_dump` version older than the server.
2. Fix, then "Back up now". Never leave more than 24 h without a good backup.

**Data loss or corruption**
1. Stop writes if needed (scale the API to zero or put it in maintenance).
2. Restore the last good backup into a new database (section 5), verify, switch `DATABASE_URL`, redeploy, run migrations.
3. Anything after the backup time must be re-entered: check Stripe (payments) and Twilio logs (messages) for that window.

**Suspected security incident** (leaked keys, unknown sign-ins)
1. Rotate the exposed secret (Stripe, Twilio, SMTP, the Supabase service_role key / legacy JWT secret or database password, R2 tokens) in its console and in Render (Supabase steps: docs/SECURITY.md, section 11, "Rotating the Supabase legacy JWT secret").
2. Revoke all sessions: `update sessions set revoked_at = now() where revoked_at is null;`
3. Review `audit_log` for the period. Rotating `APP_ENCRYPTION_KEY`/`APP_HMAC_KEY` invalidates two-step setups and codes: staff re-enrol. Never rotate `BACKUP_ENCRYPTION_KEY` without keeping the old one for older backups.
4. Notify affected customers if personal data was exposed (Florida's breach law, FIPA, requires notice within 30 days).

**Owner locked out of two-step verification**: `node apps/api/dist/create-owner.js --recover owner@...` from the server shell (see `src/scripts/create-owner.ts`).

**Customer says they get texts after replying STOP**: check their phone in the history: STOP turns consent off for every record with that number; if a staff member turned it back on, the audit log shows who.
