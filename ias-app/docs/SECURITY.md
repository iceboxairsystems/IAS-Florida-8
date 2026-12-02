# Security

How the IAS Florida platform protects accounts, sessions and customer data, and what must be configured before going live. Owner of this document: the security & identity module (`apps/api/src/modules/auth`, `apps/api/src/modules/team`, `apps/api/src/plugins/auth.ts`).

## 1. What we protect and from whom

| Asset | Why it matters |
|---|---|
| Owner and dispatcher accounts | Full access to customers, schedule, invoices, payments; the owner also sees costs and margins and manages staff. |
| Technician accounts | Customer addresses, gate codes (`accessNotes`) and photos for their assigned jobs. |
| Customer accounts | Their homes/businesses, equipment, estimates, invoices, saved payment methods (held by Stripe). |
| Session tokens, TOTP secrets, recovery codes, one-time codes, invite/reset links | Each one is a way into an account. |
| Personal data (names, phones, emails, addresses) and SMS consent records | Privacy and TCPA obligations. |

Attackers we design against:

- **Internet attackers**: password guessing and credential stuffing, account enumeration, brute force of codes, SMS pumping, CSRF from another site, stolen links in logs.
- **A stolen phone or laptop** with a signed-in app.
- **A leaked database or backup**: must not yield usable passwords, sessions, codes or authenticator secrets.
- **A curious insider**: a technician or dispatcher trying to do more than their role allows.

Out of scope here (handled elsewhere): Stripe card data (never touches our servers), file upload processing, infrastructure hardening of the hosting provider.

## 2. Staff sign-in

**Passwords**

- Hashed with **argon2id** (`@node-rs/argon2`; 19 MiB, 2 iterations, 1 lane = OWASP minimum). Hashes made with weaker settings are upgraded automatically at the next sign-in.
- Unicode NFKC normalization before hashing, so the same password typed on any device matches.
- Policy (`passwordProblems` in `@ias/shared`, enforced by the API): 12-128 characters; must not contain the person's name or email; rejected if it is (or is built from) a common password or a business word (`Password2024!`, `Miami12345678`, `IASFlorida2026`), a keyboard/number sequence, or has fewer than 5 different characters. No composition rules (NIST SP 800-63B). Passphrases are encouraged.
- Login accepts any length up to 1024 so the policy can change without locking people out.

**No account enumeration**

- Unknown email, wrong password, invite not yet accepted and deactivated account all return the same `401 "Email or password is incorrect"`.
- Unknown emails still run a full argon2 verification against a dummy hash, so timing is similar (tested).
- Lockout is emulated in memory for unknown emails, so "locked" does not reveal that an account exists.
- `forgot-password`, `request-code` and `register` always answer `202 { ok: true }` after a minimum response time (`AUTH_RESPONSE_FLOOR_MS`, default 300 ms) that hides database work.

**Lockout**: 5 failed attempts (wrong password, wrong two-step code, or wrong current password when changing it) lock the account for **15 minutes**. The attempt is counted atomically *before* checking the credential, so parallel guesses cannot exceed the limit (tested with 8 parallel requests). A successful password reset unlocks the account. Every lockout is audited (`auth.lockout`).

**Two-step verification (TOTP, RFC 6238)**

