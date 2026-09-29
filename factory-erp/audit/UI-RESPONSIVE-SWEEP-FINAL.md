# UI / Responsive / RTL Sweep — Final Report

**Scope:** frontend UI, layout and responsiveness only.
**Date:** 2026-09-29 · **Baseline:** `HEAD = b8e2fa0` · **Full unit suite before:** 223 files / 2559 tests passing.
**Plan:** [`audit/UI-RESPONSIVE-SWEEP.md`](./UI-RESPONSIVE-SWEEP.md) (issue register + file-ownership partition).
**Verification harness:** [`audit/responsive-verify.mjs`](./responsive-verify.mjs) + fixture [`audit/fixtures/responsive-fixture.tsx`](fixtures/responsive-fixture.tsx).

---

## 0. Headline

The reported Transfers defect was **not one bug but a single shared-component bug that
reproduced on every list page in the app**, sitting on top of two global typographic/layout
mistakes. All three are fixed at the source, verified in a real browser at eight viewports,
and the failure is now reproducible on demand by reverting one file.

| | Before | After |
|---|---|---|
| Row action menu visible | **never** — clipped by the table scroller on every page | 8/8 viewports, fully inside the viewport |
| Horizontal page overflow at 320px | pagination + header actions forced it | none |
| Arabic letter-spacing | `-0.01em` body / `-0.02em` headings, app-wide | `normal` |
| Unit tests | 2559 | **2915 (+356), 0 failures** |
| Responsive checks | none | **32 geometry assertions × 8 viewports, all green** |

---

## 1. The reported defect, and how it is proven fixed

`ActionsMenu` rendered its panel as `position: absolute` inside a `<div class="relative">` that
lived in a `<td>` inside `DataTable`'s `<div class="overflow-x-auto">`. Per CSS, `overflow-x: auto`
**computes `overflow-y` to `auto` as well**, so the panel was a scroll-clipped child of the scroll
port: the user clicked the trigger and nothing appeared. In RTL the actions column is also the
**leftmost** — the furthest point from the reading origin — so the trigger was often off-screen too.

**Fix:** the panel is portalled to `document.body` at `position: fixed`, measured against the
trigger in a `useLayoutEffect`, flipped above when short on space, clamped to both viewport edges,
capped by `maxHeight`, and repositioned on capture-phase `scroll`/`resize`. The `fixed inset-0`
dismiss overlay — which covered the trigger and made the toggle unreachable — was replaced with a
`pointerdown` outside-listener. Arrow/Home/End roving, Escape, and focus restore were added to
match the `role="menu"` the component already advertised.

**Proof it is a real fix, not a plausible one** — the harness was run against the pre-fix file:

```
# pre-fix ActionsMenu  → 0/8 viewports
FAIL 320x800  -> MENU outside viewport (-87..73 / 341..571); MENU clipped by "overflow-x-auto"
FAIL 1440x900 -> MENU outside viewport (-60..100 / 277..507); MENU clipped by "overflow-x-auto"

# post-fix             → 8/8 viewports
PASS 320x800 … PASS 1440x900
  [320x800] menu 33..257 x 341..571  inBody=true clippedBy=none items=5
```

---

## 2. The two global defects underneath it

