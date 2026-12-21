# Remaining ERP Gaps — Decisions (26 HIGH findings, code untouched)

Source: `docs/UI_INFORMATION_INVENTORY.md` (all rows still OPEN after Wave 1 + Wave 2).
Lens, per instruction: **does this gap prevent the ERP from replacing Excel/paper/manual tracking?**
Nice-to-have UX alone never qualifies. Each item states the *current* residual gap (post-fix reality,
not the original audit wording) and the smallest viable ERP solution.

Classes: `REQUIRED FOR DAILY OPERATIONS` (daily work cannot move off paper/Excel without it) ·
`IMPORTANT CONTROL` (money, compliance, or breakage risk needs this check) ·
`USEFUL ENHANCEMENT` (real friction, workarounds exist in-ERP) · `NOT NEEDED NOW` (defer).

## P0 — REQUIRED FOR DAILY OPERATIONS

### G01 — Lot / serial / expiry capture at goods receipt (GR table + GR form)
- Current limitation: `LineItem` has no lot/serial/expiry fields, so receipt lines cannot record traceability; the GR table cannot show it either. (Display note added; capture impossible.)
- Real factory use case: receiving raw material / food / pharma / batch-tracked parts where the lot number is assigned by the supplier delivery and must be logged at the dock.
- Missing: lotNumber/serialNumber/expiryDate on `LineItem` + receipt-form schema + persistence + GR→lot linkage; put-away carry-over.
- Consequence as-is: the paper lot register continues; the ERP's own Lots/Serials/NCR-traceability modules starve; batch recall is unanswerable in-ERP.
- Smallest viable solution: three optional per-line inputs on the receipt form, persisted on the line, shown in GR details; link lots to their GR.
- Dependencies: schema + service + UI.
- Priority: **P0**.

### G02 — Lot / serial / expiry inputs on receipt lines (form side of G01)
- Current limitation: same root cause as G01, form side: no inputs exist, only a display note.
- Real factory use case: same dock-receiving flow as G01 (listed separately because the inventory tracks table and form as two findings).
- Missing: same as G01 (one capability, two findings).
- Consequence as-is: same as G01; implement together or neither.
- Smallest viable solution: implement jointly with G01.
- Dependencies: schema + service + UI.
- Priority: **P0**.

### G03 — Multi-line / discount / tax quotations
- Current limitation: one product per quotation, no line discount/tax; multi-item customer needs are unrepresentable.
- Real factory use case: quoting spare-parts bundles or multi-item supply orders — the single most common sales document in a factory.
- Missing: `Quote.items[]` with per-line qty/price/discount/tax + totals computation (mirror the SO/invoice line editors).
- Consequence as-is: sales keeps quoting in Excel/Word; the ERP quotation module is bypassed and SO conversion starts from paper.
- Smallest viable solution: multi-line editor reusing existing line-edit components + totals; single-line docs migrate trivially.
- Dependencies: schema + service + UI.
- Priority: **P0**.

### G04 — NCR investigation ownership (assignee + target date)
- Current limitation: investigate/disposition dialogs record findings but no owner and no due date (context header was added; ownership fields do not exist on the type).
- Real factory use case: the daily/weekly quality meeting works off an NCR follow-up list — who owns each case and when it is due.
- Missing: assignee + targetDate on investigation (schema + service + two dialog fields); containment/corrective-plan text can stay in notes.
- Consequence as-is: the NCR follow-up tracker stays in Excel; the ERP holds a log, not a workflow, and cases die silently.
- Smallest viable solution: two optional fields on investigation, shown as columns + overdue highlight; no workflow engine.
- Dependencies: schema + service + UI.
- Priority: **P0**.

## P1 — IMPORTANT CONTROL

### G05 — AR/AP aging without invoice breakdown
- Current limitation: aging tabs show counterparty aggregates only (aggregation is server-side); no invoice numbers, no drill-down.
- Real factory use case: the daily collections call list and the weekly payables run — both work invoice-by-invoice.
- Missing: read-only invoice-level finder (posted/partially_paid, balance > 0, ordered by due date) + rows under each bucket.
- Consequence as-is: collectors keep a parallel Excel overdue list; auditors cannot tie an aging total to documents in one place (invoice lists exist, so this is navigation pain + control weakness, not a hard block).
- Smallest viable solution: invoice rows inside each aging bucket linking to the existing invoice lists; no new routes needed.
- Dependencies: service (read finder) + UI.
- Priority: **P1**.

