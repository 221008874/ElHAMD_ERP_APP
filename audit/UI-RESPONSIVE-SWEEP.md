# UI / Responsive / RTL Sweep — Audit & Fix Plan

**Scope:** frontend UI, layout and responsiveness only.
**Date:** 2026-09-29
**Baseline:** `HEAD = b9da870`, `npx vitest run --project unit` → **223 files / 2559 tests passing** (pre-existing, before any change).

**Explicitly OUT OF SCOPE (must not change):** business logic, Firestore schema, Firestore rules,
permissions/authorization, API contracts, workflows/state machines, accounting logic, data, feature
scope, untranslated copy, `pageCount = -1` pagination-behaviour bugs (report-only).

---

## 0. Why everything below is broken: two global facts

| # | Fact | Consequence |
|---|---|---|
| G1 | `src/app/layouts/AppLayout.tsx:82` renders page content in `#main-content` with **fixed `p-6` at every breakpoint** | usable content width is **272px @320**, 312px @360, 342px @390, 382px @430. Every "too wide" defect in the audit is measured against these numbers. |
| G2 | `src/index.css:116` sets `letter-spacing: -0.01em` on `body` and `:127` sets `-0.02em` on every heading; 17 call sites add `tracking-tight` | **Arabic is a cursive script.** Negative tracking compresses the space *between* glyphs and visibly degrades the joins. This is a whole-app typographic defect, not a per-page one. |

Also global: `flex` rows of buttons with no `flex-wrap`, `Button` base `shrink-0` + `whitespace-nowrap`
(`src/components/ui/button.tsx:8`), and a `h-screen` (not `dvh`) shell on mobile browsers.

---

## PHASE 1 — FINDINGS

Severity: **C** critical (broken/unreachable), **H** high, **M** medium, **L** low.
"shared" = one fix resolves it on many pages.

### A. OVERFLOW / CLIPPING

| ID | File:line | Sev | Scope | Problem | Fix |
|---|---|---|---|---|---|
| A1 | `src/components/data-table/ActionsMenu.tsx:56` | **C** | shared | Menu is `absolute start-0 top-full z-20` inside a `<td>` inside `DataTable`'s `overflow-x-auto` (`:154`). `overflow-x:auto` computes `overflow-y` to `auto`, so the panel is **scroll-clipped and can never be seen** — this is the reported Transfers screenshot bug. | Portal to `document.body` at `position: fixed`, measured against the trigger (pattern already proven in `SelectField.reposition`, `SelectField.tsx:197`). |
| A2 | `ActionsMenu.tsx:56` | H | shared | No viewport awareness: no flip-up, no horizontal clamp, no `max-h`. Last-row menu is pushed off-screen. | Measure on open; flip above when space is short; clamp x; cap `maxHeight`. |
| A3 | `ActionsMenu.tsx:55` | M | shared | `fixed inset-0 z-10` dismiss overlay covers the trigger, so the toggle button itself is dead while open. | Outside-`pointerdown` listener (as `SelectField.tsx:238`). |
| A4 | `ActionsMenu.tsx:29` | M | shared | Escape-only keyboard support; `role="menu"` promises arrow navigation it does not deliver; focus never enters the menu. | Move focus to first item, arrow-key roving, restore on close. |
| A5 | `src/components/feedback/ConfirmDialog.tsx:118-125` | **C** | shared (59 call sites) | `description` lives in the **non-scrolling, non-shrinking** header; only `children` scroll. Call sites pass 250–500-char strings (`ProductionOrdersPage:470`, `BomsPage:254,264`, `PurchaseOrdersPage:534`, `StockLevelsPage:251`, `BomRevisionsDialog:212`…). At 320×568 the header alone exceeds `85dvh` and **the footer becomes unreachable**. | `shrink-0` header + `max-h-[28dvh] overflow-y-auto` on the description; keep footer `shrink-0`. |
| A6 | `src/components/feedback/FormDialog.tsx:130-139` | H | shared (23 pages) | Same non-`shrink-0` header; `description` unclamped. | Same treatment. |
| A7 | `src/components/master-data/DetailsDrawer.tsx:20` | H | shared (10 pages) | Drawer is **not in `modalStack`**, so a `ConfirmDialog` opened over it is closed by the *same* Escape press. No body scroll lock. | `pushModal`/`popModal`/`isTopModal` like `ConfirmDialog.tsx:58`. |
| A8 | `src/modules/reports/components/AccountingReportComponents.tsx:960-992`, `:1094-1121` | H | shared | Hand-rolled overlays with **no `max-h` and no `overflow-y-auto`** (unlike every other dialog) → clipped at 320×568. | Add `max-h-[85dvh] overflow-y-auto` to the panel. |
| A9 | `src/components/master-data/DetailsDrawer.tsx:47` | L | shared | `w-full max-w-md` — at 320px the drawer covers 100% of the width leaving no tappable backdrop. | `max-w-[92vw] md:max-w-md`. |
| A10 | `src/app/components/NotificationBell.tsx:126` | H | shared | `w-80` (320px) anchored `end-0`; at a 320px viewport the panel overflows the edge by ~24px. | `w-[min(20rem,calc(100vw-2rem))]` + clamp on open. |
| A11 | `src/components/feedback/toast/Toast.tsx:121` | M | shared | Container has no `pointer-events-none` although items set `pointer-events-auto` → a 304×N block of the screen swallows clicks on the FAB, pagination and last rows. | `pointer-events-none` on the container. |
| A12 | `Toast.tsx:121` vs `QuickCreateFab.tsx:64` | M | shared | Both anchored `bottom-4/6 end-4/6` → the FAB is covered while any toast is visible. | Offset the FAB or dock toasts to the opposite inline edge below `sm`. |
| A13 | `src/modules/accounting/pages/ChartOfAccountsPage.tsx:451,485` | **C** | page | Row list sits in `overflow-hidden` + `max-h-[70vh] overflow-y-auto` with ~348px of fixed chrome (code + badge + status + 3 action buttons) inside a 272px box → **the three action buttons are clipped with no way to reach them.** | Drop `overflow-hidden`; collapse the 3 text buttons into one `ActionsMenu` (after A1). |

### B. RESPONSIVENESS