- Required for **owner and dispatcher**; optional for technicians (they can turn it on).
- After the password, the session is *MFA-pending*: it lives 15 minutes and can only reach `/auth/me`, `/auth/logout` and the `/auth/staff/mfa/*` endpoints. Every `requireStaff` route answers `401 mfa_required`.
- Enrollment: `mfa/setup` creates a 160-bit secret, stored **AES-256-GCM encrypted** (`APP_ENCRYPTION_KEY`), and returns the `otpauth://` URI for a QR code. `mfa/enable` confirms it with a code and returns **10 single-use recovery codes**, shown once and stored as HMAC-SHA256 (`APP_HMAC_KEY`) bound to the person.
- Codes are 6 digits, 30-second steps, ±1 step of clock drift. **Replay protection**: the last accepted time step is stored and a code can never be used twice (also atomic under parallel requests).
- Each successful second step **rotates the session**: a new token is issued and the password-only one is revoked.
- Replacing the authenticator (new phone) from a signed-in session requires the current password; the old authenticator keeps working until the new one is confirmed. Enabling or replacing it signs out every other session.
- Lost phone: sign in with a recovery code, then set up the authenticator again. If the owner loses both, another owner can `POST /team/staff/:id/reset-mfa`; with a single owner, the **break-glass** CLI (`npm run create-owner -w @ias/api -- --recover <email>`, needs server access) turns two-step off, signs out every session and prints a password-reset link.

**Invites and password resets**

- Staff accounts are created by the owner (or the `create-owner` CLI for the first owner) without a password. An email invite link (72 h) lets the person choose one. Reset links last 1 hour; at most 3 reset emails per account per hour.
- Links carry a 256-bit random token in the **URL fragment** (`/accept-invite#token=...`), so it never reaches server logs, proxies or `Referer` headers. Only its SHA-256 is stored; each token works once (atomic), and issuing a new one voids the older ones. A rejected password does not burn the link.
- A password reset signs out every session; a password change from the profile (needs the current password) signs out every other session.

## 3. Customer sign-in (client app)

- **No passwords.** A 6-digit code is sent by text or email (`login_code` message). Codes are random (`crypto.randomInt`), stored as HMAC-SHA256 bound to the destination, expire in **10 minutes**, allow **5 attempts** (counted atomically before comparing), and only the **newest** code for a destination works. Comparison is constant-time.
- At most **5 codes per destination per hour** (more requests answer 202 and send nothing). Phones must be US numbers (E.164 `+1`), which limits international SMS-pumping fraud.
- `request-code` and `register` never reveal whether an account exists. `register` with a phone/email that already has an account changes nothing and sends a sign-in code to that account instead.
- New sign-ups are `pending` until the office approves them and links them to a customer (customers module). A pending person can sign in (to see "waiting for approval" and to delete the account) but every `/portal` route answers `403` until approval. Rejected, disabled and deleted accounts get no codes and no sessions.
- **Text-message consent** given at sign-up is stored on the account (`smsConsent`, `smsConsentAt`, `smsConsentSource = client_app`) and as an append-only audit entry `consent.sms_granted` with the phone, time, IP and app (TCPA proof).
- The office is not shown unverified sign-ups as "verified": `portal_users.lastLoginAt` is set on the first successful code, and the `registration_received` confirmation is sent only then.

**Account deletion** (`DELETE /auth/portal/account`, required by the App Store and Google Play): the sign-in account is anonymized immediately (name, phone, email and sign-up details erased, status `deleted`, SMS consent withdrawn), every session is revoked, push devices are removed and pending codes are voided. **Business records are kept** (jobs, estimates with signatures, invoices, payments, and the customer record they belong to), because Florida and federal tax and contractor rules require keeping them (generally 5+ years); the response tells the customer this in their language. The consent audit entry is also kept as legal proof. Requests to erase the customer record itself are handled by the office (customers module).

## 4. Sessions

- Token: 256 random bits (base64url). The database stores only **SHA-256(token)**, so a database leak does not expose usable sessions.
- **Web**: `ias_session` cookie, `HttpOnly`, `Secure` (when `COOKIE_SECURE`, always in production), `SameSite=Lax`, `Path=/api`, expiring with the session. The token is never in JSON.
- **iPhone/Android** (Capacitor, `X-Client-Platform: ios|android`): the token is returned in JSON and sent as `Authorization: Bearer`. A request with a web `Origin` never gets a token, even if it claims to be the app; only no Origin or the Capacitor origins (`capacitor://localhost`, `https://localhost`) qualify. Keep the token in the device's secure storage (Keychain / Android Keystore), never in `localStorage`.

