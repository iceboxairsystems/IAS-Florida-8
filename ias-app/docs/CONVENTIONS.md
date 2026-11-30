# Engineering conventions (read before writing code)

This is the contract every contributor (human or agent) follows so the pieces fit.

## Layout

```
ias-app/
  packages/shared   @ias/shared  Domain enums, business settings, pricing engine, permissions,
                                 API contract (zod schemas + types), fetch client. No I/O.
  packages/ui       @ias/ui      Design system: tokens, themes (dark + "sol" light), React components.
  apps/api          @ias/api     Fastify + Drizzle + PostgreSQL. REST JSON API + background worker.
  apps/team         @ias/team    Staff app (owner, dispatcher, technicians). Vite + React + Capacitor.
  apps/client       @ias/client  Customer app. Vite + React + Capacitor.
  docs/                          Architecture, security, deployment, open questions.
  infra/                         Docker compose, backup scripts.
```

## Ground rules

- TypeScript strict everywhere. No `any` (use `unknown` and narrow). No `@ts-ignore`.
- Money is **integer cents** (`number`), never floats or strings. Format only at the edge with `formatMoney`.
- Times are stored as `timestamptz` (UTC). Business-hour decisions use `America/New_York` through `@ias/shared` (`toLocal`, `isAfterHours`).
- Phones are stored as E.164 (`+13055551234`), emails lower-case (`normalizeUsPhone`, `normalizeEmail`).
- All user-facing text exists in **English and Spanish**.
- Don't add npm dependencies without the lead's approval (concurrent `npm install` corrupts the tree). Everything needed is installed: see each package.json.
- Do not run `git commit`/`git push`; the lead commits.
- Never commit secrets. Config comes from environment variables (`apps/api/src/config.ts`, `.env.example`).

## API (apps/api)

- Base path `/api/v1`. Three areas:
  - `/api/v1/team/...` staff only. Every route has `preHandler: requireStaff(<permissions>)`.
  - `/api/v1/portal/...` customers only. Every route has `preHandler: requirePortal()` and **always scopes by `portalOf(request).customerId`** — never trust a customer id from the client.
  - `/api/v1/...` public: sign-in and webhooks only.
- A feature lives in `src/modules/<name>/`:
  - `index.ts` exports `ApiModule` with `team`, `portal`, `public` Fastify plugins (already registered in `src/modules/index.ts`).
  - `routes.team.ts`, `routes.portal.ts`, `routes.public.ts` — thin HTTP handlers.
  - `service.ts` — business logic, takes `DbOrTx` so it can run inside a transaction.
  - `dto.ts` — **every response goes through an explicit mapper** (`toXxxDto(row, { includeCosts })`). Never return a raw DB row: it may leak internal notes, costs or tokens.
  - `*.test.ts` — Vitest tests next to the code (see Testing).
- Validate every input with zod via `parse(schema, request.body)` from `src/lib/validate.ts`. Put the request schemas in `packages/shared/src/api/<area>.ts` so the apps reuse them; export response DTO types from there too.
- Errors: throw helpers from `src/lib/errors.ts` (`notFound`, `forbidden`, `conflict`, `badRequest`...). Messages are shown to users: keep them short and friendly. Unknown errors become a generic 500 and are logged.
- Authorization:
  - Permissions per role live in `@ias/shared` `permissions.ts`. Use `requireStaff('jobs.schedule')` etc.
  - **Technicians only see and act on jobs assigned to them.** Check `job_assignments` in the service for every technician request (a 404, not 403, for jobs that aren't theirs).
  - **Costs and margins are owner-only** (`canSeeCosts(request)`), and never appear in portal responses, PDFs or notifications to customers.
  - **Internal notes** (`internalNotes`, `accessNotes`) never appear in portal responses.
- Database: Drizzle ORM (`src/db/schema/*`), `casing: 'snake_case'` (camelCase in TS). Use the query builder; never build SQL with string concatenation. For multi-step writes use `db.transaction`.
- Schema changes: only additive changes in the schema file for your area, and tell the lead. Don't create migrations; the lead generates them. Tests push the schema automatically.
- Integrity guards in `src/db/sql/guards.sql` (Postgres triggers): audit log is append-only, signed estimates are sealed, invoice lines are frozen once the invoice leaves `draft`. Design around them.
- Audit sensitive actions with `audit(db, request, { action, entityType, entityId, metadata })` (`src/lib/audit.ts`). Action names: `area.verb`, e.g. `estimate.signed`, `invoice.voided`, `staff.role_changed`. No secrets in metadata.
- Automatic messages: call `notify(db, {...})` from `src/modules/notifications/service.ts` inside your transaction. Never call SMS/email providers directly.
- Files: `request.server.deps.storage` (local disk in dev, S3/R2 in production). Keys are generated server-side.
- Settings: `getSettings(db)` from `src/lib/settings.ts` (diagnostic fee, after-hours fee, tax, hours...). Never hard-code those values.
- Pricing: invoices are priced only with `priceInvoice` from `@ias/shared`.
- Pagination: `?cursor=&limit=` returning `{ items, nextCursor }` (`Page<T>`).
- IDs are UUIDs. Human numbers (`number` column) are shown as J-1001, E-1001, INV-1001.

## Testing

- Start Postgres once: `npm run db:start` (repo root). Already running in this container on port 54329.
- `npx vitest run --root apps/api` (or `-t name` / a file path). Each run gets its own throw-away database, so parallel runs don't collide.
- Use `test/helpers.ts`: `setupTestApp()`, `t.reset()`, `t.staff('owner')`, `t.customer()`, `t.portalUser(customerId)`; call routes with `t.app.inject({ headers: actor.headers })`.
- Every route needs tests for: happy path, validation error, unauthenticated (401), wrong role (403), and for portal routes **another customer's data is not reachable (404)**.
- Shared package: `npx vitest run --root packages/shared`.

## Apps (apps/team, apps/client)

- React 19 + React Router 7 + TanStack Query + Tailwind CSS 4 + `@ias/ui` components. Icons: lucide-react. Animation: motion.
- API calls only through the client from `@ias/shared` (`createApiClient`) wrapped in TanStack Query hooks per area (`src/api/<area>.ts`).
- Every screen handles loading (skeletons), empty and error states, works at 360px wide, and is fully bilingual.
- Accessibility: real buttons/links, labels on inputs, visible focus, 44px touch targets, color contrast AA in both themes.
- Never show costs in the client app. In the team app show costs only when the signed-in role is owner.