| ID | File:line | Sev | Scope | Problem | Fix |
|---|---|---|---|---|---|
| B1 | `src/components/data-table/PaginationControls.tsx:39,59` | **C** | shared | Button group = 4×`h-10 w-10` (160) + gaps (16) + status span (~95) ≈ **287px inside 272px**, no `flex-wrap` → horizontal page scroll. | `flex-wrap` + `justify-center sm:justify-start`; `hidden sm:inline-flex` on first/last. |
| B2 | `PaginationControls.tsx:40` | H | shared | Page-size group (label + select + range ≈ 241px) has no `flex-wrap`; select has no `min-w`. | `flex-wrap`, `min-w-[4.5rem]`, `text-xs sm:text-sm`. |
| B3 | `PaginationControls.tsx:39` | M | shared | `nav` has no `flex-wrap`/`min-w-0`; 640–767px still cannot wrap. | Add both. |
| B4 | `src/components/layout/PageHeader.tsx:22` | H | shared (every page) | `actions` slot `flex items-center gap-2`, no `flex-wrap`; `Button` is `shrink-0`. 2–4 header actions overflow 640–1000px. | `flex flex-wrap items-center gap-2 justify-start sm:justify-end`. |
| B5 | `PageHeader.tsx:14-15` | M | shared | Title column has no `min-w-0`; `tracking-tight` on a 24px Arabic `h1`. | `min-w-0` + remove `tracking-tight`. |
| B6 | `src/components/feedback/FormDialog.tsx:174` | H | shared (23 pages) | Footer `flex shrink-0 justify-end gap-3` **no `flex-wrap`** — long `saveLabel` + 48px padding overflows the 288px panel. | `flex-wrap`, `flex-1 sm:flex-none` on save. |
| B7 | `src/components/feedback/ConfirmDialog.tsx:146` | H | shared (59 sites) | Same non-wrapping footer. | Same. |
| B8 | `src/components/feedback/FormDialog.tsx:112`, `ConfirmDialog.tsx:103` | L | shared | Overlay inset `p-4` at all widths; at 320 the panel is 288px. | `p-2 sm:p-4`. |
| B9 | `src/app/layouts/AppLayout.tsx:82` | **C** | shared | `p-6` fixed at every breakpoint → 272px content @320. (See G1.) | `p-4 sm:p-6`. |
| B10 | `AppLayout.tsx:29` | M | shared | `h-screen` (100vh) — on mobile the last table rows/pagination fall under the dynamic toolbar. | `h-[100dvh]`. |
| B11 | `AppLayout.tsx:50,72` | M | shared | Two headers both mount `<NotificationBell/>` → **double 30s Firestore poll on every page**, and a hidden bell raises toasts. | Single header instance, layout switched by CSS. |
| B12 | `AppLayout.tsx:44,45,49` | H | shared | `inert={… '' as unknown as boolean}` — React 19 only applies `inert` for `true`, so the off-canvas sidebar and the page behind it are **never inert** and stay tabbable. | Pass real booleans. |
| B13 | `src/components/ui/button.tsx:8` | H | shared | `shrink-0` base means a row of Buttons can only overflow, never reflow — root cause of B4/B6/B7. | Remove `shrink-0` from base (keep `[&_svg]:shrink-0`). |
| B14 | `src/components/ui/card.tsx:23,65` | M | shared | `CardHeader` title has no `min-w-0` → action slot pushed off; `CardFooter` has no `flex-wrap` → 3-button footer overflows <380px. | `min-w-0`+truncate; `flex-wrap`. |
| B15 | `src/components/forms/TextField.tsx:23`, `TextAreaField.tsx:23`, `SelectField.tsx:340` | M | shared (all forms) | Controls are `h-9` (36px) — below the 44px touch target used elsewhere (`ActionsMenu.tsx:66`). | `h-10` (40px). |
| B16 | `src/components/feedback/Skeleton.tsx:21` | M | shared | Skeleton header `h-12` (48px) vs `DataTable.tsx:204` `py-4` (~52px) — the grid visibly jumps when data lands. | `px-4 py-4`. |
| B17 | `Skeleton.tsx:60,65` vs `DashboardPage.tsx:180` | M | shared | Skeleton keys off `md:`/`lg:` while the dashboard keys off `sm:` — KPI grid reflows at a different moment during load. | Match the page breakpoints. |
| B18 | `src/components/data-table/TableToolbar.tsx:30` | L | shared | `w-full sm:w-72` never shrinks on small landscape phones. | `sm:w-64 md:w-72`. |
| B19 | `src/components/feedback/EmptyState.tsx:24,35,40` | L | shared | `py-16 my-4`; action row no `flex-wrap`; button no `whitespace-nowrap`. | `py-10 sm:py-12 my-2`; `flex-wrap`; `whitespace-nowrap`. |
| B20 | `src/components/master-data/DetailsDrawer.tsx:49-53` | M | shared | Title `h2` has no `min-w-0`/`truncate` and the close button has no `shrink-0` → long title (e.g. `DocumentsPage.tsx:586` passes a 40-char filename) pushes close off the panel. | `min-w-0 truncate` + `title` + `shrink-0` (mirrors the fix already in `FormDialog:134`). |
| B21 | `src/components/feedback/DocPrintDialog.tsx:265,303` | H | shared | A 6-column `<table className="w-full">` with no `overflow-x-auto` and no `min-w` inside a 304px sheet → clipped at 320. | Wrap in `overflow-x-auto`, `min-w-[…]`. |
| B22 | `DocPrintDialog.tsx:266,174` | M | shared | Preview toolbar and verification footer have no `flex-wrap`/`min-w-0` → title pushes close off; text column collapses next to a 128px QR. | `flex-wrap`, `min-w-0 truncate`, `min-w-[180px]`. |
| B23 | `src/modules/procurement/components/GoodsReceiptForm.tsx:189,254`, `PurchaseOrderForm.tsx:199`, `RequisitionForm.tsx:109` | **C** | page | `grid-cols-[1fr_80px_80px_100px_100px_auto]` with **no responsive variant** — 468px of fixed tracks inside a 240px dialog body at 320px; the `1fr` product picker collapses to 0 and the date inputs (large intrinsic min-width) are clipped. | `grid-cols-1 sm:grid-cols-2 lg:grid-cols-[…]`. |
| B24 | 36 × `className="grid grid-cols-2 gap-4"` across `master-data`, `admin`, `assets`, `quality`, `production`, `settings` | H | page | Two-column form rows with no responsive variant → 112px columns at 320px, labels wrap to 2 lines and paired inputs sit at different vertical offsets. | `grid-cols-1 gap-4 sm:grid-cols-2`. |
| B25 | `src/modules/accounting/pages/CustomerInvoicesPage.tsx:518`, `SupplierInvoicesPage.tsx:108`, `PaymentsPage.tsx:597` | **C** | page | Line-item editor is one non-wrapping `flex gap-2` with a `flex-1` `SelectField` (whose container has no `min-w-0`) plus 4–5 `w-20/24/28` fields ≈ 450px inside a 240px body → tax/discount/delete are off-screen. | `flex-wrap` + `min-w-0` on the select + `grid grid-cols-2 sm:grid-cols-4` for numerics. |
| B26 | `src/modules/procurement/pages/GoodsReceiptsPage.tsx:605-643` | **C** | page | Up to **7 inline text actions** in one non-wrapping cell (≈330px) — the actions cell alone is wider than a 320px viewport, forcing the whole 10-column table ~350px wider. | `ActionsMenu` (after A1) or `flex flex-wrap`. |
| B27 | `src/modules/accounting/pages/JournalEntriesPage.tsx:161-191` | **C** | page | Entry header row = 2 × `flex items-center gap-4` groups, no `flex-wrap`/`min-w-0`/truncate ≈ 800px of content in a 272px card; the **amount** is the element that disappears. | `flex-col sm:flex-row`; `min-w-0 flex-1 truncate` on description; `shrink-0 tabular-nums` on the amount. |
| B28 | `src/modules/accounting/pages/JournalEntryDetailPage.tsx:100-134` | **C** | page | Header `flex items-start justify-between`, no wrap, `h1` 24px no truncate ≈ 600px → **post/reverse journal buttons unreachable** at 320–430. | `flex-wrap`, `min-w-0 truncate text-xl sm:text-2xl`. |
| B29 | `src/modules/production/pages/ProductionDashboardPage.tsx:42-77` | **C** | page | 5 header buttons ≈577px, no `flex-wrap`, in `PageHeader`'s non-wrapping slot. | `flex flex-wrap gap-2`. |
| B30 | `src/modules/inventory/pages/InventoryDashboardPage.tsx:136` | H | page | 6 nav buttons ≈745px in a 272px `flex gap-4` row. | `flex flex-wrap gap-2`. |
| B31 | `src/modules/reports/pages/ReportsPage.tsx:98-117` | **C** | page | Report tab bar `flex gap-1` with 6 `flex-1` buttons, **no `flex-wrap`** ≈430px in 272px → last tabs unreachable. | `flex-wrap` + `sm:flex-1`. |
| B32 | `src/modules/production/pages/MrpDashboardPage.tsx:206-252` | **C** | page | 8-column table with **no `overflow-x-auto` and no min-width** (unlike the two tables below it). | `overflow-x-auto` + `min-w-[760px]`. |
| B33 | `MrpDashboardPage.tsx:170-178` | H | page | A **date at `text-2xl`** in a 128px card (96px content) @320 → overflows the card border. | `text-lg sm:text-2xl tabular-nums`. |
| B34 | `src/modules/production/pages/ProductionDashboardPage.tsx:96`, `InventoryDashboardPage.tsx:28`, `ProcurementDashboardPage.tsx:85,122` | H | page | `grid-cols-3` with no responsive variant → 69px columns; `text-lg/2xl` money `1,234,567.89` spills outside the card. | `grid-cols-1 sm:grid-cols-3` + `text-xl sm:text-2xl tabular-nums break-words`. |
| B35 | `src/modules/procurement/pages/ProcurementDashboardPage.tsx:93,115` | H | page | `fmtCurrency` at `text-2xl` bold inside a 96px card content box. | As B34. |
| B36 | `src/modules/inventory/pages/StocktakesPage.tsx:318-338` | H | page | `w-24` + `w-20` fixed inputs + gaps = 192px of non-negotiable width in a 240px dialog body → product name collapses to ~24px. | `flex-col sm:flex-row` + `w-20 sm:w-24`. |
| B37 | `src/modules/procurement/pages/GoodsReceiptsPage.tsx:910,931-944` | H | page | Put-Away dialog rows are non-wrapping flex; ≈286px of controls in a 240px body → confirm overflows. | `flex-wrap`. |
| B38 | `src/modules/inventory/pages/WarehouseLayoutPage.tsx:243` | M | page | `grid-cols-3` no responsive variant inside a `FormDialog` at 320px → 69px tracks, ~45px of typing space. | `grid-cols-1 sm:grid-cols-3`. |
| B39 | `src/modules/accounting/pages/DepreciationSchedulePage.tsx:140-176` | H | page | 9-column table with **no `overflow-x-auto`** → the *page* scrolls horizontally instead of the table. | Wrap in `overflow-x-auto` + `min-w-[…]`. |
| B40 | `src/modules/accounting/pages/DepreciationSchedulePage.tsx:73-84,110` | H | page | Page bypasses `EntityPageLayout`; header `flex items-center justify-between` with no `flex-col sm:flex-row` → heading collides with a 200px button. | Use `EntityPageLayout` + `actions`. |
| B41 | `src/modules/sales/pages/DeliveryPickListPage.tsx:295` | M | page | `min-w-[900px]` table with no `overflow-x-auto` wrapper → page-level horizontal scroll. | Add the wrapper. |
| B42 | `src/modules/accounting/pages/JournalEntriesPage.tsx:231-264` | H | page | Expanded journal-lines table with **no `overflow-x-auto`**. | Wrap + `min-w-[560px]`. |
| B43 | `src/modules/reports/components/AccountingReportComponents.tsx:21-29,36-42` | H | shared (report) | `DateRangePicker`/`AsOfDatePicker` `flex items-center gap-3` **no `flex-wrap`**; two date inputs alone ≈200px in 272px. | `flex-wrap` + `w-full sm:w-auto` on inputs. |
| B44 | `src/modules/help/components/ManualDiagrams.tsx:100-104` | M | page | `max-w-[520px]` / `max-w-[320px]` fixed diagram cards. | `w-full max-w-full sm:max-w-[…]`. |
| B45 | `src/components/ux/ProgressiveDisclosure.tsx:91` | M | shared | `CollapsibleCard` trigger `flex … justify-between` with no `flex-wrap`; title + actions + chevron overflow a 272px card. | `flex-wrap` + `min-w-0` + `shrink-0` chevron. |
| B46 | `src/modules/quality/*`, `src/modules/assets/*` dashboard action rows (`MaintenanceDashboardPage:79`, `QualityDashboardPage:33`) | M | page | Multi-button `PageHeader` actions relying on the shared fix (B4). | Local `flex flex-wrap` only where the slot is page-built. |

