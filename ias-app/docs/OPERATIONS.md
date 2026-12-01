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
| Seed | `node apps/api/dist/seed.js` | `npm run db:seed -w @ias/api` | Default settings + price book; `SEED_DEMO=true` adds demo data (never in production) |
| First owner | `node apps/api/dist/create-owner.js --email ... --name ...` | `npm run create-owner -w @ias/api -- ...` | Prints a one-time invite link for the first owner |

Both processes can run together in one container (`infra/start.sh`), or as two
services. Running several workers is safe: each scheduled task takes a
PostgreSQL advisory lock, so only one of them runs it at a time.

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
| `DATABASE_URL` | yes | `postgres://user:pass@host/db?sslmode=require` |
| `DATABASE_POOL_MAX` | no | Default 10 (the worker uses 10 of its own) |
| `APP_ENCRYPTION_KEY`, `APP_HMAC_KEY` | yes | `openssl rand -base64 32` each, different. **Back them up with the backup key**: a restored database needs the same keys (two-step secrets, codes). |
| `PORT`, `HOST`, `LOG_LEVEL`, `TRUST_PROXY` | no | `TRUST_PROXY=1` behind Render's load balancer |
| `CORS_ORIGINS`, `PUBLIC_CLIENT_APP_URL`, `PUBLIC_TEAM_APP_URL` | yes | App URLs; Capacitor apps add `capacitor://localhost,https://localhost` |
| `STRIPE_*` | yes | See the payments module |
| `STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION=auto` | yes | Cloudflare R2 bucket for photos, signatures and PDFs |

### Messages

| Variable | Required | Notes |
|---|---|---|
| `SMS_PROVIDER` | yes | `twilio` in production, `console` in development (prints messages, including sign-in codes, to the worker log) |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | yes | Twilio Console → Account info |
| `TWILIO_MESSAGING_SERVICE_SID` | yes* | Recommended (carries the A2P 10DLC campaign and opt-out handling). *Or `TWILIO_FROM_NUMBER`. |
| `PUBLIC_API_URL` | yes | Public base URL of the API exactly as Twilio calls it, e.g. `https://api.iasflorida.com` (no path). Used to verify Twilio's signatures; without it the SMS webhook answers 503. |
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
| `BACKUP_S3_BUCKET` | yes | A separate R2 bucket, e.g. `ias-backups` (same `S3_ENDPOINT`) |
| `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | recommended | An R2 token limited to the backup bucket (falls back to the `S3_*` keys) |
| `BACKUP_RETENTION_DAYS` | no | Default 35. The newest 7 files are always kept. |
| `BACKUP_HEARTBEAT_URL` | recommended | Healthchecks.io (or similar) URL pinged after each good backup; `/fail` is called on failure |
| `PG_BIN_DIR` | no | Folder with `pg_dump`/`pg_restore` (the Docker image sets `/usr/lib/postgresql/17/bin`) |

## 3. Deploying (Render + managed Postgres + Cloudflare R2)

1. **Database**: create **PostgreSQL 17** in US East (the backups are made with `pg_dump` 17, and a version-17 dump does not restore into a 16 server) — Render Postgres in Virginia, or Neon `us-east-1`. Copy the connection string (with `sslmode=require`).
2. **R2**: two private buckets (`ias-files`, `ias-backups`) and two API tokens (Object Read & Write), one per bucket. Endpoint: `https://<account-id>.r2.cloudflarestorage.com`.
3. **Secrets**: generate `APP_ENCRYPTION_KEY`, `APP_HMAC_KEY`, `BACKUP_ENCRYPTION_KEY` (`openssl rand -base64 32`), store all three in the owner's password manager.
4. **Migrations**: generate them once from the schema (`npm run db:generate -w @ias/api`, committed under `apps/api/drizzle`).
5. **Services**: `infra/render.yaml` describes the API and the worker (Docker image `infra/Dockerfile`, which includes `pg_dump` 17). Copy it to the repository root or create the services by hand. Migrations run before each deploy (`preDeployCommand`).
6. **First data**: `node apps/api/dist/seed.js` (settings + price book), then `node apps/api/dist/create-owner.js --email ... --name ...` and send the printed link to the owner privately.
7. **Twilio webhook**: Messaging Service → Integration → "Send a webhook", incoming messages to `https://api.iasflorida.com/api/v1/webhooks/twilio/sms` (HTTP POST).
8. **Checks**: `GET https://api.iasflorida.com/api/v1/health` returns `{"status":"ok"}`; in the team app send a test message to yourself (Settings → Messages → Test); press "Back up now" and see the backup listed.

Image build: `docker build -f infra/Dockerfile -t ias-api .` from `ias-app/`.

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

