# Architecture

## Goal

Replace Housecall Pro with a platform IAS Florida owns: one database for customers, equipment, schedule, field work, estimates, invoices, payments and memberships, used by two apps.

```
                ┌──────────────────────┐          ┌──────────────────────┐
                │  IAS Team (staff)    │          │  IAS Florida (client)│
                │  web + iPhone/Android│          │  web + iPhone/Android│
                │  owner · dispatcher  │          │  homes · businesses  │
                │  technicians         │          │                      │
                └──────────┬───────────┘          └──────────┬───────────┘
                           │ HTTPS JSON /api/v1/team         │ /api/v1/portal
                           ▼                                 ▼
                ┌─────────────────────────────────────────────────────────┐
                │ API (Node 22, Fastify, TypeScript)                       │
                │ auth · RBAC · validation · pricing engine · PDFs         │
                └───────┬───────────────┬──────────────────┬──────────────┘
                        │               │                  │
                 PostgreSQL 16     Object storage      Stripe (cards, ACH,
                 (all business     (photos, signatures  subscriptions)
                  data, outbox)     PDFs, backups: R2)   webhooks ─────────┐
                        ▲                                                  │
                ┌───────┴───────────────────────────────────┐              │
                │ Worker (same codebase): messages outbox,  │◄─────────────┘
                │ reminders, autopay, estimate expiry,      │
                │ daily encrypted backups                   │──► Twilio SMS, email (SMTP), push
                └───────────────────────────────────────────┘
```

## Why these choices

| Need | Choice | Reason |
|---|---|---|
| iPhone + Android + web from day one, two apps | React + Vite web apps wrapped with **Capacitor** | One codebase per app runs in the browser and ships to the App Store / Play Store; native camera and push via plugins. |
| Backend | **Fastify + TypeScript** | Fast, small, strong plugin model for security (helmet, CORS, rate limits). |
| Database | **PostgreSQL + Drizzle ORM** | Relational data with strict integrity; triggers seal signed estimates; type-safe queries; no native binaries. |
| Shared rules | **@ias/shared** | The pricing engine, permissions and validation schemas run identically on server and apps. |
| Payments | **Stripe** | Chosen by the client; PaymentIntents (card + ACH), SetupIntents (autopay), Subscriptions (Deep Freeze). Card data never touches our servers. |
| Messages | Outbox table + worker | Messages are never lost if a provider is down, and are never sent twice. |
| Files | S3-compatible (Cloudflare R2) | Cheap, private, signed URLs; no egress fees. |
| Cost | API + worker on one small server, managed Postgres, R2 | Fits the $40–65/month budget. |

## Security model (summary — details in SECURITY.md)

- Staff: password (argon2id) + TOTP two-step for owner and dispatcher; account lockout; rate limits.
- Customers: passwordless one-time codes (SMS/email), office approval for new accounts, self-service account deletion.
- Sessions: random 256-bit tokens, only hashes stored; HttpOnly cookies on web (CSRF-protected), Bearer tokens in native apps.
- Authorization on every route: role permissions + technicians limited to their assigned jobs + customers limited to their own records (IDOR tests on every portal route).
- Costs and margins: owner-only, never in portal responses, PDFs or messages (explicit DTO mappers).
- Database guards: append-only audit log, sealed signed estimates (SHA-256 snapshot), invoice lines frozen once issued, money constraints.
- Uploads: images re-encoded with metadata (GPS) stripped; server-generated storage keys.
- Daily encrypted backups (AES-256-GCM) with retention.

## Main flows

1. **Request → job:** customer requests a visit in the client app → office dashboard → dispatcher creates a job, assigns technicians (overlap warning) → customer notified in their language.
2. **Field work:** technician sees only their jobs → "en route" (customer notified) → start (after-hours determined automatically) → findings + photos per equipment → estimate with options from the price list → customer signs on the technician's phone or in their app (sealed copy) → complete.
3. **Billing:** on completion the invoice is built from the signed option only, with diagnostic fee / waiver, after-hours fee and member discount applied by the pricing engine → customer pays by card or bank (or autopay) → receipt.
4. **Memberships:** Deep Freeze signup with a saved payment method → Stripe subscription → visits scheduled twice a year with reminders; failed payments pause benefits after the grace period; one-tap cancellation.

## Repository layout

See CONVENTIONS.md.
