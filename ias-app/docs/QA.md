# Release QA: the polish wave

Final QA pass over the customer app (**IAS Florida**, `apps/client`) and the staff app (**IAS Team**,
`apps/team`) after the wave that brought the official logo, the Housecall Pro price book (420 items,
grouped), Supabase provisioning, English as the default language and the motion/depth polish.
Date: December 8, 2026. Everything below was run from `ias-app/`.

## 1. End-to-end journeys (`npm run e2e`)

The suite builds its own database (`ias_e2e`), API (port 4100) and apps (5273/5274) on a shifted clock
(the next Saturday, 9:30 AM Miami time) and runs the journeys in order.

| Run | Result | Time |
| --- | --- | --- |
| Before this pass | 13 passed, 4 failed, 2 did not run (19) | 2.0 min (stopped early) |
| After this pass | **25 passed, 0 failed (25)** | 3.8 min |

What failed before, and why: the e2e seed imports the real Housecall Pro list when the two CSV exports
are on the machine, and retires the starter placeholders ("Labor (per hour)", "Dual run capacitor
replacement"…) that the old journeys quoted. The fee settings the list implies ($105.93 diagnostic,
not taxable) also replaced the hard-coded `$99 + 7%`. The journeys now read the items and the fee
settings from the run's database (`e2e/support/catalog.ts`) and compute the money they expect, so they
pass with the Housecall list and with the starter list alike.

| # | Journey | Status |
| --- | --- | --- |
| 00 | Servers up; browser, database and tests agree on the shifted Saturday | pass |
| 01a | New customer registers, office approves and links, customer signs in | pass |
| 01b | Customer requests a visit; office schedules it, sees the overlap warning | pass |
| 01c | Technician on a phone: en route, inspection, photo, 3-option estimate from the real price list, signed on site, cash | pass (adapted) |
| 01d | Customer sees the finished visit, the sealed estimate, the paid bill and its PDF | pass (adapted) |
| 01e | Customer signs an office estimate and declines another | pass (adapted) |
| 02 | Completing with an unsigned estimate bills only the diagnostic (+ Saturday fee) | pass (adapted) |
| 03 | Permissions: dispatcher sees no costs; technician and customer can't reach others' records | pass |
| 04 | Owner: fee setting, message template, reports, CSV export, invoice on a phone | pass |
| 05 | Spanish + sol smoke over every screen of both apps (3 tests) | pass |
| 06 | Office customer page: delete/retire equipment, archive/restore an address | pass |
| 07 | QR stickers and the 3D home (4 tests) | pass |
| **08 (new)** | English is the default for an `es-US` device on both apps; the ES switch works and is remembered | pass |
| 08 | The official logo (vector, accessible name "IAS Florida…") on both sign-ins and in both shells | pass |
| 08 | Price book: grouped by category → subcategory, collapsible and remembered; search by name and by part number; costs/margins/internal notes owner-only on screen and in the data | pass |
| 08 | Technician's "Add from price list": subcategory chips narrow the list, "Quote on site" items are labeled, search by part number works with a chip active | pass |
| 08 | Commercial diagnostic fees save, persist and show again (with "Last changed … by") | pass |
| 08 | `prefers-reduced-motion`: no intro splash, no endless animations on the welcome, sign-in, dashboard and schedule screens; client-side navigation still swaps screens | pass |

Total runtime: 3.8 minutes (the budget was 6).

## 2. Screen sweep

A Playwright script (`.local/qa/sweep.ts`, not shipped) opened every route of both apps against the
dev stack for every role and recorded console errors, uncaught exceptions, HTTP errors, horizontal
overflow, clipped text, touch targets under 40 px, controls without an accessible name, unlabeled
fields, broken images, raw translation keys and `{placeholders}`, UI words in the wrong language,
`<html lang>`/theme mismatches, layout shift (CLS) and settle time, plus a full-page screenshot.

| Dimension | Values |
| --- | --- |
| Roles | signed out (both apps), owner, dispatcher, technician (Carlos), customer (María) |
| Routes | 96 (37 owner, 34 dispatcher, 12 technician, 28 customer, 5 + 6 public) |
| Widths | 360, 390, 768, 1440 (phones with touch emulation) |
| Themes | dark, sol |
| Languages | EN (default), ES |
| Page loads | 1,416 in the full matrix (4 browsers at once), then 595 again one at a time for the 5 screenshot combos |