### G06 — Customer credit exposure totals on sales orders
- Current limitation: the SO shows the customer's limit against *this order only*; total outstanding (open AR + open orders) is unknown at decision time.
- Real factory use case: approving a shipment/delivery for a customer near their limit.
- Missing: per-customer open exposure (open invoice balances + open SO totals) surfaced in the SO table/dialog.
- Consequence as-is: over-limit shipments ship on gut feel; credit control lives in someone's head or Excel.
- Smallest viable solution: exposure figure next to the limit + over-limit badge; compute from existing receivables/orders reads.
- Dependencies: service (read aggregation) + UI.
- Priority: **P1**.

### G07 — BOM archive usage check (+ reason)
- Current limitation: archive dialog has context but no open-order usage count and no reason field (`archiveBom` takes id only).
- Real factory use case: retiring a BOM revision while open production orders may still issue against it.
- Missing: read-only open-orders-by-BOM count in the dialog; optional reason (payload change) — usage count alone already prevents most accidents.
- Consequence as-is: archiving a live BOM can silently break issuance for open orders; no audit note of why.
- Smallest viable solution: usage-count line in the confirm dialog first; reason field only if the service accepts it.
- Dependencies: service (read finder; optional payload field) + UI.
- Priority: **P1**.

### G08 — Planned vs actual time per production stage
- Current limitation: stage rows show actuals only; routing steps carry planned setup/run minutes but completed stages never snapshot them, so no per-operation variance.
- Real factory use case: shift efficiency reporting and operator incentives, normally tracked on paper travelers today.
- Missing: snapshot of planned minutes onto stage rows at order start (service) + one variance column (UI).
- Consequence as-is: paper travelers survive; stage efficiency is unmeasurable in-ERP (order-level variance exists, stage-level does not).
- Smallest viable solution: copy planned minutes at start; variance = actual − planned per stage.
- Dependencies: service + UI.
- Priority: **P1**.

### G09 — Supplier identity in NCR receipt options
- Current limitation: receipt picker shows GR number + item count + date, but not the supplier (supplier lives on the PO — one join away).
- Real factory use case: filing a supplier NCR that will drive a return/debit/claim — must verify the right supplier's receipt while filing.
- Missing: supplier name in the receipt option rows (PO join, read-only).
- Consequence as-is: mis-filed supplier NCRs and disputed claims; the most error-prone daily quality entry stays risky.
- Smallest viable solution: supplier secondary line in receipt options from already-loaded PO data.
- Dependencies: service (read join) + UI.
- Priority: **P1**.

### G10 — Audit before/after values (field-level change history)
- Current limitation: the log drawer shows stored action/resource/user/time/IP/details, but no before→after field diff; no deep links to records.
- Real factory use case: dispute/fraud review — "who changed this invoice amount from X to Y".
- Missing: payload snapshots (before/after) on audited writes (service) + diff view (UI).
- Consequence as-is: forensic questions are unanswerable in-ERP; there is no paper alternative either, so the control simply does not exist.
- Smallest viable solution: snapshot changed fields on write for financial documents first (invoices, payments, journals), diff view in the drawer.
- Dependencies: service + UI.
- Priority: **P1**.

## P2 — USEFUL ENHANCEMENT (real friction; in-ERP workarounds exist)

### G11 — GR → supplier-invoice link in GR details
- Current limitation: matching an invoice to its receipts is done via PO number across two lists; no direct link (needs an `array-contains` reverse query).
- Real factory use case: AP three-way match review per receipt.
- Missing: GR→invoices reverse finder + link row in the drawer.
- Consequence as-is: extra clicks per match; no Excel needed.
- Smallest viable solution: reverse-lookup link in GR details.
- Dependencies: service (read finder) + UI.
- Priority: **P2**.

### G12 — Procurement dashboard NCR / quality-hold / put-away backlog cards
- Current limitation: dashboard shows counts + amounts; blocked receipts, holds, and put-away backlog need the GR/NCR lists.
- Real factory use case: morning receiving triage.
- Missing: three alert cards fed by already-queryable GR/NCR states.
- Consequence as-is: supervisor opens two lists instead of glancing once.
- Smallest viable solution: alert cards with counts linking to pre-filtered lists.
- Dependencies: UI (+ list filters if not URL-addressable).
- Priority: **P2**.

### G13 — Quotation commercial hints (stock, price list, margin)
- Current limitation: credit-limit/terms hint exists; stock availability and applicable price-list hints do not (data not loaded on the page).
- Real factory use case: promising a delivery date/price with confidence while quoting.
- Missing: read-only stock + price-list chips in the quote form.
- Consequence as-is: quoter opens stock/price lists in parallel; no paper needed.
- Smallest viable solution: availability + price-source chips, warnings only, never gates.
- Dependencies: service (reads) + UI.
- Priority: **P2**.