### C. RTL / BIDI

| ID | File:line | Sev | Scope | Problem | Fix |
|---|---|---|---|---|---|
| C1 | `src/index.css:116,127` + 17 × `tracking-tight` | **C** | whole app | Negative letter-spacing on Arabic cursive script degrades glyph joins. (See G2.) | `letter-spacing: normal` on body + headings; drop `tracking-tight`. |
| C2 | `src/components/data-table/PaginationControls.tsx:55` | **C** | shared | `{from}–{to}` uses EN DASH (U+2013), which is not a European separator; UBA splits it and the range **renders reversed** ("20–1"). Same at `AuditLogsPage.tsx:286`. | `<bdi dir="ltr">{from}–{to}</bdi>`. |
| C3 | `src/modules/*` signed numerals — `StockAdjustmentsPage:177,315`, `StockMovementsPage:208`, `MovementHistoryTable:105,116`, `StocktakesPage:322,336,344`, `ReportsPage:429-435` | **C** | page | `{q > 0 ? '+' : ''}{q}` and `'-' + abs` — the sign is a bidi-neutral placed on the **wrong side** in RTL, so `-500` renders `500-` and a negative production variance reads as positive. | Put the sign **inside** `<bdi dir="ltr">`, or use `Intl` `signDisplay`. |
| C4 | `src/modules/reports/components/AccountingReportComponents.tsx:110,124` | H | shared (reports) | `+ {code} - {name}` / `- {code} - {name}` — two identical hyphens, one a sign and one a separator, in one RTL run; the sign is unreadable. | Express the sign on the **amount** in a `dir="ltr"` span, not on the label. |
| C5 | `AccountingReportComponents.tsx:79` | H | shared | `{accountCode} - {accountName}` — LTR code + neutral hyphen + RTL name ⇒ renders `اسم - 1110`. | `<bdi dir="ltr">` on the code + en-dash separator. |
| C6 | `AccountingReportComponents.tsx:945,966,1073` | M | shared | `toLocaleDateString()` with **no locale** inside a parenthesised RTL run — en-US date + mirrored parens. | Shared `arDate` + `<bdi>`, drop parens. |
| C7 | `src/app/components/Breadcrumbs.tsx:136` | M | shared | Chevron points right with **no `rtl:scale-x-[-1]`** ⇒ every crumb points backwards in the RTL header. (Contrast `PaginationControls.tsx:71`, which is correct.) | `rtl:scale-x-[-1]`. |
| C8 | `src/modules/accounting/pages/SupplierInvoicesPage.tsx:137`; `QuotationsPage.tsx:631` | M | page | `ml-auto` — **physical** margin. In RTL the delete button lands on the same edge as the first field. | `ms-auto`. |
| C9 | `src/modules/*/…SummaryCards.tsx`, `ProcurementDashboardPage:90,101,112,127,138,149`, `DocPrintDialog:305` | L | page | Physical `text-right` inside an RTL app. | `text-start`. |
| C10 | `src/modules/accounting/pages/CustomerInvoicesPage.tsx:528` | M | page | `text-right` + `w-24` on a money cell → left-aligned while every other money cell is `text-end`. | `text-end min-w-[6rem]`. |
| C11 | `StockTransfersPage:145`, `GoodsReceiptsPage:53`, `CustomerInvoicesPage:418` | M | page | `×` (U+00D7) is bidi-neutral between an Arabic name and a Latin numeral → separator migrates. | `×` inside its own `<span aria-hidden>` with the number in `<bdi>`. |
| C12 | `BomsPage:141` (`→`), `RoutingsPage:253` (`←`), `ProductionOrdersPage:470` (`←`), `StockAdjustmentsPage:184,315` (`←`, `−`), `JournalEntriesPage:226,276`, `JournalEntryDetailPage:107,161` | M | page | Four different arrows/glyphs for one concept, none mirrored in RTL; a bare `←` used as a "back" affordance points **forward** in RTL. | One chevron component with `rtl:scale-x-[-1]`. |
| C13 | Emails / phones / SKUs / asset tags / doc ids rendered with the default cell renderer: `CustomersPage:192,193`, `UsersPage:235,291`, `AuditLogsPage:260,262`, `SuppliersPage:186`, `LocationsPage:152`, `StockMovementsPage:251` | H | page | Latin identifiers in RTL cells: no `dir="ltr"`, no `truncate`, no `max-w`/`title`; a 20-char Firestore id widens the table. | `dir="ltr"` + `truncate max-w-[…]` + `title`. |
| C14 | `ReportsPage:545` (`inspectorId`), `LocationsPage:152`, `ProductsPage:185` (`categoryId` fallback) | M | page | Raw Firestore document IDs shown to users as cell content. | `'—'` with the id in `title` / resolve to a label. |
| C15 | `SupplierInvoicesPage:557,664`, `MrpDashboardPage:104,175,400`, `JournalEntriesPage:38` vs `AccountingReportComponents:245` | H | page | **Mixed numeral systems** — 162 `toLocaleString()`/`toLocaleDateString()` calls with no locale, so the same figure shows Latin digits on one screen and Arabic-Indic on another. | One module-local formatter with an explicit `'ar-EG'`; use it everywhere in that module. |
| C16 | `src/components/ux/ContextualError.tsx:120-121` | M | shared | `<span>{field}:</span>` — a camelCase field name + neutral colon in RTL ⇒ colon on the wrong side; `join(', ')` puts an ASCII comma between Arabic sentences. | `<bdi dir="ltr">`, `join('، ')`. |
| C17 | `src/components/layout/CompanyIdentityHeader.tsx:34-35`; `DocPrintDialog:186`; `RouteError:52` | M | shared | Latin tax/export ids and error strings inside `dir=rtl` blocks with no isolation. | `<bdi dir="ltr">`. |
| C18 | `src/modules/accounting/pages/AccountingReportComponents.tsx:305` | M | shared | Bare `م`/`د` (debit/credit) 1-char abbreviations with no legend; the figure and the indicator are not atomic. | Isolate + spell out `مدين`/`دائن`. |
| C19 | `src/components/forms/SelectField.tsx:78`, `TextField.tsx:11`, `TextAreaField.tsx:11` | H | shared (all forms) | DOM id derived from **label text** (`label?.toLowerCase().replace(/\s+/g,'-')`) ⇒ **duplicate ids** and a `<label htmlFor>` pointing at the wrong control whenever two fields share an Arabic label. | Derive from `useId()`; keep `htmlFor` on the button id. |
| C20 | `src/components/forms/SelectField.tsx:348` | M | shared | Collapsed value `truncate`d with **no `title`** — long product/supplier names are unreachable. | `title={collapsed}`. |
| C21 | `src/components/forms/SelectField.tsx:325`, `TextField.tsx:15`, `TextAreaField.tsx:15`, `CheckboxField.tsx:28` | M | shared | `leading-none` (1.0) on Arabic labels clips diacritics/descenders. | `leading-snug`. |
| C22 | `src/components/forms/SelectField.tsx:345` | M | shared | `className` is merged into the **trigger button**, not the container ⇒ callers passing `px-3 py-1.5` (e.g. `AuditLogsPage:202`) override `h-9` and produce four different control heights in one filter bar. | Forward `className` to the container; add `triggerClassName`. |
| C23 | `src/components/forms/SelectField.tsx:391` | M | shared | Listbox has no `aria-activedescendant`; the active option is a visual `bg-accent` only. | Set `aria-activedescendant`. |

