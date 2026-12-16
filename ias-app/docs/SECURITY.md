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

- `MFA_ENFORCED=false` turns the role requirement off (owners and dispatchers sign in with the password alone; anyone who enabled two-step keeps verifying). It exists for the local demo launcher only: the API refuses to start in production with it, and the launcher's Supabase mode never sets it.

## 3. Customer sign-in (client app)

- **No passwords.** A 6-digit code is sent by text or email (`login_code` message). Codes are random (`crypto.randomInt`), stored as HMAC-SHA256 bound to the destination, expire in **10 minutes**, allow **5 attempts** (counted atomically before comparing), and only the **newest** code for a destination works. Comparison is constant-time.
- At most **5 codes per destination per hour** (more requests answer 202 and send nothing). Phones must be US numbers (E.164 `+1`), which limits international SMS-pumping fraud.
- `request-code` and `register` never reveal whether an account exists. `register` with a phone/email that already has an account changes nothing and sends a sign-in code to that account instead.
- New sign-ups are `pending` until the office approves them and links them to a customer (customers module). A pending person can sign in (to see "waiting for approval" and to delete the account) but every `/portal` route answers `403` until approval. Rejected, disabled and deleted accounts get no codes and no sessions.
- **Text-message consent** given at sign-up is stored on the account (`smsConsent`, `smsConsentAt`, `smsConsentSource = client_app`) and as an append-only audit entry `consent.sms_granted` with the phone, time, IP and app (TCPA proof).
- The office is not shown unverified sign-ups as "verified": `portal_users.lastLoginAt` is set on the first successful code, and the `registration_received` confirmation is sent only then.

**Account deletion** (`DELETE /auth/portal/account`, required by the App Store and Google Play): the sign-in account is anonymized immediately (name, phone, email and sign-up details erased, status `deleted`, SMS consent withdrawn), every session is revoked, push devices are removed and pending codes are voided. **Business records are kept** (jobs, estimates with signatures, invoices, payments, and the customer record they belong to), because Florida and federal tax and contractor rules require keeping them (generally 5+ years); the response tells the customer this in their language. The consent audit entry is also kept as legal proof. Requests to erase the customer record itself are handled by the office (customers module).

