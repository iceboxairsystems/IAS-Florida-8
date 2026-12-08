# IAS design system (`@ias/ui`)

The shared look of **IAS Team** (owner, dispatcher, technicians) and **IAS Florida** (customers).
Same brand as the website: the official logo (cyan asterisk, orange bar, "IAS / FLORIDA LLC"; see
§ Logo), dark navy, ice blue, sunset orange, aurora glows, glass cards, Fraunces for display and
Manrope for UI. It adds a light high-contrast **sol** theme for phones
in the Miami sun.

Everything lives in `packages/ui`. The playground in `packages/ui/playground` shows every component
with realistic HVAC data, in both themes and both languages.

| Dispatcher (dark) | Dispatcher (sol) |
| --- | --- |
| ![Dashboard, dark](design/dashboard-dark-1440.png) | ![Dashboard, sol](design/dashboard-sol-1440.png) |
| ![Schedule, day view](design/schedule-day-dark-1440.png) | ![Schedule, week view](design/schedule-week-sol-1440.png) |
| ![Estimate with signature](design/estimate-signature-dark-1440.png) | ![Customer with memberships (es)](design/customer-membership-sol-es-1440.png) |

| Phone · dark | Phone · sol (es) | Technician · dark | Technician · sol (es) | Options · sol | Sheet · sol |
| --- | --- | --- | --- | --- | --- |
| ![](design/dashboard-dark-390.png) | ![](design/dashboard-sol-es-390.png) | ![](design/job-technician-dark-390.png) | ![](design/job-technician-sol-es-390.png) | ![](design/estimate-options-sol-390.png) | ![](design/sheet-sol-390.png) |

More: [schedule on a phone](design/schedule-day-dark-390.png), [customer page (dark)](design/customer-membership-dark-1440.png),
[full component catalog](design/components-dark-1440-full.png).

---

## 1. Principles

1. **One brand, two lights.** Dark is the default and matches the website. **Sol** is for outdoors:
   near-white surfaces, near-black text, every text pair AA or better (most AAA), input borders ≥ 3:1,
   thicker focus ring. Nothing is a `dark:` variant: components read semantic tokens, so the same
   class works in both themes.
2. **Thumb first.** Every touch target is ≥ 44 px (`sm` controls grow to 44 px on touch screens).
   Phones get a bottom tab bar, bottom sheets and dialogs anchored to the bottom, full-width actions.
   Inputs are 16 px on touch screens so iOS never zooms.
3. **Status = color + text, always the same.** One map (`STATUS_STYLES`) decides colors for job,
   estimate, invoice, payment and membership statuses. A pill always has a label, never color alone.
4. **Money is cents.** `MoneyText` formats integer cents with `formatMoney`, tabular digits, and shows
   discounts as `−$51.00` in green.
5. **Miami time.** Dates and windows are shown in `America/New_York` whatever the device zone
   (`useFormatters`).
6. **Bilingual by construction.** Components ship their own English and Spanish strings; apps add
   theirs through the same tiny typed i18n.
7. **Motion that helps.** Short springs for overlays, tabs and selection; nothing loops except live
   indicators (en route, in progress). `prefers-reduced-motion` turns animation off globally.

## 2. Using it in an app

**CSS** (`apps/team/src/index.css`, same for `apps/client`):

```css
@import 'tailwindcss';
@import '@ias/ui/styles.css';
/* Path from this CSS file to the package. Lets Tailwind see the classes used inside @ias/ui.
   (styles.css also declares it, this line keeps it explicit.) */
@source '../../../packages/ui/src';
```

Vite needs `@tailwindcss/vite` and `@vitejs/plugin-react` in `vite.config.ts`. Don't import
`tailwindcss` twice, and don't import the fonts again: `styles.css` already brings Manrope and
Fraunces (self-hosted, `@fontsource-variable`), tokens, the Tailwind theme, base styles and utilities.

**Providers** (`main.tsx`):

```tsx
import { UiProvider } from '@ias/ui';
import { dictionaries } from './i18n';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UiProvider dictionaries={dictionaries} defaultTheme="dark">
      <App />
    </UiProvider>
  </StrictMode>,
);
```

`UiProvider` = `ThemeProvider` + `I18nProvider` + `ToastProvider` + motion that honors reduced motion.
Use the pieces separately if you need to (e.g. a controlled `language` from the user's profile:
`<UiProvider language={profile.language} onLanguageChange={saveLanguage}>`).