### D. TYPOGRAPHY / TEXT LAYOUT

| ID | File:line | Sev | Scope | Problem | Fix |
|---|---|---|---|---|---|
| D1 | `src/components/feedback/FormDialog.tsx:135`, `ConfirmDialog.tsx:123` | M | shared | `truncate text-lg … leading-none` with **no `title`** — the dialog title is the only statement of what is being edited, and the document number gets cut. | `title` + `leading-snug`. |
| D2 | `src/components/data-display/StatusBadge.tsx:287`; `TransferStatusBadge.tsx:29` | M | shared (~40 tables) | Pill has no `whitespace-nowrap` ⇒ long Arabic statuses ("تم الاستلام", "تسليم جزئي") wrap to a two-line lozenge and break row-height alignment. | `whitespace-nowrap shrink-0`. |
| D3 | `src/components/data-table/DataTable.tsx:204` | M | shared | Header cells have no `whitespace-nowrap`; long Arabic headers wrap while body rows stay one line. | `whitespace-nowrap` on the header. |
| D4 | `src/components/data-table/ActionsMenu.tsx:56,66` | M | shared | `w-40` with no `whitespace-nowrap` ⇒ "اعتماد المرحلة" wraps to 2 lines. | `w-56 min-w-[12rem]` + `whitespace-nowrap`. |
| D5 | ~60 `truncate` call sites with **no `title`** (`SuppliersPage:186` ok; `StocktakesPage:320`, `StockMovementsPage:279`, `AssetsPage`, `MaintenancePlansPage:255`, `WorkOrdersPage:336`, `NcrsPage:348`, `MovementHistoryTable:126`) | M | page | Truncated Arabic text is permanently unreadable. | Pair every `truncate` with `title`. |
| D6 | `src/components/data-table/DataTable.tsx:188` | L | shared | Resize handle `aria-label` interpolates the column-def header, which is usually a **function** ⇒ announces `[object Object]`. | Use `header.column.id`. |
| D7 | `src/components/data-display/StatusBadge.tsx:292` | L | shared | Unlabelled fallback `⚠ {status}` — a Latin token with no isolation. | `<bdi dir="ltr">` + icon element. |
| D8 | `src/components/ux/ContextualError.tsx:24-28` | H | shared | `cn()` ends with an unconditional `'border-red-200 bg-red-50'`, so `twMerge` always wins: a `VALIDATION` (amber) / `STATE` (blue) panel renders **red** while its icon is amber/blue. | Per-variant ternary. |
| D9 | `ContextualError.tsx:92,107,130,144,158` | M | shared | Hard-coded light palettes with **no `dark:` variants** ⇒ near-white cards on a near-black page. | Add `dark:` pairs or use tokens. |
| D10 | `ContextualError.tsx:40,32` | M | shared | Header row has no `flex-wrap`/`min-w-0`; the file's opening `<div>` is written at column 0. | Wrap + re-indent. |
| D11 | `src/components/layout/Sidebar.tsx:301` | L | shared | User `displayName` has no `truncate` (the email below it does) ⇒ a long name wraps and shoves the logout button. | `truncate`. |
| D12 | `src/components/app/Breadcrumbs.tsx:121,141` | M | shared | `variant="current"` has no `title`; the `ol` has no `flex-wrap` and only the last crumb can shrink, so a 4-level path pushes the bell off-screen. | `title`, `flex-wrap`, `min-w-0`. |
| D13 | `src/app/components/StatusBanners.tsx:34,40` | L | shared | `<p className="min-w-0">` has no `flex-1` ⇒ a long offline string wraps to 4 lines and pushes the table down. | `flex-1`. |
| D14 | `src/app/pages/DashboardPage.tsx:226`, `Sidebar.tsx:207` | M | page | `label.charAt(0)` on an Arabic module name always yields "ا" ⇒ every module card and the brand tile show an identical glyph. | Per-module 1–2 char mark or an icon. |
| D15 | `src/app/pages/DashboardPage.tsx:230` | L | page | Module descriptions `text-xs leading-relaxed` in a 132px column ⇒ 6–8 line cards with unequal heights. | `line-clamp-2` + `title`. |
| D16 | `src/app/pages/DashboardPage.tsx:162` | L | page | `rounded-lg p-6` + `text-3xl` heading at 320px. | `p-4 sm:p-6`. |
| D17 | `src/app/pages/NotFoundPage.tsx:10` | M | page | Two buttons ≈282px in a 272px row, no wrap. | `flex-wrap`. |
| D18 | `src/app/components/ErrorBoundary.tsx:34`, `RouteError.tsx:23` | L | shared | `p-8` leaves 192px of width at 320px. | `p-4 sm:p-8`. |
| D19 | `src/components/feedback/DocPrintDialog.tsx:162` | M | shared | `text-[10px] leading-4` — below any legible minimum for Arabic. | `text-[11px] leading-5`. |
| D20 | `src/components/data-table/DataTable.tsx:95,131` | L | shared | Error state has no horizontal padding; the empty branch renders *outside* the card frame so the page reflows when the last row is deleted. | `px-4`; render empty inside the card. |
| D21 | `src/components/data-display/StatusBadge`, `DataTable` numeric cells (`StockLevelsPage:101,102,109`, `PurchaseOrdersPage:354`, `ReportsPage:315-318,690`, `AccountingReportComponents` tables) | H | page | Money/quantity columns have **no `tabular-nums`/`whitespace-nowrap`/`text-end`** ⇒ digits do not line up and long amounts wrap mid-number. | `text-end tabular-nums whitespace-nowrap` via `meta.className`. |
| D22 | `ReportsPage:315-318,690` vs `ReportsPage:405-435` | M | page | The same report page right-aligns numbers in the Production tab and start-aligns them in the Stock/Procurement tabs. | One convention: money/qty are `text-end`. |