| Session | Absolute lifetime | Idle timeout |
|---|---|---|
| Staff, web | 7 days | 12 hours |
| Staff, native app | 30 days | 7 days |
| Staff, two-step pending | 15 minutes | 15 minutes |
| Customer, web | 30 days | 14 days |
| Customer, native app | 180 days | 60 days |

- Sessions end on: logout, "log out everywhere", password reset (all), password change (all others), enabling/replacing two-step (all others), two-step reset by an owner (all), role change (all), deactivation (all), customer account deletion (all). Signing in from a browser that already had a session revokes the old one (session fixation).
- Staff sessions stop working immediately when the staff member is deactivated; roles are read from the database on every request.

**CSRF**: every state-changing request authenticated by cookie must carry `X-Requested-With: ias-app` (custom header = CORS preflight, which only allowed origins pass) and, when the browser sends an `Origin`, it must be in `CORS_ORIGINS`. The sign-in endpoints apply the same rule even without a cookie (prevents login CSRF). Bearer requests are not affected. `SameSite=Lax` is a second layer.

All auth responses carry `Cache-Control: no-store`.

## 5. Authorization

- Roles and permissions: `@ias/shared/permissions.ts`. Owner: everything including costs. Dispatcher: customers, schedule, estimates, invoices; never costs; cannot manage staff. Technician: only their own jobs (each module checks the assignment and answers 404).
- Team management (`/team/staff` writes, reset two-step, resend invite) is owner-only (`team.manage`). The dispatcher sees active staff (name, role, color, phone) to assign work.
- Guards: nobody changes their own role or deactivates themselves; there is always at least one active owner (checked under row locks, so two owners demoting each other at the same time cannot leave zero). Promoting someone to owner/dispatcher signs them out, so their next sign-in requires two-step setup.
- Responses go through explicit DTO mappers; staff rows (password hashes, TOTP secrets, recovery hashes, lockout counters) are never returned.

## 6. Rate limits

Per IP, per route, in memory (per API instance), on top of the global 300/minute:

| Endpoint | Default |
|---|---|
| `POST /auth/staff/login` | 10 / 15 min |
| `POST /auth/staff/mfa/*` | 10 / 15 min |
| `POST /auth/staff/forgot-password` | 5 / 15 min |
| `POST /auth/staff/accept-invite`, `reset-password` | 10 / 15 min |
| `POST /auth/portal/request-code` | 10 / 15 min |
| `POST /auth/portal/register` | 5 / hour |
| `POST /auth/portal/verify-code` | 10 / 15 min |
| `DELETE /auth/portal/account`, `POST /auth/logout-all` | 10 / 15 min |

Override without code changes: `AUTH_RATE_LIMITS="staffLogin=10/900,portalVerifyCode=10/900"` (name=max/windowSeconds; names in `modules/auth/limits.ts`). Per-account limits (lockout, codes per destination, reset emails) live in the database and hold across instances.

The global 300/minute counts per signed-in **session** when the credential is valid, otherwise per IP (`lib/rate-limit.ts`; made-up tokens count against the IP). Expensive endpoints have their own per-session limit (`ROUTE_LIMITS` in `lib/rate-limit.ts`): PDFs 30/min, photo uploads 20/min, CSV exports and imports 10/min, Stripe SetupIntents 10/hour and PaymentIntents 30/hour from the client app, addresses added in the client app 20/hour, QR sticker lookups from the client app (`GET /portal/qr/:token`) 30/min. Visit requests are also capped per customer per day in the database.

## 7. Audit trail