`index.html` should have `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
(safe areas for the notch) and may set `data-theme="dark"` on `<html>` to avoid a flash.

**Dictionaries** (`src/i18n.ts`):

```ts
import { defineDictionaries, useT } from '@ias/ui';

export const dictionaries = defineDictionaries({
  en: { 'jobs.title': 'Jobs', 'jobs.count': '{count} jobs today' },
  es: { 'jobs.title': 'Trabajos', 'jobs.count': '{count} trabajos hoy' }, // TS errors if a key is missing
});
export type AppKey = keyof typeof dictionaries.en;
export const useAppT = () => useT<AppKey>();   // t('jobs.count', { count: 3 })
```

Lookup order: app[lang] → app.en → package[lang] → package.en → the key. Apps can override any
package string (e.g. `'ui.retry'`). The language persists in `localStorage` (`ias.language`) and sets
`<html lang>`.

**Formatters**: `const f = useFormatters();`

| Call | Result (en) | Result (es) |
| --- | --- | --- |
| `f.money(10593)` | $105.93 | $105.93 |
| `f.window(start, end)` | Tue, Dec 1 · 10 AM–12 PM | mar, 1 de dic · 10 a.m.–12 p.m. |
| `f.timeRange(start, end)` | 8:30–10 AM | 8:30–10 a.m. |
| `f.date(d, 'medium' \| 'weekday' \| 'day' \| 'full' …)` | Dec 1, 2026 / Tue, Dec 1 / Tuesday, December 1 | 1 dic 2026 / … |
| `f.time(d)`, `f.dateTime(d)`, `f.relative(d)`, `f.phone(e164)`, `f.percent(0.14)`, `f.clockRange(480, 600)` | | |

Bare dates (`"2019-05-14"`) stay on that day (they are anchored at noon UTC).

**Theme**: `const { theme, setTheme, toggleTheme } = useTheme();` sets `data-theme` on `<html>`,
`color-scheme`, and `<meta name="theme-color">`; persists in `localStorage` (`ias.theme`); follows other tabs.

## 3. Tokens

Raw values are CSS variables `--ias-*` in `src/styles/tokens.css`. Tailwind classes map to them in
`src/styles/theme.css` (`@theme inline`), so `bg-surface`, `text-muted`, `border-border`,
`text-primary`, `bg-primary/12`… follow the theme. Opacity modifiers work on every color.

### Color

| Token / class | Dark | Sol | Use |
| --- | --- | --- | --- |
| `bg` | `#050b14` | `#f3f6fa` | Page background |
| `surface` = `surface-1` | `#0a1929` | `#ffffff` | Cards, inputs, sidebar |
| `surface-2` | `#0f2236` | `#eef2f7` | Raised: popovers, table header, toasts |
| `surface-3` | `#16304a` | `#e2e8f0` | Highest: tooltips, switch track, disabled fill |
| `border` | ice 12% | `#c5d0dc` | Dividers, card edges |
| `border-strong` | `#506a87` | `#7b8ca2` | Input and outline-button borders (≥ 3:1) |
| `fg` (= `text`) | `#f3f7fc` | `#040a12` | Primary text |
| `muted` | `#a3b3c6` | `#2b3a4c` | Secondary text |
| `subtle` | `#8a9bb1` | `#475569` | Tertiary text, captions, icons |
| `primary` | `#7dd3fc` ice | `#0369a1` | Links, selection, focus, info accents |
| `primary-fg` | `#03121f` | `#ffffff` | Text on `bg-primary` |
| `accent` | `#fb923c` sunset | `#9a3412` | Highlights, eyebrows, badges |
| `highlight` | `#fb923c` | `#ea580c` | Live indicators (schedule "now" line) |
| `success` / `warning` / `danger` / `info` / `violet` / `neutral` | `#34d399` / `#fbbf24` / `#fb7185` / `#a5b4fc` / `#c4b5fd` / `#a3b3c6` | `#065f46` / `#854d0e` / `#be123c` / `#4338ca` / `#6d28d9` / `#334155` | Status |
| `danger-solid` | `#e11d48` | `#be123c` | Destructive button fill (white text) |
| `focus` | `#7dd3fc`, 2 px | `#0b5cad`, 3 px | Focus ring |
| `on-sunset` | `#1c0900` | same | Text on the sunset gradient (AA on every stop) |