### E. TABLES

| ID | File:line | Sev | Scope | Problem | Fix |
|---|---|---|---|---|---|
| E1 | `src/components/data-table/DataTable.tsx:154` | **C** | shared (~40 pages) | `overflow-x-auto` is the *only* strategy: no `min-w`, no sticky action column, no scroll affordance. The action column is leftmost in RTL and pushed off-screen on every wide table. | `min-w-[720px]` on the table; sticky action column at `end-0`; `<caption className="sr-only">`. |
| E2 | Tables with 9–15 columns and **no column hidden at any breakpoint**: `LotsPage` (10), `SerialNumbersPage` (9), `StockAdjustmentsPage` (10), `StockLevelsPage` (11), `PurchaseOrdersPage` (13), `AssetsPage` (15), `CustomerInvoicesPage` (9), `SupplierInvoicesPage` (11), `BomsPage` (10), `CustomersPage` (9) | **C** | page | At 390px at most 4 columns are legible and the actions are unreachable. | Hide secondary columns via `meta: { className: 'hidden md:table-cell' \| 'hidden lg:table-cell' }`; keep identity + status + actions. |
| E3 | `SupplierInvoicesPage:475-501`, `CustomerInvoicesPage:358-383` | H | page | Actions cell holds 5–6 controls in a non-wrapping `flex shrink-0 justify-end gap-1` ≈ 240–400px. | `ActionsMenu` + `flex-wrap`. |
| E4 | `Report tables` with `overflow-x-auto` but **no `min-w`**: `MrpDashboardPage:277,350`, `AccountingReportComponents:195,920,1050`, `ReportsPage:299,405,527,594,683`, `JournalEntryDetailPage:200` | H | page | With `w-full` and no minimum the browser **compresses** columns instead of scrolling ⇒ at 320px a 12-column table gives ~25px per column. | Per-table `min-w-[…]`. |
| E5 | `SuppliersPage:185-187` | M | page | `hidden lg:inline` (email) + `hidden md:table-cell` (phone) are **inverted**: the email reappears at 1024px, the width where the 7-column table is still overflowing. | email `hidden xl:table-cell`, phone `hidden lg:table-cell`. |
| E6 | `CustomersPage:192` vs `SuppliersPage:185` | M | page | Two master-data pages with the same data apply different responsive-hiding policies. One is wrong. | Converge on the `SuppliersPage` ladder. |
| E7 | `StockAdjustmentsPage:234`, `GoodsReceiptsPage` notes/description columns, `AuditLogsPage:260`, `ProductsPage:185` | H | page | Free-text columns with no `max-w`/`truncate`/`title` ⇒ one long note sets the width of the whole table. | `max-w-[220px] truncate` + `title`. |
| E8 | `JournalEntriesPage:234-260` vs `JournalEntryDetailPage:207-208` | H | page | The **only** page that right-aligns debit/credit money. | `text-end` on headers and cells. |
| E9 | `MovementHistoryTable.tsx:79-80`; `RoutingsPage:353-357` | M | page | `overflow-x-auto` with no `min-w` (compresses); and the hand-rolled table still uses `h-12` headers against `p-4` cells — the exact 48-vs-52px misalignment `DataTable.tsx:197-203` removed. | `min-w-[760px]`; `px-4 py-4` headers. |
| E10 | `StockTransfersPage:299-313`; `LotsPage:150,155`; `StocktakesPage:322` | M | page | Unbounded item lists / paired numbers in a single cell ⇒ 20-line rows; `a / b` and `` `${n} ${unit}` `` with no `tabular-nums`/`whitespace-nowrap`/`<bdi>`. | `slice(0,3)` + `+N`; `inline-flex` + `tabular-nums`. |
| E11 | Actions column placement | H | page | In RTL the actions column is the **leftmost**, i.e. the furthest from the reading origin, so users scroll past every other column on every row (`LotsPage:172-183` puts a bare `حجر صحي` button there; `BomsPage:201-212` puts 4 buttons ≈334px there). | `sticky end-0` on the action column + `ActionsMenu`. |
| E12 | `src/components/data-table/DataTable.tsx:240` | M | shared | `meta.className` is supported but **no table in the app uses it** ⇒ no numeric alignment or responsive hiding anywhere. | Adopt `meta.className` on numeric + secondary columns. |