The first pass ran four browsers on one staff session and tripped the API's 300-requests-a-minute
limit, which surfaced the API bug in §4 (error states and one crash). The second pass, one page at a
time after the fixes below: **no uncaught errors, no console errors, no error states, no horizontal
overflow, no broken images, no raw keys or placeholders, no unlabeled fields, no unnamed controls, no
page over 3 s, every page in the requested language and theme.** What the report still lists is
understood: visually-hidden captions and legends (1 px boxes flagged as clipped), hidden native
radios/checkboxes (1 px targets), decorative glows that extend past the viewport without making the
page scroll, item names and demo data that contain English words on Spanish pages ("Electronic Leak
Search", a property named "Home"), the sign-estimate screen (which deliberately sets `<html lang>` to
the customer's language), and the UI-package items in §7.

## 3. Defects found and fixed (apps)

| Where | Defect | Fix |
| --- | --- | --- |
| `apps/team/src/features/estimates/components/PriceBookSheet.tsx` | Searching the price list while a category chip was active found nothing (a technician typing a part number got "No matches") | The search box now looks through the whole list; the chips only narrow the browse list |
| same | "Quote on site" items (price $0) showed as **$0.00** in the technician's picker | Labeled "Quote on site" / "Cotizar en sitio", like the office page |
| same | Subcategory chips announced as "Categories" (same `aria-label` as the category chips) | Own label "Subcategories" / "Subcategorías" |
| `apps/team/src/pages/jobs/NewJobPage.tsx` | At 360 px the "Schedule now / Leave unscheduled" control covered the "When" title | The title keeps a minimum width so the control wraps under it |
| `apps/team/src/pages/settings/SettingsPage.tsx` | At 360 px the sticky save bar's "Save changes" button ran off the right edge | The bar wraps: badge on top, Cancel + Save on their own line |
| `apps/team/src/features/field/pages/MyDayPage.tsx` | "Good afternoon, Ca…": the technician's greeting was truncated at 360 px | Wraps instead |
| `apps/team/src/pages/registrations/RegistrationsPage.tsx` | Sign-up with no suggested match offered "Or find another customer" (there was no first option) | "Find an existing customer" / "Buscar un cliente existente" when there are no matches |
| `apps/team/src/pages/invoices/InvoiceDetailPage.tsx` | "No diagnostic charge — work approved · $105.93" rule chip ran off the card at 360 px (Spanish) | The chip wraps |
| `apps/team/src/pages/requests/RequestsPage.tsx` | The customer's phone link on a request was 25 px tall | 44 px hit area |
| `apps/team/src/components/AuthLayout.tsx` | On desktop the sign-in brand panel was `aria-hidden`, so no logo was announced | The logo is exposed; only the marketing copy stays decorative |
| `apps/team/src/components/PasswordInput.tsx` | Show/hide password button was 36 × 36 px on touch screens | 44 px on coarse pointers |
| `apps/team/src/pages/auth/SignInPage.tsx` | "Forgot your password?" had a 20 px tap height | 44 px hit area, same layout |
| `apps/team/src/pages/customers/customerTabs.tsx` | History timeline links were 21 px tall | 44 px hit area, same layout |
| `apps/team/src/pages/pricebook/PriceBookPage.tsx` | 420 rows laid out at once (5.6 s to settle on the dev server at 1440) | `content-visibility: auto` per category: groups below the fold render when scrolled to |
| `apps/client/src/i18n/account.ts` | "Cerrar sesión en todos los dispositi…" truncated at 360 px | "Salir de todos los dispositivos" |
| `apps/client/src/screens/account/Account.tsx` | Profile card skeleton was a quarter of the loaded card's height (CLS 0.26 on phones) | Skeleton with the loaded shape |
| `e2e/support/actors.ts` | Two-step enrollment step matched the Spanish checkbox label only by chance of casing | Case-insensitive match |

## 4. API finding (fixed after this pass)

**Rate-limited responses are sent with HTTP 200.** `apps/api/src/app.ts:77-89` registers
`@fastify/rate-limit` with an `errorResponseBuilder` that returns a plain object
(`{ statusCode, error }`). `@fastify/rate-limit` 10.3 *throws* whatever the builder returns
(`node_modules/@fastify/rate-limit/index.js:333`); Fastify only treats thrown `Error` instances as
errors, so the plain object is serialized as a normal **200** payload and the app's `setErrorHandler`
(which does map a 429 correctly, `app.ts:123-125`) never runs. The default builder returns an `Error`
with `statusCode`, which is what makes the status stick.

Reproduction (one signed-in session, cookie only; `AUTH_RATE_LIMITS` doesn't change the global limit):

```bash
# 400 GETs in under a minute with the same session cookie: the ones past the limit answer
# HTTP 200 with {"statusCode":429,"error":{"code":"rate_limited",...}} (100 of 400 in our run)
for i in $(seq 1 400); do curl -s -o /dev/null -w '%{http_code}\n' -H "Cookie: ias_session=<session>" \
  -H 'X-Requested-With: ias-app' http://127.0.0.1:4000/api/v1/team/jobs/<id>/timeline & done; wait
```

Effect on the apps: the shared client treats any 2xx JSON as data, so a rate-limited page receives
`{statusCode, error}` where it expects a job or a timeline. During the sweep (four browsers sharing one
session) this crashed the office job page three times (`JobDetailPage.tsx`: `job.findings.length` /
`timeline.data.items.length` on the error body) and showed "We couldn't reach IAS Team" on others. Real
users are unlikely to make 300 requests a minute, but any 429 reaching a browser today is a wrong-shaped
200. Suggested fix: return an `Error` from the builder (or drop the custom builder and let the app's
error handler translate the default one), and consider having the shared client reject 2xx bodies that
carry `statusCode >= 400`.

Also noted (no change needed): with `SMS_PROVIDER=console` and no worker running, sign-in codes for the
dev stack are only "sent" when the worker runs; the sweep used a small outbox runner for that.

## 5. Accessibility pass

Keyboard-only walk (Tab/Enter/Escape/arrows, no mouse; `.local/qa/keyboard.ts`) through the team app:
sign-in → two-step code → dashboard → skip link → Jobs → a job row (Enter opens it) → arrow keys across
the job's tabs → "New estimate" → dialog (focus lands on the title) → Create → builder → "Add from price
list" (focus lands in the search box; ArrowDown + Enter adds an item and the status is announced; 12
Tabs stay inside the sheet; Escape closes it and focus returns to the button) → Send dialog → Escape
(focus back on Send). And through the customer app: home → skip link → Visits → a visit card (Enter
opens it). The estimate signing flow is covered by journey 01e.

- Every stop had a visible focus ring (the sol ring is 3 px; table rows draw it around the whole row;
  the "New estimate", "Create" and "Send" buttons all show it).
- The skip link appears on the first Tab in both shells and jumps to the content.
- Dialogs and sheets trap focus, close on Escape and return focus to the control that opened them.
- All form fields have labels; all icon buttons have names (sweep: 0 unnamed, 0 unlabeled).
- Contrast in sol: a sampler over 15 main screens found no text pair under AA. (Active segment labels
  are white on the sliding pill, which the sampler can't see; checked by eye.)
- Touch targets: 44 px everywhere except the EN/ES toggle buttons (39 × 44 px, `@ias/ui`; widened to 44 px after this pass), the small
  `Switch` track (40 × 24 / 52 × 32 px, `@ias/ui`; its label row is the tap area) and native
  checkboxes (22 px inputs inside 44 px label rows). These live in the UI package, outside this pass.
- One extra tab stop: each `role="tabpanel"` (`@ias/ui` Tabs) takes focus with no visible ring. Harmless
  but worth removing from the tab order when the panel has focusable content.

## 6. Quality gates (final)

| Gate | Result |
| --- | --- |
| `npm run typecheck` | pass |
| `npx eslint .` | pass |
| `npx vitest run --root apps/client` | 64 passed |
| `npx vitest run --root apps/team` | 143 passed |
| `npm run build -w @ias/client -w @ias/team` | pass |
| `npm run e2e` | 25 passed |

Re-run after the post-QA fixes (API 429 status, English demo profiles, UI touch targets, `sharp` 0.35 and
`nodemailer` 10): `npm run typecheck` pass · `npx eslint .` 0 problems · vitest API 857, shared 23, ui 48,
client 64, team 143 · `npm run build --workspaces` pass · `npm run e2e` 25 passed (3.9 min).

## 7. What is left (and why)

- **HTTP 200 on rate limit** (API, §4): fixed after this pass. The custom `errorResponseBuilder` was
  removed from `apps/api/src/app.ts`, so the plugin throws the default `Error` and the app's error handler
  answers `429 { error: { code: 'rate_limited' } }` with `Retry-After` (regression test
  `apps/api/src/lib/rate-limit.test.ts`). The shared client (`packages/shared/src/http.ts`) also rejects a
  2xx whose body is an error (`statusCode ≥ 400` + `error.code`) instead of handing it to a screen.
- **Font swap layout shift on slow networks**: the sweep saw CLS 0.1–0.2 on a few phone screens only
  while the dev server was saturated; isolated loads show 0.000. The self-hosted fonts are in `@ias/ui`.
- **Inside `@ias/ui`** (§5): fixed after this pass: the EN/ES toggle buttons are 44 px on touch screens and
  the `EquipmentCard` type label wraps under a long brand/model at 360 px instead of being cut off.
  Still as they were: the small `Switch` track (its label row is the tap area) and focusable tab panels
  without a visible ring.
- **Price book page weight**: 420 rows still ship to the browser in one query (instant search is the
  point); `content-visibility` keeps layout cheap, virtualization would be the next step if needed.
- **Dev data** (changed after this pass: the demo owner, dispatcher, Mike, María and Patricia now have English
  profiles; Carlos keeps Spanish so the Spanish UI can be seen with a real profile): demo staff had Spanish as their profile language, so the team app opened in Spanish for
  them after sign-in (by design: profile wins over the English default; a fresh device without a profile
  is English, see journey 08).

## 8. Screenshots

`docs/screens/final/` holds 16 representative screens (both apps, both themes, English; 3.1 MB). The
sweep's full set is kept out of the repository under `.local/qa/out/`, with the scripts that produced it
(`sweep.ts`, `keyboard.ts`, `final-shots.ts`, `dev-outbox.ts`) under `.local/qa/`.

---

# Wave 3 (December 16, 2026): eight QA agents, four fixers

Scope asked by the owner: review every section of both apps, the API and the Supabase database, hunt for
anything that does not work or does not make sense, and fix it; the app must feel professional and the
database must be safe. Method: eight independent QA agents, each owning an area, testing the running apps
(Playwright, phone and desktop viewports, both themes, both languages) and reading the code of their area,
on a shared development stack with demo data; their findings (`S1` blocker · `S2` wrong result in a common
path · `S3` minor malfunction or confusing behaviour · `S4` polish) were then handed to four fixer agents
working in isolated copies of the repository (database/infra, API, IAS Team, IAS Florida), plus one content
agent for the Spanish price-book texts. Raw findings, scripts and screenshots stay outside the repository
(`.local/wave3/`).

| Area (agent) | Coverage | S1 | S2 | S3 | S4 |
| --- | --- | --- | --- | --- | --- |
| Database and Supabase | live catalog vs repository (tables, constraints, indexes, triggers, RLS, grants, buckets), data sanity, migrations path, backups and restore procedure | 0 | 3 | 6 | 5 |
| API security | static review of every route and live probes: tenancy/IDOR matrices, auth lifecycle, CSRF/CORS, uploads, money, logs, dependencies (`npm audit --omit=dev`: 0) | 0 | 1 | 1 | 4 |
| Customer app: sign-in, sign-up, account | phone/email codes, validation matrix, pending approval, account settings, QR landing, deep links | 0 | 2 | 5 | 7 |
| Customer app: core screens | home, visits, billing, estimates and signing, memberships, 3D home, requests, both languages and themes, 360–1280 px | 0 | 1 | 6 | 6 |
| IAS Team: office A | sign-in/two-step/recovery/invites, Today, Schedule, Jobs, Requests, Sign-ups, Customers, dispatcher limits | 0 | 0 | 3 | 5 |
| IAS Team: office B | estimates, invoices and payments, price book, reports and exports, team, settings and templates, memberships | 0 | 3 | 10 | 4 |
| IAS Team: technician | My day, job flow, inspection, photos, field estimates and signatures, invoices and collection, permissions, offline, Spanish profile | 0 | 2 | 7 | 9 |
| UX and copy | every screen of both apps for sense, consistency, English and Spanish copy, notification and PDF texts, docs | 0 | 1 | 8 | 23 |
| **Total** | | **0** | **13** | **46** | **63** |

No blocker was found. The thirteen S2 findings were: owners locked out of production by expired invite
links; a restore procedure that would not have worked with a whole-database dump of a Supabase project;
a Management API endpoint that returns the project's JWT secret; a sign-up that trusted an unverified
second contact; a membership "cancel at period end" that cancelled immediately; a $0 draft invoice that
could be issued; two different money parsers in the staff app; a membership counter that counted next
year's visits; a sign-up that ignored the language toggle; a sign-up with an e-mail already on another
account that silently did nothing; yearly agreements shown as "/mo"; "quote on site" items that could be
sent and signed at $0; and a job completed with a draft estimate that billed nothing. What was changed for
each area is recorded in the fixers' changelogs and summarised in `docs/ESTADO.md`; the verification gates
after the fixes are listed at the end of this section.

## 9. Hosted demo rehearsal (December 16)

The private demo for four invited testers (`render.yaml` at the repository root, guide in
`docs/DEMO-RENDER.md`) was rehearsed locally as close to Render as a machine gets:
`node scripts/demo-hosted-rehearsal.cjs` builds the API bundle and both web apps exactly as
`infra/Dockerfile.demo` does (`VITE_API_URL=""`, `VITE_PREVIEW=true`), starts both services through
`infra/demo-entrypoint.sh` with `NODE_ENV=production` and `IAS_PREVIEW=true` behind local HTTPS
terminators, and drives four browser contexts at once (owner and dispatcher on desktop, technician
and customer on 390 px phones).

What it covers: derived keys, preflight, migrations and a single seed under a lock; the gate on
pages, assets and API (health open); four people through the gate at once; sign-in, reload,
sign-out and back without touching the other sessions; one shared visit from the customer's request
to the dispatcher's booking, the technician's estimate, the customer's signature, completion,
exactly one invoice, cash payment, the customer's paid bill and the owner's reports; role
visibility; signed-out behaviour; phone overflow; console errors and 5xx; secrets never in logs.

Found and fixed on the way:

| # | Finding | Fix |
| --- | --- | --- |
| H-1 | The compiled `node dist/db/migrate.js` exited 0 doing nothing (tsup code splitting), and once fixed it ran the seed twice (an imported module's own command line was inlined) | One file per entry, commands separated from libraries, demo data refused on foreign databases before any migration; `test/dist-cli.test.ts` runs the real bundle |
| H-2 | The gate refused every code, the right one too: its page asks for no referrer, so the browser posts with `Origin: null` | `Sec-Fetch-Site` decides; same-origin referrer policy; unit test |
| H-3 | Two services with their own generated keys and their own disks would not read each other's encrypted values, tokens or photos | One shared `DEMO_KEY_SEED` (env group) and files in the demo database (`STORAGE_DRIVER=database`) |
| H-4 | After "Approve and sign" the URL changed but the estimate stayed on screen | Page changes no longer wait for the old page's exit animation |
| H-5 | After "Complete the job" the dialog's dark backdrop could stay over the page | Leaving dialogs, sheets and toasts stop blocking at once and hide themselves after 450 ms if their exit animation has not finished |
| H-6 | The "Test version" badge floated over the header (logo, EN/ES toggle, call button) on phones | A strip in the page flow above the header, theme colors |
| H-7 | "Collect payment" opened on Card and asked Stripe for a payment (503) in a demo without card processing | The test build starts on cash; Card still explains that cards are off |
| H-8 | Customer app gave no feedback for an action tried without network (local rehearsal DR-1) | Offline banner, and submits fail at once with "No connection" |
| H-9 | When the gate cookie went away (expired after 7 days, or `/__gate/logout`) with the app open, a request in flight got the gate's 401 and both apps treated it as a signed-out session | The gate's 401 (`demo_gate_required`) only reloads the page to show the gate; the session stays (both apps, photo uploads too) |

A note on the browser clock: the rehearsal shifts the date to a weekday morning so "today 12–2 PM"
is always bookable. Under four simultaneous pages, Playwright's fake clock (both `clock.install`
and `setFixedTime`) occasionally left motion animations unfinished; with the real clock the same
four-context probe never did. H-4 and H-5 make the apps independent of that either way.

Final result on the commit that closes these findings: **30 of 30 checks passed** (fresh builds,
both services through the real entrypoint, four sessions at once). Other gates: typecheck and lint
clean; API 960 tests, shared 28, ui 50, client 93, team 166; end-to-end journeys 29 of 29; the local
four-role rehearsal (`npm run demo:check` against `npm run local`) 26 of 26, offline retry included.

CI also caught one older bug while this ran: the payment and membership lists kept their page
cursor in milliseconds while Postgres keeps microseconds, so a row created in the same millisecond as
the last row of a page could be skipped. Both lists now page on exact microseconds
(`apps/api/src/lib/keyset.ts`), with a regression test.

How to repeat: from `ias-app`, with the local Postgres running (`npm run db:start`), run
`node scripts/demo-hosted-rehearsal.cjs` (add `--no-build` to reuse the last builds). Logs and
screenshots go to `.local/demo-hosted-rehearsal/`.