Brand constants (same in both themes): `ice`, `ice-deep`, `sunset`, `sunset-deep`, `navy`, `deep`,
gradients `bg-sunset`, `bg-ice`, `bg-gold`.

### Logo

The official logo (the owner's artwork is `brand/logo-official.jpg`): a cyan eight-arm asterisk, a thin
orange bar and the wordmark "IAS" over "FLORIDA LLC". It is drawn as vectors in `src/brand/`
(Manrope outlines with the layout baked in, generated by `scripts/brand-assets.mjs`), so it is
identical in both apps, the PDFs, the e-mails, the QR stickers and the app icons.

| Dark (official) | On light (sol, paper) | Mono (stickers, B&W print) | Mark |
| --- | --- | --- | --- |
| ![](brand/logo-official.svg) | ![](brand/logo-on-light.svg) | ![](brand/logo-mono-black.svg) | ![](brand/mark.svg) |

**In the apps.** `<Logo variant="full | wordmark | mark" size="sm | md | lg" product="Team" />` and
`<LogoMark size={n} />` follow the theme (white "IAS" in dark, navy in sol); `mode` forces one
(`mode="mono" color="#000"` for print). Sizes: `sm` 32 px (sidebars, top bars), `md` 40 px (sign-in
panels), `lg` 52 px (splash screens); the lockup is 3.44 × as wide as tall. Explicit components:
`<IasLogo>`, `<IasMark>`, `<IasWordmark>` (`mode`, `height` / `size`, `color`, `title`). Strings for
PDF, e-mail and scripts: `iasLogoSvg()`, `iasMarkSvg()`, `iasWordmarkSvg()`, `iasAppIconSvg()`,
`BRAND_COLORS`, `LOGO_GEOMETRY` (all exported from `@ias/ui`; the API has its own generated copy of
the geometry in `apps/api/src/lib/brand-geometry.ts` for pdfkit).

**Color modes.**

| Mode | "IAS" | Mark | Bar and "FLORIDA LLC" | Use |
| --- | --- | --- | --- | --- |
| `onDark` (official) | white → `#e2e8f0` | `#68ddff` → `#04c7ff`, top → bottom | `#f97316` | Dark theme, navy or dark photo backgrounds, app icons, e-mail header |
| `onLight` | navy `#0a1929` | same | same | Sol theme, white paper, light backgrounds |
| `mono` | one color | one color | one color | QR stickers and documents (black), embroidery on dark fabric (white) |

The mark never changes color; only the "IAS" ink follows the background.

**Clear space and minimum sizes.** Keep at least one fifth of the mark's height clear on every side
(20 lockup units: the `padding` option of the SVG helpers; the files in `brand/` include it). Smallest
on screen: 24 px tall for the lockup (32 px preferred: "FLORIDA LLC" is 4 px tall at 24 px) and 16 px
for the mark; below that, use the mark alone. Favicons under 32 px use thicker arms on purpose. In
print: 0.2 in for the lockup, 0.1 in for the mark. The e-mail header uses a 42 px PNG of the mark with a
text wordmark, because inline SVG doesn't render in most inboxes.

**Don't.** Recolor it (no cyan letters, no orange mark, no gradient in mono), rotate, stretch, outline
it, add shadows or glows, or put it on cyan or orange. Don't reset the wordmark in another font or
rewrite it ("IAS Florida" in running text is fine; the logo stays the logo). Don't put the color
version on busy photos (use mono white). Don't use the old snowflake-in-a-tile mark. A `tagline`
other than "FLORIDA LLC" renders as live text and is for internal use only; product names go in the
chip (`product="Team"`), never inside the logo.

**Files and regeneration.** `brand/`: `logo-official.svg` (dark, on navy), `logo-on-light.svg`,
`logo-mono-black.svg`, `logo-mono-white.svg`, `mark.svg`, `app-icon.svg`, and a 2000 px PNG of each
for the website, uniforms and print. `npx tsx scripts/brand-assets.mjs` regenerates them together with
the iOS/Android icons and splash screens, favicons, PWA icons and the e-mail PNG. Screenshots of the
logo in place, with a comparison against the original: `screens/brand/`.

Soft status surfaces are `bg-<tone>/12 text-<tone>`: dark tint with bright text in dark mode, light
tint with dark text in sol; both pass AA.

### Type

| Class | Size | Font | Use |
| --- | --- | --- | --- |
| `text-display` | 32–48 px fluid | Fraunces | Hero numbers, marketing-like headers |
| `text-title` | 28 px (34 px ≥ sm in PageHeader) | Fraunces | Page titles |
| `text-heading` | 20 px | Fraunces | Section and card titles |
| `text-body` / default | 15–16 px | Manrope | UI text |
| `text-caption` | 13 px | Manrope | Hints, meta |
| `text-micro`, `eyebrow` | 11 px, uppercase mono | system mono | Labels, eyebrows |

`font-display` (Fraunces, optical sizes), `font-sans` (Manrope), `font-mono`. Numbers that line up
use `tabular-nums`. `h1`–`h3` default to Fraunces.

### Shape, depth, motion, layout

| Token | Value |
| --- | --- |
| `rounded-xs/sm/md/lg/xl/2xl/pill` | 6 / 10 / 14 / 18 / 24 / 28 / 999 px (buttons are pills, fields `md`, cards `xl`) |
| `shadow-card`, `shadow-pop` | Resting card, floating layer (theme aware) |
| `shadow-glow-ice`, `shadow-glow-sunset` | Selection glow, primary CTA glow |
| `ease-out-expo`, `ease-spring` | `cubic-bezier(.22,1,.36,1)` (website), overshoot spring |
| `--ias-dur-fast/base/slow` | 120 / 200 / 360 ms |
| `--ias-sidebar-w`, `--ias-topbar-h`, `--ias-tabbar-h`, `--ias-content-max` | 272 px, 60 px, 64 px, 1360 px |
| `--ias-safe-top/bottom/left/right` | `env(safe-area-inset-*)` |
| `--ias-bottom-offset` | Height of the phone tab bar while AppShell shows it (toasts sit above it) |

### Utilities

`aurora` (website glow), `grid-pattern`, `glass`, `glass-strong`, `gradient-border` (ice→sunset
hairline), `bg-sunset`, `bg-ice`, `bg-gold`, `text-gradient-ice/sunset/gold`, `eyebrow`, `pt-safe`,
`pb-safe`, `px-safe`, `scrollbar-none`, `skeleton`, `visually-hidden`. `<AuroraBackground />` renders
the fixed glow layer.

## 4. Components

All components are typed, keyboard and screen-reader accessible, work at 360 px and in both
themes. Props below are the main ones; see the TypeScript types for the rest.

### Layout & brand

| Component | Main props | Notes |
| --- | --- | --- |
| `AppShell` | `nav: NavSection[]`, `activeId`, `renderLink`, `actions`, `desktopTopBar`, `sidebarFooter(collapsed)`, `tabs`, `title`, `topBarLeading`, `aurora`, `width` | Desktop: collapsible sidebar (state persisted, tooltips when collapsed, sliding active pill). Phones: glass top bar + bottom tab bar (items with `tab: true`, max 5), notch-safe. Skip link. Use `renderLink={({ item, ...p }) => <NavLink to={item.href!} {...p} />}` with React Router. |
| `PageHeader` | `title`, `subtitle`, `eyebrow`, `meta`, `actions`, `back {href \| onClick, label}`, `children` | Fraunces title; actions wrap under the title on phones. |
| `Logo`, `LogoMark` | `variant: full \| mark \| wordmark`, `size`, `product`, `tagline`, `mode`, `color`, `src` | The official logo (see § Logo), colors from the theme; `mode="mono"` for one-color print. `IasLogo`, `IasMark`, `IasWordmark` take an explicit mode. |
| `ThemeToggle` | `variant: icon \| segmented` | Dark ↔ Sol. |
| `LanguageToggle` | `size` | EN / ES. |
| `AuroraBackground`, `Divider`, `Kbd`, `Portal`, `Spinner`, `VisuallyHidden` | | Primitives. |

### Actions

| Component | Main props | Notes |
| --- | --- | --- |
| `Button` | `variant: primary \| secondary \| outline \| ghost \| danger`, `size: sm \| md \| lg` (40/44/52 px), `loading`, `iconLeft`, `iconRight`, `fullWidth` | Primary = sunset gradient with dark ink (AA). Loading = spinner + `aria-busy` + disabled. |
| `ButtonLink`, `buttonClasses()` | same | Real links styled as buttons (`<Link className={buttonClasses({ variant: 'outline' })}>`). |
| `IconButton` | `label` (required), `icon`, `variant`, `size`, `tooltip`, `badge` | Square 44 px. |

### Forms

| Component | Main props | Notes |
| --- | --- | --- |
| `Input`, `Textarea` | `label`, `hint`, `error`, `optional`, `leading`, `trailing`, `autoGrow` | Label + hint + error wired with `aria-describedby`/`aria-invalid`. 48 px tall. |
| `Select` | `options` or children, `placeholder`, `label`, `error` | Native select (OS picker on phones). |
| `Combobox<T>` | `value`, `onChange`, `loadOptions(query, { signal })` or `options`, `getOptionLabel`, `getOptionKey`, `getOptionDescription`, `renderOption`, `minChars`, `debounceMs`, `onCreate` | WAI-ARIA combobox: ↓/↑/Home/End/Enter/Esc. Async with abort + debounce, accent-insensitive static filter, live result count. For customers and the price list. |
| `SearchInput` | `onSearch` (debounced), `onValueChange`, `loading`, `debounceMs` | Esc clears, Enter searches now. |
| `Checkbox` | `label`, `description`, `indeterminate`, `error` | Native input, 44 px row. |
| `Switch` | `checked`, `onCheckedChange`, `label`, `description` | `role="switch"`. For settings that apply immediately. |
| `RadioCards` | `legend`, `options [{ value, title, description, icon, aside, badge, featured, children }]`, `value`, `onChange`, `columns` | Native radios. Good / better / best estimate options (`featured` = sunset glow, `badge` = "Most popular"). |
| `SegmentedControl` | `options`, `value`, `onChange`, `aria-label`, `fullWidth`, `size` | Radio group with roving focus and a sliding pill. |
| `DateInput` | `value` (YYYY-MM-DD), `onChange`, `shortcuts` | Native date picker; Today/Tomorrow chips in Miami time. |
| `TimeWindowPicker` | `value { start, end }` ("HH:MM"), `onChange`, `windows`, `allowCustom`, `min`, `max`, `step` | Arrival window chips (8–10 AM …) + custom range with validation. |
| `SignaturePad` (ref: `SignaturePadHandle`) | `onChange(dataUrl \| null)`, `signerName`, `height`, `disabled`, `error`; ref: `clear()`, `undo()`, `isEmpty()`, `toDataURL()`, `toData()`, `fromData()` | Always a light paper with navy ink (also in dark mode). High-DPI, keeps and rescales strokes on resize/rotation. PNG with a white background. |
| `PhotoPicker` + `usePhotoItems()` | `photos`, `onAdd(files)`, `onRemove`, `onRetry`, `onOpen`, `max`, `adapter { takePhoto, pickFromLibrary }`, `renderOverlay` | Camera (`capture="environment"`) or library, multiple, drag & drop on desktop, previews, progress ring, error + retry. Pass a Capacitor Camera `adapter` in the native apps. `usePhotoItems` manages object URLs. |
| `Field`, `useFieldIds`, `controlClasses` | | Build custom fields with the same look. |

### Data display

| Component | Main props | Notes |
| --- | --- | --- |
| `Card` (+ `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`) | `variant: surface \| glass \| outline \| elevated \| featured`, `padding`, `interactive`, `as` | `glass` = frosted with ice→sunset hairline (website look). |
| `StatCard` | `label`, `value`, `icon`, `iconTone`, `delta { value, period, goodDirection }`, `sparkline`, `hint`, `href`/`onClick`, `loading` | KPI tile. Delta color = direction × good direction; sparkline hides when the card is narrow (container query). |
| `Badge` | `tone`, `variant: soft \| solid \| outline`, `size`, `dot` (`'pulse'`), `icon` | |
| `StatusPill` | `kind: job \| estimate \| invoice \| payment \| membership \| serviceRequest \| portalUser \| equipment \| finding`, `status`, `size`, `label` | Typed against `@ias/shared` enums; bilingual labels; live states pulse. Helpers: `getStatusTone`, `statusLabelKey`, `STATUS_STYLES`. |
| `Avatar`, `AvatarGroup` | `name`, `src`, `size`, `color`, `colorSeed`, `status` | Initials on a brand gradient, stable color per person. |
| `MoneyText` | `cents`, `tone: auto \| default \| muted \| success \| danger \| accent`, `size` (… `display`), `originalCents`, `showPlus`, `strong` | Negative = discount (`−$51.00`, green). |
| `PhoneLink` | `phone` (E.164), `variant: link \| button` | `tel:` link, "(305) 555-0142". |
| `AddressLink` | `address` (string or `{ line1, city, state, zip }`), `directions`, `multiline`, `provider`, `variant` | Apple Maps on Apple devices, Google Maps elsewhere. `mapsUrl()` helper. |
| `DataTable<T>` | `columns [{ id, header, cell, sortValue, align, width, mobile, wrap }]`, `rows`, `getRowKey`, `onRowClick`, `caption`, `sort`/`defaultSort`/`onSortChange`, `clientSort`, `loading`, `empty`, `cardsBelow` | Sortable (`aria-sort`). Below `md` rows become tappable cards: `mobile: 'title' \| 'subtitle' \| 'meta' \| 'field' \| 'hidden'`. |
| `List`, `ListItem` | `title`, `subtitle`, `leading`, `meta`, `trailing`, `href`/`onClick`, `selected` | 64 px rows with chevron when they navigate. |
| `Timeline` | `items [{ id, type?: JobEventType, title, description, time, actor, icon, tone }]` | Job event history; `type` fills icon, color and bilingual title (`JOB_EVENT_META`). |
| `Stepper` | `steps`, `current`, `orientation`, `onStepClick` | Job progress, estimate builder. Phones show only the current label. |
| `ScheduleGrid` | `view: day \| week`, `date`, `technicians`, `jobs [{ id, number, title, customer, location, start, end, technicianIds, status, type }]`, `startHour` (7), `endHour` (22), `hourHeight`, `businessHours`, `now`, `onJobClick`, `onSlotClick({ technicianId, date, time })`, `onDayClick`, `maxHeight` | Day: technician columns × hours, overlapping jobs side by side (`layoutOverlaps`), live "now" line, off-hours hatching, unassigned column, sticky header and time gutter, auto-scroll to now. Week: day columns with compact chips (stacked days on phones). Emergency jobs get a ⚡. |
| `MembershipCard` | `plan: deep_freeze \| glacier`, `status`, `memberName`, `propertyName`, `memberSince`, `nextVisit`, `priceCents`, `interval`, `visits { used, total }`, `showPerks`, `footer` | Frosted ice card (Glacier: gold), subtle 3D tilt on desktop, same look in both themes. |
| `QrCode` | `value`, `label`, `size`, `ecc` (`M` screens, `H` stickers), `quietZone` | Crisp SVG, dark on white in both themes. Encoder: `encodeQr`, `qrPath` (no dependency). |
| `QrSticker`, `StickerSheet`, `StickerPrintView` | `url`, `title`, `detail`, `phone`; `layout: label \| sheet` | Equipment QR stickers: 2 × 2 in black-and-white label, one per page (label printers) or 12 per letter sheet; full-page print view with paper choice and print button (`@media print` prints only the labels). |
| `EquipmentCard` | `type: EquipmentType`, `name`, `brand`, `model`, `serial`, `tonnage`, `refrigerant`, `filterSize`, `installedOn`, `location`, `status`, `lastServiceOn`, `photoUrl`, `actions`, `onClick` | Type icon, specs grid with age; R-22 warning badge. |
| `InfiniteList<T>`, `LoadMore` | `items`, `renderItem`, `getKey`, `hasMore`, `onLoadMore`, `loading`, `error`, `onRetry`, `empty`, `skeleton`, `total` | For `{ items, nextCursor }` pages: loads on scroll (IntersectionObserver) with an accessible "Load more" button fallback. |

### Navigation, feedback & overlays

| Component | Main props | Notes |
| --- | --- | --- |
| `Tabs`, `TabList`, `Tab`, `TabPanel` | `value`/`defaultValue`, `onValueChange`, `variant: underline \| pill`; `Tab count icon` | ←/→/Home/End, sliding indicator, scrolls on phones. |
| `Dialog` | `open`, `onClose`, `title`, `description`, `footer`, `size`, `icon`, `initialFocusRef`, `role` | Focus trap, Esc, scroll lock, focus restore, nested-safe. Bottom-anchored on phones. |
| `ConfirmDialog` | `onConfirm` (async ok), `danger`, `confirmLabel`, `cancelLabel` | Danger focuses Cancel first. |
| `Sheet` | `side: auto \| bottom \| right \| left`, `width`, `footer` | Phones: bottom sheet, drag the handle down to close. Desktop: side drawer. |
| `ToastProvider`, `useToast()` | `toast({ title, description, tone, action, duration, id })`, `.success()`, `.error()`, `.info()`, `.warning()`, `.dismiss()` | Polite / assertive live region, pauses on hover/focus, sits above the tab bar. |
| `Tooltip` | `content`, `side`, `delay` | Hover (mouse) and keyboard focus only: never put essential info in it. |
| `Skeleton`, `SkeletonText`, `SkeletonRow` | `variant`, `lines` | Shimmer respects reduced motion. |
| `EmptyState` | `icon`, `title`, `description`, `action`, `secondaryAction`, `size` | |
| `ErrorState` | `title`, `description`, `onRetry`, `retrying`, `detail` | `role="alert"`. |

### Status colors

| Meaning | Tone | Examples |
| --- | --- | --- |
| Done, paid, approved, active | `success` | job completed, invoice paid, payment succeeded, membership active |
| Work happening now | `accent` (pulsing) | job in progress, new customer request |
| Booked / sent | `primary` | job scheduled, estimate sent, invoice open, payment processing (pulsing) |
| In transit / seen | `violet` | job en route (pulsing), estimate viewed, payment refunded |
| Needs attention | `warning` | job unscheduled, estimate expired, invoice partially paid, membership paused |
| Failed / refused / overdue | `danger` | payment failed, estimate declined, membership past due |
| Draft / closed | `neutral` | drafts, void, canceled |

## 5. Do / Don't

**Do**
- Use semantic classes (`bg-surface`, `text-muted`, `border-border`, `text-primary`, `bg-success/12`).
- Keep one primary (sunset) button per view; use `secondary`/`outline` for the rest.
- Put page titles in `PageHeader`; keep section titles in `font-display text-heading`.
- Show loading (`Skeleton`, `loading` props), empty (`EmptyState`) and error (`ErrorState`) for every list.
- Format with `MoneyText` / `useFormatters`; pass cents and ISO dates, never pre-formatted strings.
- Translate every string (`useT`), including `aria-label`s.
- Use `StatusPill` for statuses so colors stay consistent.
- Check new screens in **sol** and at **360 px**.

**Don't**
- Don't hard-code hex colors or use `dark:` variants: tokens already switch.
- Don't put white text on the sunset gradient (fails contrast): it uses `text-on-sunset`.
- Don't override a component's `display` with `className` (`hidden` vs its own `inline-flex`): there is
  no class merging. Wrap it instead (`<span className="hidden lg:contents">…</span>`).
- Don't build class names dynamically (`` `text-${tone}` ``): Tailwind can't see them. Use the maps in
  `lib/tones.ts` (`toneText`, `toneSoft`…).
- Don't show costs or margins in anything rendered for customers.
- Don't rely on tooltips or color alone to convey meaning.
- Don't animate loops other than live indicators; keep transitions ≤ 360 ms.

## 6. Working on the package

```bash
cd ias-app
npx vite packages/ui/playground --port 5199        # playground: ?theme=sol&lang=es#schedule
npx tsc -p packages/ui/tsconfig.json               # types (src + playground)
npx vitest run --root packages/ui                  # tests (jsdom)
npx eslint packages/ui
```

Playground pages: `#today` (dispatcher dashboard), `#schedule` (`?view=week`), `#job` (technician
screen), `#estimate` (options, invoice totals, signature), `#customer` (memberships, equipment,
invoices), `#components` (catalog). Query params: `theme=dark|sol`, `lang=en|es`,
`sidebar=collapsed`.

Tests cover Button, Dialog (focus trap, Esc, focus restore, scroll lock), Combobox keyboard and async
search, i18n interpolation and fallback, StatusPill mapping against every shared enum, MoneyText,
business-time formatting and the schedule overlap layout.