- `DEMO_SIGN_IN_WITHOUT_CODE=true` makes request-code and register answer with the code itself, so the client app signs the customer in with the phone number alone. Local demo launcher only: production refuses to start with it, Supabase mode never sets it, and the code is still generated, stored hashed and consumed as usual.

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
- One browser holds one `ias_session` cookie per host: signing in to the client app on the same host as the team app replaces the staff session. In production the apps live on different hosts; the local launcher serves the customer app on `127.0.0.1` and the staff app on `localhost` for the same reason.
- **Dependency audit (December 8, 2026)**: after upgrading the runtime libraries that had advisories (`sharp` 0.35, `nodemailer` 10), `npm audit` reports only development tooling: `tar` 7.x inside `@capacitor/cli` (extracts Capacitor's own templates on a developer's computer; the fix needs tar 8, outside the CLI's declared range), `esbuild` 0.18/0.27 pinned by `drizzle-kit` and `tsup` (development servers only) and `vitest`'s `tinypool`/`@vitest/mocker` (the test runner). None of these ship to the server or to the apps; they are revisited when those tools release compatible versions.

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

## 11. Review findings (wave 2: QR stickers, signed file links, 3D model data, Supabase provisioning and storage, Housecall price book, i18n of errors; December 2026)

A review of everything that landed after the first review (`git diff 0979e62..HEAD -- apps/api packages`, plus the QR and files modules it builds on): `modules/customers/qr.*` and the QR routes, `modules/files`, the portal `model3d` data (`properties.service.ts`, `dto.ts`, `@ias/shared` `model3d.ts`), `db/provision.ts`, `db/client.ts`, `lib/storage.ts` (Supabase driver), `jobs/backup.ts` and the backup/restore scripts, `modules/pricebook/housecall.ts` + `seed.ts` + migration `0002`, the new settings fields, brand assets in `lib/pdf.ts` and the e-mail templates, and the error-localization hook (`app.ts`, `lib/i18n.ts`, `lib/messages.es.ts`). Regression tests: `apps/api/test/review-2.test.ts` (new), plus new cases in `test/provision.test.ts` and `modules/pricebook/housecall.test.ts`.

### What was checked (and found right)

- **Authorization and scoping.** Every new team route carries `requireStaff`: QR printing and lookup need `jobs.work` and the service applies the technician rule (404 unless they have a job at that address; rotating a code is office-only, 403), equipment/property changes need `customers.write`, price book writes `pricebook.write`, exports `exports.run`. Every new portal route scopes by `portalOf(request).customerId` (`/portal/qr/:token` resolves in one query joined on the customer, so unknown codes and other customers' units are the same 404; `/portal/properties` and `/portal/equipment/:id` filter by customer). QR tokens: 12 symbols of a 31-symbol alphabet from `crypto.randomInt` (≈59 bits), unique index `equipment_qr_token_key`, rotation audited (`equipment.qr_rotated`), portal lookups limited to 30/min per session. Signed file links: HMAC-SHA256 with `APP_HMAC_KEY` over a versioned payload, lifetime capped at 5 minutes on issue and refused on verify when further ahead than that, bound to one resource, one person and one session, constant-time comparison, ids validated as UUIDs (no path or key from the token), the session, account, role and the resource's own access rule re-checked when the link is used (revoked session or hidden photo → 404, expired → 403), `Cache-Control: private` (`no-store` for PDFs), `Content-Disposition: inline` with a sanitized filename, `nosniff`/CSP on PDFs, redirects only to our storage's presigned URL.
- **Data exposure.** `toPriceBookItemDto` sends `unitCostCents` only with `costs.view` and `internalNotes` (supplier links) only to the owner / price-book managers; the CSV export adds those columns under the same rules and neutralizes formulas; estimate lines copy the item's name, never its notes. `toPortalModel3dDto` sends exactly `shape`, `floors` and `units[{ id, name, where, spot, floor, condition }]` (asserted key by key in `model3d.test.ts`); no serials, notes, addresses or costs. Portal equipment DTOs have no notes, costs, spot or floor beyond the model.
- **Validation.** `buildingShape` and `spot` are enums, `floors`/`floor` 1–60 (zod and database checks), QR body `{ rotate }` with a default, tokens ≤ 64 chars normalized to the alphabet, price book `subcategory` ≤ 80, `partNumber` ≤ 80, `internalNotes` ≤ 2000, import body ≤ 900 KB and ≤ 5000 rows, RFC 4180 parser (quotes, `""`, CRLF, `;`, BOM) with a hard error on malformed quoting.
- **Pricing integrity.** `NOT_ESTIMATE_CATEGORIES` (`diagnostic`, `plan`) refuses the residential diagnostics and the After-Hours Dispatch Fee (imported as `diagnostic`) on estimates; invoices are built only from signed estimates. The two commercial diagnostics are `commercial` and can be added to an estimate (the owner's call, docs/PRECIOS.md §3). Derived fee settings are written only while all five are still at their defaults and never again. Member discount: every imported item except `diagnostic`, `plan`, `installation`, `commercial`, and the after-hours item. Imported items are all non-taxable (now enforced, see #2). `priceInvoice` and its tests are unchanged.
- **Provisioning.** Migrations are applied one per transaction and recorded exactly as drizzle does (same table, sha256 of the file, `created_at` = journal `when`), so `npm run db:migrate` afterwards is a no-op (tested against a scratch database, and `drizzle-kit check` + `generate` report no drift). Guards, RLS and revokes are idempotent; RLS is enabled (not forced) so the app, which connects as the table owner, is unaffected, and the Data API roles lose every privilege now and by default. Owners are found by e-mail, created without a password, invite links are single use (72 h) and never logged; the `verify` step fails the run when anything is missing. The Management API transport inlines parameters as SQL literals (quotes doubled, bytea/arrays/JSON handled), retries 429/5xx with back-off and never puts the access token in an error.
- **Storage and backups.** The Supabase client URL-encodes bucket and every key segment, never logs headers or keys, maps 404 on delete to success, and signs URLs for the requested seconds. Keys are server-generated UUIDs. The backup format (`IASBKP01`, AES-256-GCM, authenticated header) is untouched (`backup-crypto.ts` unchanged); Supabase backups carry a `.sha256` sidecar that the restore script verifies; the restore drill is documented in docs/OPERATIONS.md §5.
- **Database connections.** `sslmode` is parsed from `DATABASE_URL` and stripped before node-postgres sees it: `disable`, `verify-ca`, `verify-full` (with `DATABASE_SSL_CA`) behave as in libpq; `require`, `prefer` and `no-verify` encrypt without verifying the server (one warning at startup). `statement_timeout` is set with a plain `SET` on each new connection, which survives Supabase's session pooler (the transaction pooler is unsupported and documented).
- **Error localization.** The `preSerialization` hook only sees JSON bodies (Fastify skips it for strings, Buffers and streams, so PDFs, CSV and images are untouched), only when the status is ≥ 400, only rewrites `error.message` and `error.fields`, copies instead of mutating, and never changes codes or request ids.
- **General.** No N+1 on the new list endpoints (properties, equipment and findings are fetched in three queries), indexes exist for every new access path (`equipment_qr_token_key`, `price_book_items_external_ref_key`, `findings_equipment_idx`, `equipment_property_idx`), multi-step writes run in transactions, no `console.log` left in `src`, `npm run typecheck` and `eslint apps/api packages` are clean, migrations `0001`/`0002` match the schema.

### Issues found and fixed

| # | Severity | Area | Issue | Fix | Test |
|---|---|---|---|---|---|
| 1 | Low | `db/client.ts` | `statementTimeoutMs` went into `SET statement_timeout = …` unchecked (`NaN` or a negative value would make every connection fail at connect time), and when that `SET` failed the socket stayed open: the pool treats a connect error as "no client" and never closes it. | `statementTimeoutSql` validates a whole number of milliseconds ≥ 0 (throws at `createDb`); on a failed `SET` the client is ended before the error is reported. | `review-2 › database connections` (SET visible on every pooled connection, a long statement is cancelled with `57014`, bad values refused) |
| 2 | Low | `modules/pricebook/housecall.ts` | The importer took `taxable` from the Housecall export. The owner's decision is "taxes come later", and the whole catalog is non-taxable today; a future export with a taxable row would have silently created a taxable item. | Every imported item is saved with `taxable = false`; rows the export marks taxable are listed in a warning so the decision stays visible (docs/PRECIOS.md §5). | `housecall.test › imports everything as not taxable…` |
| 3 | Low | `jobs/backup.ts` (Supabase store) | A listing entry without `updated_at` got `lastModified = 1970`, so retention would have sorted it as the oldest file and deleted it first (only the "newest 7" floor protected it). | `dateFromBackupKey` reads the UTC timestamp from the key (`ias-YYYYMMDDTHHMMSSZ.dump.enc`) when the store gives no time. | `review-2 › backups on Supabase Storage` |
| 4 | Low | `db/provision.ts` (Management API) | Rate-limited and 5xx responses were never read before the retry, holding the connection until garbage collection. | The body is drained (`res.text()`) before sleeping. | `review-2 › drains the body of rate-limited responses` |
| 5 | Hardening | `lib/i18n.ts` | `error.fields` was localized with `Object.entries`, so an array (not sent today, `AppError.fields` is a map) would have come back as an object. | Only plain field maps are rewritten; arrays, strings and numbers pass through. | `review-2 › error localization` |
| 6 | Change | `db/provision.ts` | New owner accounts defaulted to Spanish; no way to refresh the production price book after the importer changed. | `--language` defaults to `en` (English is the default everywhere); new `--refresh-pricebook` runs `seedPriceBookFromHousecall(db, { force: true })` after the normal seed and fails the run when the export files are not on the machine. Without the flag the behavior is unchanged (missing items only). | `provision.test › --refresh-pricebook…`, owners created with `language = 'en'` |

### Residual risks (not fixed)

- **Dependencies (`npm audit`, 8 December 2026).** Production: `nodemailer` 7.0.13 (20 advisories, fix is 10.6.5, a major) and `sharp` 0.34.5 (libvips/libheif/librsvg CVEs, fix is 0.35.6). Development only: `tar` 7.5.24 through `@capacitor/cli` (`npm audit fix` is enough) and `tinypool` 1.1.1 through vitest 3 (fix is vitest 5). Nothing was upgraded in this review: three agents share one `node_modules` and the fixes are major bumps. Order of urgency: **sharp first** (it decodes photos uploaded by staff and customers; the exposure is a crafted image), then nodemailer (we only send to normalized addresses we store, with a fixed `From`; the SMTP-side issues need a hostile mail server), then `npm audit fix` for `tar` and vitest 5 for `tinypool`. Run each upgrade alone, then `npx vitest run --root apps/api`.
- **TLS to the database.** Render is configured with `sslmode=require` (encrypted, server certificate not verified). Move to `sslmode=verify-full` with `DATABASE_SSL_CA` = Supabase's CA certificate once it is downloaded from the dashboard; `prefer` and `no-verify` are treated like `require`. Since 16 December 2026 the server side is covered: `db:provision` turned **SSL enforcement** on, so the database refuses unencrypted connections from anyone holding the password (`pg_dump`/`pg_restore` also get `DATABASE_SSL_CA` as `PGSSLROOTCERT`).
- **RLS depends on the connecting role being the table owner** (`postgres`). A dedicated application role would be locked out of every table until policies exist; `FORCE ROW LEVEL SECURITY` is deliberately not set. The Supabase Data API is **off** since 16 December 2026 (`db:provision` sets it through the Management API and fails the run if it cannot), PUBLIC and the Data API roles hold no privilege on the `public`/`drizzle` schemas, tables, sequences or functions (`has_*_privilege` checked by the report, any grantor), and the event trigger `ias_ensure_rls` enables RLS on any table created later outside provisioning.
- **Network restrictions** are not applied yet (the database answers any IP that knows the password; `[warn] network restrictions` in the report). It is a go-live step because Render's outbound IPs are only known after the first deploy: docs/OPERATIONS.md, section 3.
- **Invite links** are printed to the console unless `--invites-file` is given (same trade-off as `create-owner`): use the file on any machine whose terminal or CI output is stored.
- **`--refresh-pricebook` overwrites** prices, costs, texts and active flags edited in the app (the owner's decision: the files are the source of truth that day). Through the Management API it is one request per item (≈420, about 7 minutes at the API's rate limit). Owner creation through the Management API is not transactional (each statement is its own transaction); it is idempotent, so an interrupted run is fixed by running again.
- **Commercial diagnostics can go on an estimate** (category `commercial`), pending the owner's answer in docs/PRECIOS.md §10.
- **A unit's `floor` is not clamped to the property's `floors`** in the model data; the drawing squeezes extra floors as the 3D spec says.
- **Supabase backups are read into memory** for upload and must stay under the plan's per-file limit (50 MB free, 5 GB Pro); a dump of this database is a few megabytes.
- **Production starts without `BACKUP_ENCRYPTION_KEY`**: backups then fail visibly (task runs, team app) instead of blocking the deploy. Set it before go-live.
- Rate-limit counters are still per API instance (unchanged).

### Rotating the Supabase legacy JWT secret (owner action; nothing is deployed yet)

On 16 December 2026 a read-only check of the Data API setting during QA used `GET /v1/projects/<ref>/postgrest`, whose response carries the project's **legacy JWT secret** next to `db_schema`; the body landed in that session's stored tool output. The secret signs the `anon` and `service_role` API keys: with it, anyone can mint a `service_role` JWT, which today opens no table (RLS on, no privileges, Data API off) but would read or delete every file in the private buckets once there are files. Nothing is deployed (no Render services, no customers, no files), so the rotation costs nothing and needs no coordination; do it before `SUPABASE_SERVICE_ROLE_KEY` is first pasted into Render:

1. Dashboard → project **IAS APP** → **Project Settings → API → JWT Settings → Generate a new JWT secret** (newer dashboards: **Project Settings → JWT Keys → Legacy JWT secret → Rotate**). Supabase restarts its API services for a few seconds and issues new `anon` and `service_role` keys; the old ones stop working at once.
2. Copy the **new** `service_role` key into Render's `SUPABASE_SERVICE_ROLE_KEY` (if the services already existed: paste and redeploy; the API and worker use it only for Supabase Storage uploads, signed URLs and the backup bucket).
3. The database password, `DATABASE_URL`, the app keys and the data are untouched (the JWT secret only signs API keys). Note the date in the operations log.

`db:provision` itself only ever keeps `db_schema` from that endpoint and never quotes its body in logs or errors (`test/provision.test.ts`). Rule for everyone with a Management API token: do not call `GET …/postgrest` from a terminal, notebook or chat whose output is stored; the Data API state is in the provisioning report. Longer term, the new per-key `sb_secret_…` API keys (revocable one by one, legacy keys disabled) remove this class of exposure; switching needs the Storage client verified with such a key first, so it is an improvement, not a requirement.

### Production checklist (update)

In addition to section 8 and the checklist of section 10:

1. **Supabase**: Data API **off**, SSL enforcement **on**, RLS on every table with the `ias_ensure_rls` event trigger, no privileges for PUBLIC, `anon`, `authenticated` or `service_role` on the application schemas (all applied and verified by `npm run db:provision`, 16 December 2026); the two buckets private; the project on the Pro plan before real customers; **network restrictions** added at go-live (Render's outbound IPs; docs/OPERATIONS.md §3).
2. **Secrets live only in Render**: the database password (inside `DATABASE_URL`), `SUPABASE_SERVICE_ROLE_KEY` (after the legacy JWT secret rotation above), `APP_ENCRYPTION_KEY`, `APP_HMAC_KEY`, `BACKUP_ENCRYPTION_KEY`, Stripe/Twilio/SMTP credentials. Never in the apps, the repository, chat or e-mail; `SUPABASE_ACCESS_TOKEN` only on the machine that runs provisioning, and never used by hand against `/postgrest`.
3. **Database TLS**: `DATABASE_URL` with `sslmode=verify-full` and `DATABASE_SSL_CA` set (interim: `sslmode=require`, encrypted but unverified; the server already refuses unencrypted connections). Session pooler, port 5432; `DATABASE_POOL_MAX=5`, `WORKER_POOL_MAX=4` (15 server connections per user/database on Nano/Micro; docs/OPERATIONS.md §3, "Connection budget").
4. **Backups verified by a restore drill** before go-live and quarterly: restore the newest backup into a scratch database with `src/scripts/restore.ts`, check counts, delete it, note the date (docs/OPERATIONS.md §5; the archive holds the application schemas only and restores into a fresh Supabase project or any PostgreSQL 17; drill of 16 December 2026 recorded there).
5. **Provisioning and migrations**: `npm run db:provision` after creating the project (idempotent; re-run after an incident), then `node dist/db/migrate.js` as the pre-deploy step; `--refresh-pricebook` only on purpose and from a machine holding the Housecall exports.
6. **Owners**: invite links through `--invites-file`, sent privately; owners finish password + authenticator + recovery codes immediately; then `SELECT email FROM staff_users` shows only real people.
7. **Dependencies**: upgrade `sharp`, then `nodemailer`, then the development-only `tar`/`tinypool` (see residual risks), each alone and followed by the full test suite.

## 12. Review findings (wave 3: sign-up identity, logs, idempotency, field and office rules; December 2026)

Eight QA agents tested the running stack and the code (findings under `.local/wave3/findings/`); the API-side fixes below live in `apps/api/test/wave3-security.test.ts` and `apps/api/test/wave3-office.test.ts` (one block per finding), plus updated module tests.

### Customer sign-up: only a verified contact counts

- **A sign-up stores exactly one sign-in contact**: the phone when given, otherwise the email (the contact the code goes to). A second contact typed at sign-up is kept for the office as text in `signupDetails` ("Also gave (not verified) email: …") and is never used to match existing customers, to send messages, or to sign in. The office registration list says which contact was verified (`RegistrationDto.verifiedChannel`, `verifiedAt`) and each suggested match carries `verified` (true only when the match is on the confirmed contact). Older pending accounts that hold two contacts answer codes only through their phone (the contact verified at sign-up).
- **Existing contact**: a sign-up with a phone/email that already has an account changes nothing and sends only the standard sign-in code to that account; the sign-up's name and text never reach anyone. The confirmation `registration_received` goes to the verified contact only, on the first successful code.
- **A new phone with someone else's email** now creates the account on the phone and sends the code there (before, nothing was created and nothing was sent while the app said "code sent").
- **Rejected and disabled accounts** still get a code when they ask (same 202 as everyone), and verifying it answers `{ who, next: 'account_closed' }` without a session, so the app can show "we couldn't open your account, call the office". Deleted accounts get nothing. Rejecting a sign-up also sends the person **one** `registration_rejected` message (text and email, their language; migration `0004` adds the enum value) with the reason the office typed and the office phone; the office's reject dialog says so, so the reason is written for the person. The message is consent-exempt like the sign-in code: it is the single answer to a request the person made themselves. The team app shows which contact was verified (`Phone verified` / `Email verified`), presents only matches on that contact as matches (a same-name customer is a hint, "check before linking"; a match on an unverified phone or email is never shown) and preselects nothing unverified.
- A pending account may change its language (`PATCH /portal/me { language }`); everything else waits for approval.

### Staff sign-in

- The attempt that locks a staff account (5th wrong password) already answers `429 rate_limited` with the minutes left, instead of "Email or password is incorrect"; unknown emails behave exactly the same, attempt by attempt. Two-step verification already did this.
- `MFA_ENFORCED=false` and `DEMO_SIGN_IN_WITHOUT_CODE=true` are accepted only with `NODE_ENV=development` or `test`; production refuses to start with them (checked in `config.ts`, tested).

### Logs, idempotency, configuration

- **Tokens in URLs never reach the log**: a pino `req` serializer (`lib/log-redaction.ts`) replaces the path segment after `/files/`, `/qr/` and `/push-devices/`, any token-like segment of 24+ characters that is not a UUID, and the values of query parameters named `token`, `code`, `key`, `secret`, `signature`, `password`, `otp`. Record ids stay readable.
- **`Idempotency-Key` is honoured** on `POST /team/invoices/:id/payments/offline`, `POST /team/payments/:id/refund` and `POST /team/estimates/:id/send` (`plugins/idempotency.ts`): a repeat with the same key (same session, same route, same URL and body) gets the first answer back with `Idempotency-Replayed: true`; the same key with a different request answers 409; a key whose first request is still running answers 409. Answers below 500 are remembered for 24 hours, 5000 entries per API instance (oldest dropped). **Per instance until an `idempotency_keys` table exists** (requested in `schema-requests.md`); fine for the single instance we run.
- **`HOST` defaults to `127.0.0.1` outside production**; the Docker image sets `HOST=0.0.0.0` and production defaults to it.
- `GET /team/settings` is office-only (`jobs.schedule`); technicians read `GET /team/settings/field` (hours, fees, time zone: `FIELD_SETTINGS_KEYS`), never membership prices, commercial fees or dispatch rules. Checked after the merge: nothing a technician can open in the team app calls the full endpoint (only the office pages and the schedule dialog, which technicians cannot reach, do).
- The public `GET /business-info` carries `signInWithoutCode` (true only when the demo switch `DEMO_SIGN_IN_WITHOUT_CODE` is on, which production refuses), so the customer app can stop promising a code on a demo stack. It reveals nothing about real customers.
- Deleting a customer detaches its saved cards and deletes its Stripe customer (`modules/payments/stripe-customer.ts`); Stripe errors are logged, never fail the request.
- CSV exports format phones for people (`(305) 555-0110`) and the formula guard no longer touches values that are only a sign followed by digits and phone punctuation; `=`, `@`, and `+`/`-` followed by anything else are still neutralized.

### Money and workflow rules (audited or refused)

- Estimate lines: a price-book price override (`estimate.line_price_overridden`), a price change (`estimate.line_price_changed`), a discount line (`estimate.discount_added`, `estimate.discount_changed`) are audited with who, estimate, line, item code, list price and old/new values. An estimate holding a "quote on site" item ($0 in the price book) still at $0 cannot be sent or signed (`409 unpriced_lines`); the "(quote on site)" hint is stripped from line descriptions. A signature after the visit was completed builds and issues the invoice at once (`invoice.created_after_signature`); once a completed visit has a non-void invoice, further signatures are refused with a clear message.
- Invoices: issuing a draft with no lines is refused (`409 nothing_to_bill`); no "view and pay" message goes out for a $0 balance; "days overdue" is computed by the API in business-time-zone calendar days (`daysOverdue`, same rule for the badge and the aging report); "collected" is net of refunds (a fully refunded payment is not counted); `pdf-url` is absolute when `PUBLIC_API_URL` is set.
- Memberships: only owners change an agreement's price or billing interval or end a membership (`memberships.terms`); the team app hides the Cancel button and the price/billing fields from everyone else (a dispatcher still creates agreements, schedules visits and edits visits per year and notes). "Cancel at the end of the period" works for Glacier (billed by invoice): the end is the next billing boundary from the start date and the worker task `end-memberships` ends it that day.
- Jobs: `POST /team/jobs/:id/reopen` (office) brings a canceled job back (scheduled when the window is still ahead, else unscheduled; refused while a non-void invoice exists; audited, a typed `reopened` timeline event whose note keeps the old cancel reason for the team only, customer re-notified when the window is kept). The customer's visit timeline shows the event type ("Visit reopened"), never the note. "On my way" and "Start" work only on the day of the booked visit (an unscheduled job assigned to the technician can start any day). The after-hours fee follows the booked window (office override kept). The completion message mentions an invoice only when one exists (`billingNote`). Canceled jobs of the day stay in "My day"; the job detail lists every estimate with its status. A check payment needs its number. Preferred visit times are stored as stable keys plus a note (`PREFERRED_TIME_SLOTS`).

### Residual risks (not fixed)

- Idempotency and rate-limit counters are per API instance (memory). Move both to a shared store before running more than one instance.
- The reason the office types when rejecting a sign-up is sent to the person word for word (the dialog says so). There is no separate internal note on a rejection; the audit log keeps the same text.
- Push tokens still move to whoever registers them (section 10) and rate limits stay per instance.