### F. MENUS / POPOVERS / DROPDOWNS

| ID | File:line | Sev | Scope | Problem | Fix |
|---|---|---|---|---|---|
| F1 | A1–A4 above | **C** | shared | Row action menu is unreachable. | Portal + fixed + viewport-aware + keyboard. |
| F2 | `src/app/components/NotificationBell.tsx:126,168` | H | shared | `absolute top-full`, `max-h-80`, **no Escape, no focus management, no `aria-controls`**; each row is a `<button>` containing `<p>` elements (invalid HTML) ⇒ broken a11y tree. | Clamp/flip, Escape + focus restore, `<div>` children. |
| F3 | `src/components/forms/SelectField.tsx:206` | L | shared | `reposition` sets `left: r.left` with no viewport clamp. | Clamp to `[8, innerWidth - width - 8]`. |
| F4 | `src/components/layout/QuickCreateFab.tsx:68,77,52` | M | shared | `min-w-[180px]` with no clamp, no `whitespace-nowrap` (labels wrap), focus never moves into the menu. | Clamp width, `whitespace-nowrap`, focus in/out. |
| F5 | `src/components/forms/SelectField.tsx:335` | M | shared | A picker with neither `label` nor `ariaLabel` is named only by its placeholder, which is replaced the instant a value is chosen ⇒ **loses its accessible name** (`AuditLogsPage:183,197`, `AssetsPage:292`, `WorkOrdersPage:478`, `InspectionsPage:431,437`). | Require `ariaLabel` when `label` is absent. |
| F6 | `src/components/page/PageTemplate.tsx:174` | M | shared (19 pages) | Status filter is a raw `<select>` with no `h-9`, no `min-w`, none of the shared styling ⇒ mis-aligned with the 36px search beside it. | `h-9 min-w-[8rem] whitespace-nowrap` + `aria-label`. |
| F7 | `src/components/page/PageTemplate.tsx:157,183` | M | shared | Create button has no `whitespace-nowrap`; `DataTable` is a bare sibling with no `min-w-0` wrapper. | `whitespace-nowrap`; wrap table+pagination in `min-w-0`. |
| F8 | `src/modules/admin/pages/RolesPage.tsx:240-298` | H | page | Hand-rolled dialog bypassing `FormDialog`: no focus trap, no `aria-labelledby`, no backdrop dismiss, Escape only fires when focus is inside, and the footer is **inside** the scroller so "حفظ" scrolls out of reach. | Use `FormDialog size="lg"`. |
| F9 | `src/modules/procurement/pages/RequisitionsPage.tsx:379-407` | H | page | `max-h-[85dvh] … overflow-y-auto` on the **whole panel**, so the primary action scrolls out of view; no Escape handler. | Split body (`min-h-0 flex-1 overflow-y-auto`) + `shrink-0` footer; add Escape. |
| F10 | `src/modules/procurement/components/*Form.tsx:294,270` and `BomForm:237`, `ProductionOrderForm:300` | M | page | Each renders **its own submit button inside the scrolling body** while `FormDialog` also renders a footer when `onSave` is passed ⇒ two primary "حفظ" buttons. | Remove the in-body submit. |