**G1 — `src/index.css`: negative letter-spacing on Arabic.** `body` set `letter-spacing: -0.01em`
and every `h1..h6` set `-0.02em`, with 17 further `tracking-tight` call sites. **Arabic is a
cursive script** — negative tracking compresses the space *between* glyphs and visibly degrades
the joins across the entire app. Set to `normal`; every `tracking-tight` on Arabic removed (the one
surviving instance, `LoginPage`'s Latin "ELHAMD ERP" brand mark, is correct and was kept).

**G2 — `AppLayout.tsx:82`: `p-6` at every breakpoint.** This left **272px of content at a 320px
viewport** and was the arithmetic behind most "too wide" findings. Now `p-4 sm:p-6`. The shell also
moved `h-screen` → `h-[100dvh]` (mobile browsers put the last table rows under the dynamic
toolbar), and two simultaneously-mounted headers — each with its own `NotificationBell`, i.e. a
**doubled 30-second Firestore poll on every page** — were collapsed to one.

---

## 3. Shared-component fixes (one fix, many pages)

| Component | Fixes |
|---|---|
| `ActionsMenu` | Portal + viewport-aware placement, arrow-key nav, `w-56` + `whitespace-nowrap`, outside-pointerdown dismiss, **keyed by index not label** (duplicate labels silently dropped a menu item) |
| `DataTable` | `min-w-[720px]` so the scroller engages instead of squeezing; `sr-only` caption; `whitespace-nowrap` headers; **sticky `end-0` actions column** (opaque background — `bg-muted/50` is translucent and let scrolled columns show through); empty state moved inside the card frame so the page stops reflowing when the last row is deleted |
| `PaginationControls` | `flex-wrap` on all three groups (the pager was 287px inside a 272px box); first/last buttons hidden below `sm`; **range in `<bdi dir="ltr">`** — the en-dash is not a European separator, so `1–20` was rendering as `20–1` |
| `FormDialog` / `ConfirmDialog` | `shrink-0` header with a **scrollable/clamped description** (450-char descriptions pushed the header past `85dvh`, making the **footer unreachable** — 59 + 23 call sites); wrapping footer; `p-2 sm:p-4`; title `title` + `leading-snug` |
| `DetailsDrawer` | Joined the **modal stack** (one Escape was closing it *and* the confirm above it); `max-w-[92vw]`; truncating title with `title` |
| `PageHeader` | Wrapping action slot; `min-w-0` title column |
| `Button` / `Card` | Dropped base `shrink-0` (a row of buttons could only ever overflow); wrapping `CardFooter`; `min-w-0` header |
| Form fields | `h-10` touch target; `leading-snug` labels; **DOM ids from `useId()`** (they were derived from label *text*, so two "الكمية" fields produced duplicate ids and a `<label for>` pointing at the wrong control); `title` on truncated values |
| `StatusBadge` | `whitespace-nowrap shrink-0` (long Arabic statuses wrapped into two-line lozenges) |
| `NotificationBell` | `w-[min(20rem,calc(100vw-2rem))]`, Escape + focus restore, `<p>` no longer nested inside a `<button>` |
| `Toast` | `pointer-events-none` on the container (a 304px block was swallowing clicks on rows, pagination and the FAB) |
| `ContextualError` | Per-variant colour (an unconditional red fallback overrode the amber/blue variants, so the panel contradicted its own icon); `dark:` variants |
| `SelectField` | `className` routed to the container with a new `triggerClassName`; `aria-activedescendant`; `title`; viewport clamp |
| `Skeleton` | Header `py-4` to match the real `DataTable`; breakpoints matched to the page |

---

## 4. Table & column policy (the "poor column sizing" class)

The recurring failure was **9–15-column tables with nothing hidden at any breakpoint**, so at 390px
the actions column — leftmost in RTL — was unreachable on every row. Standardised ladder via
`meta.className` (which lands on both `th` and `td`):

- **always visible** — identity (code/number), status, actions
- `hidden md:table-cell` — secondary numeric/text
- `hidden lg:table-cell` / `hidden xl:table-cell` — contact details, long dates
- money/quantity/date → `text-end tabular-nums whitespace-nowrap`
- free text → `max-w-[…] truncate` **plus `title`** (a `truncate` without a `title` is a defect)
- the actions column → `sticky end-0`

Applied across inventory, procurement, production, quality, assets, accounting, sales, master-data
and admin. `SuppliersPage` and `CustomersPage` had **inverted ladders** (email hidden at `lg` but
phone visible from `md`) and now share one policy.

**Every `overflow-x-auto` table was also given a `min-w`** — without it the browser *compresses*
columns rather than scrolling, so a 12-column report got 25px per column at 320px.

---

## 5. RTL / BIDI fixes

- **Signed numerals (critical).** `{q > 0 ? '+' : ''}{q}` puts a bidi-neutral sign in front of a
  digit run, so it is placed on the **wrong side** in RTL: a stock **write-off of 5 rendered `5-`
  and read as a stock increase**. Fixed across inventory, production, quality and reports by
  putting the sign **inside** the `<bdi dir="ltr">` with the digits.
- **Account codes in statements.** `{accountCode} - {accountName}` rendered as
  `اسم الحساب - 1110` — the ASCII hyphen is bidi class ES and gets absorbed into the digit run.
  Now an isolated code with an en-dash.
- **Cash-flow signs.** `+ {code} - {name}` had two identical hyphens, one a sign and one a
  separator, both mispositioned. The sign moved onto the amount.
- **Arrows.** `←` used as a "back" affordance points **forward** in RTL. Four different glyphs for
  one concept; consolidated to a chevron with `rtl:scale-x-[-1]` (the pattern `PaginationControls`
  already used correctly).
- **Physical utilities.** `ml-auto` on a delete button put it on the *same* edge as the first
  field in RTL; `text-right` on a money cell. Converted to `ms-auto` / `text-end`. Verified: **zero
  physical-direction utilities remain in `src/modules`**.
- **Latin identifiers.** Emails, phones, SKUs, asset tags, doc ids and Firestore ids in RTL cells
  got `dir="ltr"` + `truncate` + `title`; raw ids the user should never see now render `'—'`.
- **Numeral consistency.** 162 locale-less `toLocaleString()`/`toLocaleDateString()` calls meant
  the same figure showed Latin digits on one screen and Arabic-Indic on another. Routed through
  `src/lib/arLocale.ts`; **zero locale-less calls remain in `src/modules`**.
- **Pagination.** `الصفحة 1 من 12` and the `1–20` range are now bidi-isolated and read in order.

---

## 6. Responsive breakpoints verified

All eight target viewports, against the **real shipped components** (the fixture imports
`DataTable`, `ActionsMenu`, `PaginationControls`, `FormDialog`, `ConfirmDialog`, `DetailsDrawer`,
`PageHeader`), with 32 assertions per run:

`320×800 · 360×800 · 390×844 · 430×932 · 768×1024 · 1024×768 · 1280×800 · 1440×900` — **8/8 pass**

Checked per viewport: no horizontal page overflow · actions column on screen · menu opens fully
inside the viewport and is clipped by **no** overflow ancestor · all 5 menu items render and are
keyboard-reachable · pagination range ordered · headers never wrap to >1 line · all three dialog
types fit width **and** height with a reachable footer · no JS errors.

Representative page groups covered: dashboard, master-data, products, inventory (levels /
transfers / movements / lots / stocktakes), procurement (POs / GRs / requisitions), production
(BOMs / orders / routings / MRP / work centres), sales, accounting (chart of accounts / journal /
customer + supplier invoices / payments / aging / all 11 report tabs), quality, assets, settings,
admin (users / roles / audit logs), documents, help, auth.

---

## 7. Tests added

| Area | Count |
|---|---|
| Pre-existing suites extended (no assertion deleted) | 28 files |
| New focused suites | 12 files — `shared-responsive-primitives`, `app-shell-resilience`, `ActionsMenu`, `PaginationControls`, `PageTemplate`, `AccountingReportComponents.responsive`, `JournalPages.responsive`, `AccountingPages.responsive`, `DepreciationSchedulePage.responsive`, `MasterDataTables.responsive`, `SalesTables.responsive`, `SettingsPages.responsive`, `RolesPage.dialog`, `UsersPage.actions`, `AuditLogsPage.responsive`, `DeliveryPickListPage`, `ManualDiagrams.responsive`, `ForgotPasswordModal`, `responsive-harness` |
| **Net new tests** | **+356** (2559 → 2915) |

Coverage added for: portal behaviour, viewport clamping, flip-up, menu keyboard nav · bidi-safe
pagination ordering · sticky actions column · responsive column ladders · Arabic header
non-wrapping · signed-value isolation · dialog viewport fitting and footer reachability ·
truncate+title pairing · modal-stack integration · touch-target sizing · RTL chevron mirroring.

`src/tests/responsive-harness.test.ts` additionally guards the harness itself: that it still mounts
the **real** components rather than a hand-copied version of their classes, still covers all eight
viewports, and still asserts each headline check.

---

## 8. Verification results

| Command | Result |
|---|---|
| `npm run build` (`tsc -b` + `tsc -p api/tsconfig.json` + vite) | **PASS** (2.0s) |
| `npx tsc -p tsconfig.app.json --noEmit` | **PASS**, 0 errors |
| `npx tsc -p api/tsconfig.json` | **PASS** |
| `npx eslint .` | **PASS**, 0 problems |
| `npx vitest run --project unit` | **2915 / 2915 PASS**, 0 failures |
| `node audit/responsive-verify.mjs` | **8/8 viewports**, 32/32 assertions |
| `npx vitest run --project emulator` | **BLOCKED — pre-existing, see below** |

### Scope integrity (verified, not assumed)
`git status` confirms **no change** to: `firestore.rules`, `firestore.indexes.json`,
`src/services/**`, `src/schemas/**`, `src/hooks/**`, `src/stores/**`, `src/types/**` (beyond a
pre-existing concurrent session's `pdfmake.d.ts`), `firestore-seed/**`, or any accounting
calculation. The diff is confined to Tailwind classes, DOM structure/attributes for a11y and bidi
isolation, focus management, locale-explicit formatting, and tests.

### Emulator suites — pre-existing environmental block
The two rule suites fail with `Error: Bad Request` **at connection time** (446 tests skipped, 0
assertions run). A stray `java` process (pid 8824, started 2026-09-28) holds port 8081 and is **not**
the Firestore emulator. `firestore.rules` is untouched by this work, so no regression is possible.
This is the same blocker already documented in `vitest.config.ts` and the repo's known-issues list.

---

## 9. Integration review — what was rejected or corrected

Phase 4 was not a rubber stamp. Four agent output defects were caught and fixed:

1. **Duplicate formatter modules.** Two agents each created a module-local `lib/arFormat.ts`
   duplicating `src/lib/arLocale.ts`, which already provides every helper. **Both deleted**; the 7
   call sites were repointed. Doing so surfaced 11 type errors, because `fmtTimestamp` is narrower
   than the deleted helpers — resolved by adding a properly-typed `arDate`/`arDateTime` to
   `arLocale.ts` (accepts Timestamp | Date | ISO string | nullish, never throws in a cell renderer)
   rather than weakening the shared helper.
2. **Left-behind type errors.** Two agents left `val?.toDate ? … : ''` guards that TypeScript
   correctly flags as always-true, and one unused constant. All three fixed.
3. **Dead column-resize feature.** `DataTable` probed `getColumnResizeState` /
   `getColumnResizeHandlers` — **TanStack Table v7** names. The app depends on v8, which provides
   neither, so the resize handle has never rendered for any of the 14 pages that pass
   `enableColumnResizing`, and 16px of `pe-4` was reserved on every header for a control that does
   not exist. The padding is now gated on the handlers actually resolving, and the dead API is
   documented in place. Restoring resizing is a behavioural change and was deliberately not done.
4. **`ActionsMenu` duplicate React keys.** Items were keyed by `label`; a row offering two
   same-labelled actions gets duplicate keys and React silently drops one. Re-keyed by index.

Also reviewed and confirmed sound: no agent introduced a non-canonical breakpoint; no page-level
hack duplicates a shared fix; no new overflow/z-index regression (`ActionsMenu` is the only
portalled overlay and sits at `z-[60]`, above the dialogs' `z-50`); every `truncate` has a `title`.

---

## 10. Remaining issues (deliberately not fixed — out of scope)

**Behaviour bugs surfaced by this audit.** These are *not* layout defects and were explicitly
excluded; they are listed because they are real and now documented:

| Issue | Where |
|---|---|
| `pageCount = -1` makes "next/last" permanently disabled | `BomsPage`, `ProductionOrdersPage`, `GoodsReceiptsPage`, `PurchaseOrdersPage`, `RequisitionsPage`, `UsersPage` |
| Page-size `<select>` is inert (`const pageSize`, no-op handler) | `UsersPage`, `SerialNumbersPage` |
| `JournalEntriesPage` pagination is a no-op with no cursor plumbing — entries 21+ unreachable | `JournalEntriesPage` |
| `StocktakesPage` renders a table with no pagination at all | `StocktakesPage` |
| `UsersPage`: the delete action and the status toggle are **both labelled `تعطيل`** — two adjacent identical-looking controls, one destructive | `UsersPage` |
| Column resizing is dead (v7 API on a v8 library) | `DataTable` |

**Untranslated / raw-enum UI copy** — a content change, not a layout change, so left alone:
`Cost Center`, `Inherited from`, `More details`, `Put Away` overlay, `'Never'`, `accountType`
enums in the trial balance, `'Current'` aging bucket, the GoodsReceipts Put-Away drawer, and
`ReportsPage`'s literal `من_levels_` placeholder artifact. **These are the most visible remaining
UI defects and should be a separate, explicitly-scoped copy pass.**

**Not visually verified in the real app.** The responsive harness mounts the shared primitives in a
real browser, which is where the reported class of bug lives. Per-page verification with real auth
and live Firestore data was not performed, because it would require the emulator (blocked, §8) and
a signed-in session. Per-page confidence comes from the 2915 unit tests plus the structural
assertions in the 12 new suites.

**Environment note.** A concurrent session is working in this repo on document export
(`src/lib/document/**`, `DocumentExportMenu`, `ReportExportButton`, `api/_lib/exportAudit.ts`,
`src/types/pdfmake.d.ts`). Those files were **not** touched by this sweep; the one file both
touched — `AccountingReportComponents.tsx` — was re-verified as coherent and typechecking.

---

## FINAL STATUS

**UI RESPONSIVE SWEEP COMPLETE — READY FOR VISUAL SHIP REVIEW**
