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

## 7. Audit trail

Append-only `audit_log` (a database trigger blocks UPDATE/DELETE). Recorded with actor, IP and request id: `auth.login_succeeded`, `auth.login_failed` (reason), `auth.lockout`, `auth.mfa_setup_started`, `auth.mfa_enabled`, `auth.mfa_verified` (method), `auth.mfa_failed`, `auth.recovery_codes_regenerated`, `auth.logout`, `auth.logout_all`, `auth.invite_accepted`, `auth.password_reset_requested`, `auth.password_reset`, `auth.password_changed`, `staff.created`, `staff.invited`, `staff.updated`, `staff.role_changed`, `staff.deactivated`, `staff.reactivated`, `staff.mfa_reset`, `staff.owner_recovered`, `portal.registered`, `consent.sms_granted`, `portal.code_sent`, `portal.code_throttled`, `portal.login_succeeded`, `portal.login_failed`, `portal.account_deleted`.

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