### G14 — Adjustment before/after quantity display
- Current limitation: delta + unit shown; the resulting quantity is not stored on the movement, only consumed at entry.
- Real factory use case: auditing a stock adjustment after the fact.
- Missing: persist old/new quantity on adjustment movements + one column.
- Consequence as-is: actor/date/reason/delta already captured, so the control mostly exists; reconstruction needs the entry-time context. No Excel impact.
- Smallest viable solution: store before/after on adjustment writes.
- Dependencies: schema + service + UI.
- Priority: **P2**.

### G15 — Deep links from stock movements to source records
- Current limitation: production orders deep-link; all other types link to generic lists (target lists use local-state search, no URL params).
- Real factory use case: tracing a movement to its PO/SO/transfer without re-searching.
- Missing: `?search=` (or id) URL support on the seven target list pages.
- Consequence as-is: one extra search per trace; no paper impact.
- Smallest viable solution: URL-search support on target lists, then point movement links at specific records.
- Dependencies: UI (routing/query params).
- Priority: **P2**.

### G16 — Sequential transfer numbering
- Current limitation: transfers are identified by route + date + creator; every other document class has a human number.
- Real factory use case: matching paper transfer slips to system records; audit gap-detection.
- Missing: numbering-service sequence + field + column (same pattern as GR/PO numbers).
- Consequence as-is: scrolling/searching instead of citing a number; the register itself works.
- Smallest viable solution: transferNumber issued at create, shown everywhere the route is shown.
- Dependencies: schema + service + UI.
- Priority: **P2**.

### G17 — Material-availability preview in order creation
- Current limitation: no availability check before saving a production order (BOM cost preview exists).
- Real factory use case: planner sanity-check before releasing an order.
- Missing: read-only per-component availability rollup in the create dialog.
- Consequence as-is: planner runs MRP after creation instead of before; the MRP module already covers the need properly.
- Smallest viable solution: availability rollup reusing MRP/stock reads, display-only.
- Dependencies: service (reads) + UI.
- Priority: **P2**.

### G18 — Deep links from order detail (BOM/routing/work-center/stock/NCR)
- Current limitation: list-level links to BOM/routing lists exist; no record-deep routes, no work-center/stock/NCR links (ids absent or lists unfilterable).
- Real factory use case: jumping from an order to its exact BOM revision or related NCR.
- Missing: detail routes (`boms/:id`, `routings/:id`) or URL-filterable lists + stored link fields where absent.
- Consequence as-is: two-click navigation; no paper impact.
- Smallest viable solution: URL-filter support on BOM/routing/NCR lists first (cheapest), detail routes only if justified later.
- Dependencies: UI (+ schema for absent link fields, if pursued).
- Priority: **P2**.

### G19 — MRP planned-row PR deep-link + warehouse
- Current limitation: PR link goes to the generic requisitions list; planned rows carry no warehouse (sourcing decides warehouse at PO creation — arguably the correct stage).
- Real factory use case: following a planned order into its PR.
- Missing: PR deep-link (no `requisitions/:id` route); warehouse is arguably not needed at plan stage at all.
- Consequence as-is: one extra search on convert weeks; warehouse gap is by design.
- Smallest viable solution: PR deep-link only; drop the warehouse ask.
- Dependencies: UI (route).
- Priority: **P2**.

### G20 — Quality dashboard drill-down + yield denominator
- Current limitation: KPI cards have period subtitles but are not clickable; yield lacks its denominator (summary doc carries aggregates only).
- Real factory use case: jumping from "5 overdue CAPAs" to the five records.
- Missing: URL-filterable quality lists + denominator in the summary doc.
- Consequence as-is: dashboard informs, lists act; one extra navigation step.
- Smallest viable solution: filtered-list links where lists support it; denominator is optional polish.
- Dependencies: UI (+ service for denominator).
- Priority: **P2**.

### G21 — CAPA creation: source default, single action, assignee identity, product picker
- Current limitation: source defaults to `ncr` even for manual CAPAs; one action at create (more addable later); assignee by display name (collision risk); no product picker (product rides the NCR link).
- Real factory use case: raising a standalone (non-NCR) CAPA, e.g. from an audit.
- Missing: entry-point-aware default; multi-action editor at create; assignee id + product picker (payload changes).
- Consequence as-is: workarounds exist (create then add actions; NCR-linked flow is the common path and works); data-quality warts, not blockers.
- Smallest viable solution: fix the source default first (one line, behavior-neutral for the NCR path); multi-action editor and pickers only with a form rework.
- Dependencies: service (payload) + UI.
- Priority: **P2**.