### G. SHARED COMPONENT CONSISTENCY

| ID | Item | Sev | Fix |
|---|---|---|---|
| G-1 | `AppLayout` (B9–B12) | **C** | Content padding, dvh, single header, real `inert`. |
| G-2 | `DataTable` (E1, E12, D3) | **C** | `min-w`, sticky actions, `caption`, header `nowrap`. |
| G-3 | `ActionsMenu` (A1–A4, D4) | **C** | Portal + viewport-aware + keyboard. |
| G-4 | `PaginationControls` (B1–B3, C2) | **C** | Wrap, clamp, bidi-safe range. |
| G-5 | `FormDialog` + `ConfirmDialog` (A5, A6, B6–B8, D1) | **C** | Header clamp, footer wrap, inset, title. |
| G-6 | `PageHeader` + `Button` + `Card` (B4, B5, B13, B14) | H | Wrap, `min-w-0`, drop `shrink-0`. |
| G-7 | Form fields (B15, C19–C23) | H | `h-10`, `leading-snug`, `useId` ids, `title`, className routing. |
| G-8 | `index.css` (C1) | **C** | Arabic letter-spacing. |
| G-9 | `StatusBadge` (D2) | M | `whitespace-nowrap`. |
| G-10 | `DetailsDrawer` (A7, A9, B20) | H | modalStack, `min-w-0 truncate`, `max-w-[92vw]`. |
| G-11 | `Toast` (A11, A12) | M | `pointer-events-none`, FAB collision. |
| G-12 | `NotificationBell` (A10, F2) | H | Clamp, Escape, valid HTML. |
| G-13 | `Breadcrumbs` (C7, D12) | M | RTL chevron, wrap, `title`. |
| G-14 | `ContextualError` (D8–D10) | H | Variant classes, dark mode, wrap. |
| G-15 | `Skeleton` (B16, B17) | M | Match the real grid. |
| G-16 | `DocPrintDialog` (B21, B22, D19, C17) | H | Table overflow, wrap, legibility, `<bdi>`. |

---

## PHASE 2 — FILE-OWNERSHIP PARTITION (no two agents touch the same file)

> **Invariant for every agent:** shared components are fixed by A/B/C. Page agents (D–G) must **not**
> re-implement a shared fix locally and must **not** edit any file outside their own list. If a page
> genuinely needs something the shared layer does not provide, fix it in the page and note it in the
> report so Phase 4 can decide.

### AGENT A — shared layout / responsive primitives
`src/app/layouts/AppLayout.tsx`, `src/app/layouts/AuthLayout.tsx`, `src/app/components/Sidebar.tsx`,
`src/app/components/Breadcrumbs.tsx`, `src/app/components/NotificationBell.tsx`,
`src/app/components/StatusBanners.tsx`, `src/app/components/ErrorBoundary.tsx`,
`src/app/components/RouteError.tsx`, `src/app/components/ProtectedRoute.tsx`,
`src/app/pages/DashboardPage.tsx`, `src/app/pages/NotFoundPage.tsx`,
`src/index.css`, `src/components/layout/PageHeader.tsx`, `src/components/layout/EntityPageLayout.tsx`,
`src/components/layout/QuickCreateFab.tsx`, `src/components/layout/ThemeToggle.tsx`,
`src/components/ui/button.tsx`, `src/components/ui/card.tsx`,
`src/components/feedback/Skeleton.tsx`, `src/components/feedback/EmptyState.tsx`,
`src/components/feedback/LoadingState.tsx`, `src/components/motion/PageTransition.tsx`
+ tests: `src/app/**/__tests__/**`, `src/app/**/*.test.tsx`, `src/components/layout/*.test.tsx`
**Findings:** B9–B13, B16–B17, B19, B44(partial), C1, C7, C13(shell), D5(shell), D11–D18, D24, G-1, G-6, G-13, G-15

### AGENT B — tables + pagination
`src/components/data-table/DataTable.tsx`, `PaginationControls.tsx`, `TableToolbar.tsx`,
`SearchInput.tsx`, `ActionsMenu.tsx`, `src/components/data-display/StatusBadge.tsx`
+ tests: `src/components/data-table/*.test.tsx`, `src/components/data-display/__tests__/**`
**Findings:** A1–A4, B1–B3, B18, C2, D2, D3, D4, D6, D7, D20, E1, E12, F1, F6(page template NOT here), G-2, G-3, G-4, G-9

### AGENT C — menus / popovers / dialogs / forms / feedback
`src/components/feedback/FormDialog.tsx`, `ConfirmDialog.tsx`, `DocPrintDialog.tsx`,
`src/components/feedback/toast/*`, `src/components/master-data/DetailsDrawer.tsx`,
`src/components/forms/*`, `src/components/ux/ContextualError.tsx`,
`src/components/ux/ProgressiveDisclosure.tsx`, `src/components/page/PageTemplate.tsx`,
`src/components/documents/*`, `src/lib/modalStack.ts` (read-only unless a test requires)
+ tests: `src/components/feedback/*.test.tsx`, `src/components/feedback/__tests__/**`,
`src/components/forms/*.test.tsx`, `src/components/master-data/*.test.tsx`
**Findings:** A5–A9, A11, A12, B6–B8, B15, B20–B22, B45, C16–C23, D1, D5(drawer), D8–D10, D19, F3–F5, F7, G-5, G-7, G-10, G-11, G-14, G-16

### AGENT D — pages: inventory + procurement + operations
`src/modules/inventory/**`, `src/modules/procurement/**`, `src/modules/operations/**`
+ their `__tests__` / `*.test.*`
**Findings:** A13(no), B23, B24(module rows), B25(no), B26, B30, B34(inventory/procurement), B35, B36–B38, C3(inventory), C8(no), C9(procurement), C11(transfers/GR), C15(inventory), D5(inventory), D21(inventory), E2, E4(no), E7, E9, E10, E11, F9, F10(procurement)