**What**: `pg_dump --format=custom` of the whole database, every day at 3:00 AM
local time (and on demand: team app "Back up now", or `npx tsx src/scripts/backup.ts`).

**How**: the dump is streamed through AES-256-GCM with `BACKUP_ENCRYPTION_KEY`
into a temporary file, uploaded to `BACKUP_S3_BUCKET` as
`backups/YYYY/MM/DD/ias-<UTC timestamp>.dump.enc` with its sha256, recorded in
`backup_runs`, and files older than `BACKUP_RETENTION_DAYS` are deleted (the
newest 7 always stay). The database password never appears on the command line.

**File format** (`IASBKP01`):

| Offset | Bytes | Content |
|---|---|---|
| 0 | 8 | ASCII `IASBKP01` (format version 1) |
| 8 | 12 | Random IV |
| 20 | n | AES-256-GCM ciphertext of the pg_dump archive (the 20-byte header is authenticated as AAD) |
| 20+n | 16 | GCM authentication tag |

Any changed byte, a truncated file or the wrong key makes decryption fail.
Photos and PDFs live in the R2 files bucket, which is already durable; turn on
R2 object versioning or a second bucket copy if the owner wants them in the
backup plan too.

### Restore

Always restore into a **new, empty** database first, check it, then point the
app at it (change `DATABASE_URL` and redeploy). From a machine with the
repository, Node 22 and `pg_restore` ≥ the dump's version:

```bash
cd ias-app/apps/api
# .env with DATABASE_URL (current), BACKUP_ENCRYPTION_KEY, S3_ENDPOINT, BACKUP_S3_BUCKET and its keys
npx tsx --env-file=.env src/scripts/restore.ts --list
createdb ...   # or create a new database/branch in the provider's dashboard
npx tsx --env-file=.env src/scripts/restore.ts \
  --key backups/2026/12/01/ias-20261201T080000Z.dump.enc \
  --target "postgres://USER:PASS@HOST/ias_restored?sslmode=require"
npm run db:migrate   # with DATABASE_URL=the restored database, if the app is newer than the backup
```

The script downloads the file, checks its sha256, decrypts and verifies it into
a temporary file, and only then runs `pg_restore --no-owner --no-privileges
--single-transaction --exit-on-error`. It refuses to write into the live
`DATABASE_URL` unless given `--clean --force`. `--decrypt-only out.dump`
produces a plain archive for manual inspection (`pg_restore --list out.dump`).

Manual equivalent (no Node): strip the 20-byte header and 16-byte tag and
decrypt with any AES-256-GCM tool using the IV at offset 8 and the header as AAD.

### Restore drill (monthly, 15 minutes)

1. In the team app, check the last backup is green and less than 25 hours old.
2. Restore the newest backup into a scratch database (`ias_drill_YYYYMM`) with the command above.
3. Check counts against production: `select count(*) from customers; select count(*) from invoices; select max(created_at) from jobs;`
4. Delete the scratch database. Note the date and the duration in the operations log.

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
| Database | Render Postgres Basic 256 MB–1 GB (~$7–20) or Neon Launch (usage; the worker keeps it awake, ~$15–25) or Supabase Pro ($25) | $7–25 |
| Files + backups | Cloudflare R2 (10 GB free, then $0.015/GB; no egress fees) | $0–2 |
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
1. Read the error in Team app → Backups. Typical: wrong R2 keys, bucket missing, `pg_dump` version older than the server.
2. Fix, then "Back up now". Never leave more than 24 h without a good backup.

**Data loss or corruption**
1. Stop writes if needed (scale the API to zero or put it in maintenance).
2. Restore the last good backup into a new database (section 5), verify, switch `DATABASE_URL`, redeploy, run migrations.
3. Anything after the backup time must be re-entered: check Stripe (payments) and Twilio logs (messages) for that window.

**Suspected security incident** (leaked keys, unknown sign-ins)
1. Rotate the exposed secret (Stripe, Twilio, SMTP, R2 tokens) in its console and in Render.
2. Revoke all sessions: `update sessions set revoked_at = now() where revoked_at is null;`
3. Review `audit_log` for the period. Rotating `APP_ENCRYPTION_KEY`/`APP_HMAC_KEY` invalidates two-step setups and codes: staff re-enrol. Never rotate `BACKUP_ENCRYPTION_KEY` without keeping the old one for older backups.
4. Notify affected customers if personal data was exposed (Florida's breach law, FIPA, requires notice within 30 days).

**Owner locked out of two-step verification**: `node apps/api/dist/create-owner.js --recover owner@...` from the server shell (see `src/scripts/create-owner.ts`).

**Customer says they get texts after replying STOP**: check their phone in the history: STOP turns consent off for every record with that number; if a staff member turned it back on, the audit log shows who.