Append-only `audit_log` (a database trigger blocks UPDATE/DELETE). Recorded with actor, IP and request id: `auth.login_succeeded`, `auth.login_failed` (reason), `auth.lockout`, `auth.mfa_setup_started`, `auth.mfa_enabled`, `auth.mfa_verified` (method), `auth.mfa_failed`, `auth.recovery_codes_regenerated`, `auth.logout`, `auth.logout_all`, `auth.invite_accepted`, `auth.password_reset_requested`, `auth.password_reset`, `auth.password_changed`, `staff.created`, `staff.invited`, `staff.updated`, `staff.role_changed`, `staff.deactivated`, `staff.reactivated`, `staff.mfa_reset`, `staff.owner_recovered`, `portal.registered`, `consent.sms_granted`, `portal.code_sent`, `portal.code_throttled`, `portal.login_succeeded`, `portal.login_failed`, `portal.account_deleted`, `equipment.qr_created`, `equipment.qr_rotated` (the token itself is not logged).

Never logged anywhere: passwords, codes, tokens, TOTP secrets, recovery codes (tested). The API log redacts `Authorization`, `Cookie`, `Set-Cookie` and any `password`/`code`/`token` field.

## 8. Production checklist

1. **Secrets**: `APP_ENCRYPTION_KEY` and `APP_HMAC_KEY`, each `openssl rand -base64 32`, different from each other, stored in the host's secret manager (never in git). Back them up separately from the database backups.
   - Rotating `APP_ENCRYPTION_KEY` breaks every authenticator (everyone re-enrolls). Rotating `APP_HMAC_KEY` invalidates recovery codes and pending sign-in codes. Rotate only after a suspected leak, and plan the re-enrollment.
2. `NODE_ENV=production` (forces `Secure` cookies and HSTS). Serve everything over HTTPS only.
3. `CORS_ORIGINS`: exactly the web apps' origins plus `capacitor://localhost,https://localhost` for the native apps. Nothing else, no wildcards.
4. `TRUST_PROXY`: the number of proxies in front of the API (usually `1`). **Too low** and every user shares the load balancer's IP (rate limits lock everyone out); **too high** and attackers can fake their IP with `X-Forwarded-For`.
5. `PUBLIC_TEAM_APP_URL` must be the real team app URL (invite and reset links point there).
6. Create the first owner with `npm run create-owner -w @ias/api -- --email ... --name ...` and send the printed link privately. The owner should finish setup (password + authenticator + saving the recovery codes) right away; until then anyone holding the link could. Add `src/scripts/create-owner.ts` to the `tsup` entries (or keep `tsx` available) so it can run on the server.
7. Run `purgeExpiredAuthRecords` (exported by `modules/auth`) daily from the worker.
8. SMS: Twilio with A2P 10DLC registration; enable Twilio's SMS pumping protection / geo permissions (US only). Email: SPF, DKIM and DMARC on the sending domain so codes and links are not spoofable or lost.
9. Alerting (recommended): watch the audit log for bursts of `auth.lockout`, `auth.login_failed` with `unknown_account`, and `portal.code_throttled`.
10. Use separate login emails for staff that are not published on the website (an attacker who knows an email can keep that account locked by guessing).

## 9. Known limitations and accepted risks

- **Lockout as denial of service**: anyone who knows a staff email can keep that account locked (5 guesses every 15 minutes per IP range). Accepted for a small team; the owner can reset the password, and per-IP limits slow it down.
- **Rate-limit counters are per API instance** (in memory). With several instances the per-IP limits multiply; the per-account limits do not (database).
- **First enrollment is trust-on-first-use**: whoever first completes the invite and authenticator setup owns the account. Invite links are single use and expire in 72 h.
- **Native token in JSON**: a compromised device with the app unlocked can use the session until it expires or the person signs out everywhere / the owner deactivates them.
- The notifications outbox keeps the text of a queued code or link until it is sent (then it is redacted by the notifications module).
- One browser holds one `ias_session` cookie: signing in to the client app in the same browser as the team app replaces the staff session.

## 10. Review findings (backend security review, December 2026)