### AGENT E — pages: production + quality + assets
`src/modules/production/**`, `src/modules/quality/**`, `src/modules/assets/**`
+ their tests
**Findings:** B24, B29, B32, B33, B34(production), C3(no), C8(no), C12(production/quality/assets), C15(production), D5, D21, E2, E4, E9(routings), F10(production)

### AGENT F — pages: accounting + reports
`src/modules/accounting/**`, `src/modules/reports/**`
+ their tests
**Findings:** A5(call sites), A8, B24, B25, B27, B28, B39, B40, B42, B43, C3(reports), C4, C5, C6, C8, C9(no), C10, C12(accounting), C15, C18, D1(call sites), D21, D22, E2, E4, E8, F8(no), G-16 callers

### AGENT G — pages: sales + master-data + admin + settings + documents + help + auth
`src/modules/sales/**`, `src/modules/master-data/**`, `src/modules/admin/**`, `src/modules/settings/**`,
`src/modules/documents/**`, `src/modules/help/**`, `src/modules/auth/**`
+ their tests
**Findings:** B20(documents drawer), B24, B41, B44, C3(no), C8(quotations), C9(no), C11, C12(no), C13, C14, C15, D5, D14(no), D21, E2, E3, E5, E6, E7, F5, F8

---

## CANONICAL DESIGN DECISIONS (binding on all agents)

1. **Breakpoint vocabulary — only these:** base = 0–639, `sm:` 640, `md:` 768, `lg:` 1024, `xl:` 1280.
   No `max-w-[Npx]` breakpoints anywhere. Every agent uses the same names for the same widths.
2. **Logical properties only** for direction: `ms/me`, `ps/pe`, `start/end`, `text-start/text-end`.
   No `ml/mr/pl/pr/left/right/text-left/text-right` introduced. Existing physical ones in an owned
   file may be converted when they are the defect.
3. **Overflow escape:** any dropdown/menu that is a DOM descendant of an `overflow-*` scroller is
   portalled to `document.body` at `position: fixed`, measured with `getBoundingClientRect()`, flipped
   above when short on space, clamped to the viewport, with a `maxHeight`. Reference:
   `src/components/forms/SelectField.tsx:197-232`.
4. **Tables:** `th` gets `whitespace-nowrap`; money/quantity/date columns get
   `meta: { className: 'text-end tabular-nums whitespace-nowrap' }`; long free text gets
   `max-w-[…] truncate` **plus** `title`; secondary columns get `hidden md:table-cell` /
   `hidden lg:table-cell` via `meta.className`; the actions column stays visible and gets
   `sticky end-0` with a background.
5. **Numerics:** one module-local formatter with an explicit locale (`'ar-EG'`) plus
   `tabular-nums whitespace-nowrap`. No bare `toLocaleString()`.
6. **Bidi:** any Latin/digit token (code, id, email, phone, SKU, date, money, percent, signed value)
   goes inside `<bdi dir="ltr">`; a sign character goes **inside** the `<bdi>`, never before it.
   `×`, `→`, `←`, `−` and `:` must not be used to join an LTR token to an Arabic word — use a flex
   row, a `·` separator, or an explicit isolate.
7. **Arabic typography:** `letter-spacing: normal` on body and headings; no `tracking-tight` on Arabic
   text; labels use `leading-snug` (never `leading-none`); status/date/money cells use
   `whitespace-nowrap`.
8. **Touch targets:** form controls `h-10`; row actions `min-h-[44px]` where that is already the
   convention. Buttons keep `whitespace-nowrap` (an Arabic label must not break mid-word) but lose the
   base `shrink-0`, and every flex row of buttons gains `flex-wrap`.
9. **Dialogs:** overlay inset `p-2 sm:p-4`; header `shrink-0`; description `max-h-[28dvh]
   overflow-y-auto`; body `min-h-0 flex-1 overflow-y-auto`; footer `shrink-0 flex-wrap` with
   `flex-1 sm:flex-none` on the primary action; title `min-w-0 truncate` + `title`.
10. **Forms:** DOM ids from `useId()`; every `truncate` paired with `title`; grids that are
    `grid-cols-2` or `grid-cols-[…]` without a responsive variant get `grid-cols-1 sm:grid-cols-…`.
11. **No new dependencies. No new test framework.** Reuse the existing
    `@testing-library/react` + `jest-axe` setup (`src/tests/accessibility.setup.ts`).
12. **Behaviour is preserved.** Only classes, DOM structure for a11y, focus management, and
    formatting change. No service, hook, schema, permission, or API call may change.

---

## PHASE 4 — INTEGRATION REVIEW CHECKLIST

- [ ] No two agents' diffs touch the same file.
- [ ] No page-level local hack duplicates a shared fix.
- [ ] Breakpoint values are consistent (decision 1).
- [ ] No new physical-direction utility was introduced (decision 2).
- [ ] Every remaining `overflow-x-auto` table wrapper has a `min-w` (E1/E4).
- [ ] Every `truncate` has a `title` (D5).
- [ ] No new `overflow` / z-index regression; every popover inside a scroller is portalled.
- [ ] No business logic, API, schema, rules, or permission change slipped in (`git diff` review).

## PHASE 5 — RESPONSIVE VERIFICATION MATRIX

`320x800 · 360x800 · 390x844 · 430x932 · 768x1024 · 1024x768 · 1280x800 · 1440x900`

Representative pages: dashboard, master-data list, products, inventory (levels/transfers/movements),
procurement (POs/GRs/requisitions), production (BOMs/orders/routings), sales, accounting (chart of
accounts/journal/aging/reports), quality, assets, settings, admin (users/roles/audit), documents, help.

Checklist per viewport:
1. every action dropdown opens visibly and is fully inside the viewport;
2. no menu clipped by a card/table/container;
3. no important text clipped;
4. Arabic headers wrap naturally, never per character;
5. mixed RTL/LTR content readable (codes, emails, dates, money, signed values);
6. pagination order correct (`1–20` reads `1–20`, not `20–1`);
7. tables usable on narrow screens (scroll, not squeeze; actions reachable);
8. dialogs fit viewport width **and** height (footer always reachable);
9. buttons/inputs usable (≥40px, labels visible);
10. no horizontal page overflow unless intentional;
11. no overlapping elements;
12. no breakpoint-specific regression.
