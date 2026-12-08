# IAS Florida platform

In-house replacement for Housecall Pro: customers and equipment, schedule, technician field work, estimates with signatures, invoices, Stripe payments and Deep Freeze / Glacier memberships.

- **IAS Team** (`apps/team`): staff app for the owner, dispatcher and technicians.
- **IAS Florida** (`apps/client`): customer app.
- **API** (`apps/api`): backend + background worker.

Both apps run in the browser and ship to iPhone and Android with Capacitor.

## Quick start (try it on your computer)

One command runs everything on a laptop with demo data: an embedded PostgreSQL 17, the API, the background worker and both apps. No accounts, no Docker, no internet after `npm install`.

```bash
cd ias-app
npm install        # once (Node 22+: https://nodejs.org)
npm run local      # opens IAS Team (http://localhost:5174) and IAS Florida (http://127.0.0.1:5173)
```

Demo sign-ins: `owner@` / `dispatch@` / `carlos@` / `mike@demo.iasflorida.com`, password `IAS-Demo-Pass-2026` (owner and dispatcher set up two-step verification with an authenticator app at first sign-in). Customer app: phone 305-555-0110; the 6-digit code is printed in the same terminal window. Ctrl+C stops everything; data persists between runs; `npm run local -- --reset` reloads the demo data; `npm run local -- --supabase` connects the apps to the production database instead.

Owner's step-by-step guide (Spanish): [docs/LOCAL.md](docs/LOCAL.md).

## Quick start (development)

Requirements: Node 22, PostgreSQL 16 (or Docker).

```bash
cd ias-app
npm install
npm run db:start                      # local Postgres on port 54329 (or: docker compose -f infra/docker-compose.yml up -d)
cp apps/api/.env.example apps/api/.env   # then fill APP_ENCRYPTION_KEY and APP_HMAC_KEY (openssl rand -base64 32)
npm run db:migrate -w @ias/api
npm run db:seed -w @ias/api           # SEED_DEMO=true for demo data
npm run dev:api                       # http://localhost:4000
npm run dev:team                      # http://localhost:5174
npm run dev:client                    # http://localhost:5173
```

## Quality checks

```bash
npm run typecheck
npm test
npm run e2e        # end-to-end journeys in Chromium (see e2e/playwright.config.ts)
```

`npm run e2e` needs the local Postgres (`npm run db:start`). It recreates its own `ias_e2e` database,
starts its own API (port 4100) and both apps (5273 client, 5274 team) with the clock moved to a
Saturday morning in Miami, and leaves the shared `ias` database and the dev servers alone. Logs,
traces and the message log (texts and emails "sent" during the run) are in `e2e/.local/`.

## Documentation

- [docs/ESTADO.md](docs/ESTADO.md): **start here** — what is built, what is missing (Spanish)
- [docs/ESPECIFICACION.md](docs/ESPECIFICACION.md): the client's specification
- [docs/POR-CONFIRMAR.md](docs/POR-CONFIRMAR.md): open questions and decisions taken meanwhile
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it fits together
- [docs/CONVENTIONS.md](docs/CONVENTIONS.md): coding rules
- [docs/SECURITY.md](docs/SECURITY.md): security model
- [docs/OPERATIONS.md](docs/OPERATIONS.md): deployment, backups, costs
- [docs/DESIGN.md](docs/DESIGN.md): design system
- [docs/MOBILE.md](docs/MOBILE.md): building and publishing the iPhone and Android apps
- [docs/LOCAL.md](docs/LOCAL.md): running everything on one computer with `npm run local` (owner's guide, Spanish)