A review of the whole API (`apps/api/src`: app, config, auth plugin, every module, schema and database guards) and of `@ias/shared` (permissions, pricing, API schemas), done after the six feature modules were finished. Two test files keep the results from regressing:

- `apps/api/test/authz-matrix.test.ts`: enumerates every route from the running app (134 team, 35 portal). Every team route refuses anonymous callers, customer sessions and password-only staff sessions (401 / `mfa_required`); every portal route refuses anonymous callers and staff (401), sign-ups waiting for approval (403) and disabled or deleted accounts (401). A customer using another customer's ids gets 404 on every record route (estimates, sign, decline, PDFs, invoices, payment intents, visits, files, requests, memberships, saved cards, autopay) and none of their ids appear in the customer's own lists. A technician gets 404 on every resource of a job not assigned to them (job, timeline, workflow actions, findings, photos and files, estimates and their options, lines, send, sign, void, invoices, payments). Dispatcher and technician responses of every readable team route are scanned recursively: no key containing "cost" or "margin" (the owner's responses do have them, so the fixtures are real). Customer responses carry no internal notes, access notes or costs.
- `apps/api/test/security-review.test.ts`: one regression test per issue below, plus race tests (double booking, double invoice, double signature, double payment).

### What was checked

Technician scoping (every jobs, estimates, invoices, payments and attachments path); owner-only costs in DTOs, PDFs (always built without costs), CSV exports (owner-only `exports.run`, cost columns only with `costs.view`) and notification variables; internal and access notes never selected for portal DTOs, PDFs or messages; every portal route scoped by `portalOf(request).customerId`; amounts charged computed from the invoice balance in the database (PaymentIntents, offline payments, autopay); signed estimates sealed by triggers and a SHA-256 snapshot re-verified before invoicing; invoices built only from the approved option of signed estimates; `canApprove` on signing; pending, rejected, disabled and deleted portal users; CSRF (custom header + allowed Origin on cookie requests and on sign-in) and CORS; rate limits; uploads (decoded and re-encoded by sharp, SVG refused, EXIF/GPS stripped, server-generated keys, path-escape checks in local storage); secrets in logs and audit metadata (none found: codes, tokens and sensitive message bodies are redacted); error responses; SQL (query builder everywhere, LIKE patterns escaped, no `sql.raw` outside migrations); Stripe webhooks (signature verified on the raw body, event ids stored and locked so each event is applied once) and Twilio webhooks (HMAC-SHA1 over the public URL, constant-time comparison); Stripe idempotency keys; races on signing (row lock), paying (invoice row lock, Stripe idempotency keys, unique PaymentIntent id) and invoicing (job row lock); DTO mappers on every response.

### Issues found and fixed

| # | Severity | Area | Issue | Fix | Test |
|---|---|---|---|---|---|
| 1 | Medium | `app.ts` (global rate limit) | The key was the last 16 characters of the `Authorization` header, so a client sending a different made-up bearer token on each request got a fresh bucket every time and was never limited. | Key by the resolved session (`request.auth.sessionId`) when the credential is valid, else by IP (`lib/rate-limit.ts`; the auth hook runs before the rate-limit hook). | `global rate limit › cannot be bypassed…` |
| 2 | Medium | memberships, payments (portal) | People on a customer account without approval rights (`canApprove = false`, e.g. a tenant or a building engineer) could sign the Deep Freeze agreement (monthly charges), authorize autopay (card on file), cancel the membership or change the card that pays it. Only estimate signing checked `canApprove`. | `assertPortalApprover` (plugins/auth) on Deep Freeze sign-up, membership cancel and payment-method change, and on turning autopay **on** (turning it off stays open to everyone on the account). | `portal users without approval rights › …` |
| 3 | Medium | jobs (scheduling) | Two people booking the same technician at the same moment both passed the overlap check (each transaction missed the other's uncommitted job): three parallel bookings all succeeded. | `lockTechnicianSchedules`: a transaction-scoped advisory lock per technician (sorted, so no deadlocks) taken inside `findConflicts`, used by create, schedule and add-technician. | `concurrent requests › two dispatchers booking…` |
| 4 | Low–Medium | PDFs, photos, CSV, Stripe intents, portal addresses | No limit beyond the global 300/min on endpoints that cost CPU, memory or Stripe calls. SetupIntents in particular are a card-testing target. | Per-session route limits (`ROUTE_LIMITS`, see section 6). | `limits PDF rendering…`, `limits Stripe SetupIntents…` |
| 5 | Low | `app.ts` (error handler) | Any error carrying a 4xx `statusCode` had its message sent to the client; third-party errors (a Stripe SDK error, e.g. "No such customer: cus_…") would leak internal ids. Payments code maps Stripe errors today, so this was defense in depth. | Only Fastify's own errors (`FST_*` codes) keep their message; others answer "The request could not be processed" and are logged. | `error responses › never echo…` |
| 6 | Low | `config.ts` | Production started with the development CORS default (`http://localhost…`), `http://` or `*` origins, `COOKIE_SECURE=false` or `http://` app links. | Startup refuses those in production (only `https://` origins plus `capacitor://localhost`; `https://localhost` is accepted). | `production configuration › …` |
| 7 | Hardening | invoices (schema) | Double invoicing was already prevented by the job row lock; no database backstop. | Partial unique index `invoices_job_live_key` (one non-void invoice per job). | `building the invoice of a job twice at once…` |

Also fixed: 12 ESLint errors (type-only `import()` annotations in tests, comma expressions in `team/service.ts`, `db/migrate.ts`). The initial migration (`apps/api/drizzle/0000_initial.sql`) was generated from the final schema and checked on a fresh database: 34 tables, the guards (6 triggers, 4 money/window checks) applied, a second `npm run db:migrate` is a no-op, `drizzle-kit generate` reports no drift and the seed runs on it.

### Residual risks (not fixed)

- **Rate-limit counters are in memory per instance** (unchanged). Fine for one API instance; with several, use a shared store (`@fastify/rate-limit` with Redis) or sticky sessions.
- **Push tokens move to whoever registers them** (`modules/notifications/push-devices.ts`, `onConflictDoUpdate` on the token). Someone who learned another phone's push token could re-register it to their own account (that phone would stop getting its owner's notifications and get theirs). Tokens are never returned by the API, so the risk is low; suggested fix for the notifications owner: refuse to move a token between a staff and a portal account, or only move it from a session on the same platform that presents it at sign-in.
- **Signature images are validated, not re-encoded** (`estimates/sign.ts`): PNG magic, IHDR and size are checked, then the bytes are stored as sent (their hash is in the sealed copy). They are only served as `image/png` with `nosniff` and `default-src 'none'`. Re-encoding with sharp before hashing would remove any trailing data.
- **Archiving a customer does not block its portal users** (they keep reading and paying). Deleting the customer does (403 "waiting for approval").
- **Changing a job's estimated minutes** (`PATCH /team/jobs/:id`) does not re-check overlaps; scheduling and assigning do.
- **`GET /team/notifications`** shows the message provider's `lastError` to dispatchers (no secrets expected, but provider text is not controlled by us).
- **`GET /team/settings`** is readable by every staff role, technicians included (fees, tax, hours; no secrets or costs).
- **Demo seed** (`SEED_DEMO=true`) creates staff with a known development password. It refuses `NODE_ENV=production`; never run it on an internet-reachable staging server either.
- **Equipment QR stickers** (`equipment.qrToken`): 12 random characters from a 31-symbol alphabet without look-alikes (2–9, A–Z without I, L, O; about 59 bits, `crypto.randomInt`), unique. A sticker is not a password: `GET /portal/qr/:token` answers only for the customer whose address holds the unit (one query; unknown codes and other customers' units are the same 404), and is rate-limited per session; `GET /team/qr/:token` and printing (`POST /team/equipment/:id/qr`, `POST /team/properties/:id/equipment-qr`) follow the technician rule (404 unless they have a job at that address). Replacing a code (`rotate`) is office-only (owner, dispatcher) and voids the old sticker. Stickers carry no customer name or address.
- **`Cross-Origin-Resource-Policy: same-site`** on API responses. Photos and PDFs are therefore never loaded with a credentialed `<img src>` across origins: both apps ask an authenticated endpoint (`GET …/attachments/:id/url`, `…/estimates/:id/pdf-url`, `…/invoices/:id/pdf-url`) for a short-lived link — an R2 presigned URL, or `/api/v1/files/<token>` signed with `APP_HMAC_KEY`, valid 5 minutes, bound to one file and the requesting session, re-checked against the session and access rules when used (`modules/files`).

### Production hardening checklist

1. **Secrets**: generate `APP_ENCRYPTION_KEY`, `APP_HMAC_KEY` and `BACKUP_ENCRYPTION_KEY` with `openssl rand -base64 32`, all different, in the host's secret manager; back them up apart from the database backups (a backup is useless without its key). Rotate Stripe, Twilio, SMTP, S3/R2 and APNs/FCM credentials when someone with access leaves or after a suspected leak (see section 8 for what rotating the app keys breaks).
2. **HTTPS only**: `NODE_ENV=production` (forces `Secure` cookies and HSTS with preload); the API and both web apps only on HTTPS. Startup now refuses `http://` origins and app links.
3. **`TRUST_PROXY`** = number of proxies in front of the API (`1` on Render). Wrong values either put everyone in one rate-limit bucket or let clients fake their IP.
4. **`CORS_ORIGINS`** = exactly `https://app.iasflorida.com,https://team.iasflorida.com,capacitor://localhost,https://localhost` (the last two are the iPhone and Android apps). No wildcards.
5. **Stripe**: set `STRIPE_WEBHOOK_SECRET` from the dashboard endpoint for `https://api.iasflorida.com/api/v1/webhooks/stripe`, subscribe only to the events in `HANDLED_STRIPE_EVENTS` (`modules/payments/webhooks.ts`), use restricted live keys where possible, and turn on Radar rules for card testing.
6. **Twilio**: `TWILIO_AUTH_TOKEN` and `PUBLIC_API_URL` set (webhook signatures), A2P 10DLC, geo permissions US only, SMS pumping protection.
7. **Object storage (R2)**: the uploads bucket and the backup bucket are **private** (no public access, no public dev URL), with separate access keys; the backup key can only write/list/delete under the backup prefix.
8. **Backups**: daily encrypted backups are on by default; run a **restore drill** (restore the latest backup into a scratch database with `src/scripts/restore.ts`, run the app against it, check a few records) before go-live and then every quarter, and watch the backup heartbeat.
9. **Database**: managed Postgres with TLS, the app role without superuser (the guards use triggers, not superuser), point-in-time recovery on, and the migrations run as a pre-deploy step (`node apps/api/dist/db/migrate.js`).
10. **Rate limits with more than one API instance**: move to a shared store (Redis) before scaling out; per-account limits are already in the database.
11. **Dependencies**: `npm audit` and updates monthly (Fastify, Stripe SDK, sharp/libvips, pdfkit, drizzle, pg); rebuild the image so OS packages are patched; bump the pinned Stripe API version only after testing.
12. **Logs and monitoring**: keep the redaction paths, ship logs to a store with limited retention, alert on 5xx spikes, failed webhooks (`stripe_events.error`), failed tasks (`scheduled_task_runs.last_ok = false`) and the audit alerts in section 8.
13. **First owner**: create it with `create-owner`, finish password + authenticator + recovery codes immediately, then confirm no demo accounts exist (`SELECT email FROM staff_users`).