### G22 — Maintenance dashboard identities + drill-down (+ cost currency)
- Current limitation: metric cards have secondary hints and counts, but not *which* asset/order; cost has no currency; metrics carry aggregates only.
- Real factory use case: the maintenance morning meeting — "which asset is down, which WO is overdue".
- Missing: identities in the metrics payload + filtered work-order/asset links + currency label.
- Consequence as-is: supervisor runs the meeting from the WO list (status filter) instead of the dashboard; whiteboard risk only if the team insists on the dashboard.
- Smallest viable solution: identities + counts in metric payloads, links to filtered lists, currency label.
- Dependencies: service + UI.
- Priority: **P2**.

### G23 — CAPA header NCR severity/title enrichment
- Current limitation: header shows NCR number + days-overdue; severity/title need one NCR read that isn't plumbed.
- Real factory use case: triaging CAPAs without opening each source NCR.
- Missing: NCR read join (or denormalized severity/title on the CAPA).
- Consequence as-is: one click per triage decision; no paper impact.
- Smallest viable solution: denormalize severity/title at CAPA creation from the linked NCR.
- Dependencies: service + UI.
- Priority: **P2**.

## Intentionally deferred — NOT NEEDED NOW

### G24 — Purchase-order receiving-warehouse input
- Current limitation: no warehouse field on the PO type/form; the list derives warehouse from linked GRs.
- Why deferred: receiving warehouse is legitimately a *receiving* decision, captured at GR time where it belongs. No workflow reads a PO-level warehouse today; adding a stored field nobody consumes is schema for its own sake. Revisit only if put-away planning ever needs a pre-declared destination.

### G25 — Production-order warehouse column
- Current limitation: warehouse is a completion-time input, never stored on the order, so no column is possible.
- Why deferred: finished-goods destination is correctly recorded per completion, not per plan; planning by warehouse would also need defaulting rules that do not exist. The derived/actual data already answers "where did it go". Revisit only with a plant-warehouse planning workflow.

## Counts

- **P0 (REQUIRED FOR DAILY OPERATIONS): 4** — G01, G02, G03, G04
- **P1 (IMPORTANT CONTROL): 6 items covering 7 findings** — G05, G06, G07, G08, G09 (covers both the receipt-supplier display and the NCR-create supplier gap — one join fixes both), G10
- **P2 (USEFUL ENHANCEMENT): 13** — G11–G23
- **Intentionally deferred: 2** — G24 (PO warehouse input), G25 (order warehouse column)
- Total findings covered: 4 + 7 + 13 + 2 = 26.

## Items that should remain intentionally deferred

1. **G24 — PO receiving-warehouse input.** No consumer exists for a PO-level warehouse; receiving captures it where the decision is actually made.
2. **G25 — Production-order warehouse column.** Warehouse is a completion-time fact, not a plan attribute; storing it would invent a planning workflow to justify a column. Revisit only alongside a real plant-warehouse planning process.

## Implementation log

### 2026-09-17 — P0 implemented (G01–G04), all gates green
- **G01/G02 (lot capture):** optional `lotNumber`/`serialNumber`/`expiryDate: Date` (StockLot parity) on `LineItem`; normalization in `createGoodsReceipt` (trim, drop empties, string→Date coerce, invalid-date rejection); per-line form inputs; GR details display with Timestamp|Date|string-tolerant formatting; GR→lot linkage stays the persisted `lotNumber` join key (no new lot-creation plumbing — `receiveLot` has no callers, put-away creates no lots). +3 tests.
- **G03 (multi-line quotes):** `Quote.items[]` reusing shared `LineItem` discount/tax semantics; `computeQuotationTotals` normalizer used by both form preview and `convertToOrder` (caller totals ignored); backward compat via absent-means-zero + `q.items ?? []` guards; finished a half-migrated `QuotationsPage` editor (numbered rows, discount/tax %, live totals, first-2 + overflow column, all-lines convert dialog). +4 tests, 2 fixed.
- **G04 (NCR ownership):** optional display-name `assignee` (production convention) + `targetDate` through `investigateNcr` options; dialog fields, table columns, overdue highlight. Found pre-existing in tree; verified, untouched.
- Gates: `tsc --noEmit` clean, `eslint` clean on P0 files, `vitest` 850 passed / 127 skipped, `npm run build` success. Inventory: 4 P0 HIGH rows → FIXED (C0 / H22 / M63 / L49).



