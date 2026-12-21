# P1 Decision Review — the 6 IMPORTANT CONTROL items (read-only review, nothing implemented)

Source: `docs/REMAINING_ERP_GAPS_DECISIONS.md` (G05–G10) + `docs/UI_INFORMATION_INVENTORY.md` (26 HIGH OPEN).
Method: each item re-checked against the actual code (services, types, UI) before judging.
Bar, per instruction: implement only what materially affects daily factory operations, control,
traceability, or replacing Excel/manual work. Everything else → DEFER / NOT NEEDED.

## G05 — AR/AP aging without invoice breakdown

- Real factory task: the daily collections call list (AR) and the weekly payables run (AP) — both work invoice-by-invoice: which invoice, how much, how late, who to call.
- Current workaround: aging tab gives counterparty + bucket + total; the collector then opens the invoice list (searchable by number/customer, shows balance + due date per row) and reconstructs the call list manually. Workable, but the bucket total cannot be tied to documents in one place.
- Why P0 is not sufficient: P0 fixed record creation, not receivables control; the collector's core artifact (the per-invoice overdue list) still has to be assembled by hand every day.
- Missing data/workflow: AR side is cheaper than the audit assumed — `CustomerInvoiceService.getDunningCandidates()` already returns invoice-level overdue rows (id, number, customer, due, days, balance, currency, level). AP side has no equivalent finder (AP aging aggregates server-side).
- Smallest ERP solution: AR buckets reuse the dunning finder for invoice rows; AP gets a mirror overdue-AP finder (same shape); rows link to the existing invoice lists (no detail routes exist — list-level links only).
- Excel/paper dependency if left unresolved: the parallel Excel overdue list survives; auditors cannot tie an aging total to documents in one screen.
- Dependencies and risk: service (one read finder for AP; AR reuses existing) + UI rows. Low risk — read-only, no payload/workflow change. Verified: `getArAging`/`getApAging` aggregate server-side, so this cannot be done display-only.
- Classification: **IMPLEMENT NOW**.

## G06 — Customer credit exposure totals on sales orders

- Real factory task: deciding to ship/deliver to a customer near their limit.
- Current workaround: the SO shows limit-vs-this-order only. Worse than the audit knew, and better: `assertWithinCreditLimit` is enforced server-side at invoice post (`CustomerInvoiceService.ts:298`) and SO confirm (`SalesService.ts:431`) — but NOT on delivery creation (only three call sites exist, none in the delivery path). So the hard block exists at confirm/post, while goods can still ship via delivery, and the user only discovers the block as an error toast.
- Why P0 is not sufficient: P0 covered record creation; this is the money gate around it.
- Missing data/workflow: decision-time visibility — `getCustomerExposure(customerId)` already exists (line 567), so this is UI wiring, not new math. Separately, the delivery path has no credit assert at all (flagged risk, not silently changed here).
- Smallest ERP solution: exposure figure + over-limit badge on the SO table/dialog fed by the existing finder; document the delivery-path gap as a follow-up control decision (adding the assert there is a workflow change for the business to approve).
- Excel/paper dependency if left unresolved: credit control stays gut-feel plus error-driven; no Excel strictly forced, but over-limit goods can physically ship — that is money, not polish.
- Dependencies and risk: UI only for visibility (finder exists) — very low risk. Delivery-path assert would be service/workflow — needs explicit approval, excluded from the small solution.
- Classification: **IMPLEMENT NOW**.

## G07 — BOM archive usage check (+ reason)

- Real factory task: retiring a BOM revision without breaking open production orders issuing against it.
- Current workaround: none. Verified in code: `archiveBom` (`ProductionService.ts:647`) flips status with only an already-archived guard — no open-order check, no reason recorded. An operator can silently archive a live BOM today.
- Why P0 is not sufficient: P0 fixed creation flows; this is breakage prevention on a destructive action.
- Missing data/workflow: read-only open-orders-by-BOM count in the confirm dialog (no such finder exists — only by status/product/list — so one read finder or client-side filter of open orders); optional reason needs a payload change.
- Smallest ERP solution: usage-count line in the archive confirm from a read finder; reason field only if the service accepts it — the count alone already prevents most accidents, ship that first.
- Excel/paper dependency if left unresolved: no paper alternative; the failure mode is silent production breakage discovered at issuance.
- Dependencies and risk: service (read finder) + UI; reason field = payload change (second step). Low risk — the count is display-only.
- Classification: **IMPLEMENT NOW**.

## G08 — Planned vs actual time per production stage

- Real factory task: shift efficiency reporting and operator follow-up — the paper traveler loop.
- Current workaround: none in-ERP. Verified in types: `RoutingStep` carries planned setup/run minutes, but `ProductionStage` stores only `actual*Minutes` (plus qty started/completed/scrapped, assignee, timestamps — so the detail page already shows actuals; the missing piece is strictly the planned snapshot).
- Why P0 is not sufficient: P0 got orders created, costed, and completed; order-level variance exists (`ProductionVarianceService`). Stage-level efficiency — the daily shop-floor control — is unmeasurable, so paper travelers survive.
- Missing data/workflow: snapshot of planned minutes onto stage rows at order start (service write-path addition; old stages simply show no planned baseline) + one variance column.
- Smallest ERP solution: copy planned minutes at stage creation; variance = actual − planned per stage; graceful empty state for pre-existing stages.
- Excel/paper dependency if left unresolved: paper travelers persist indefinitely for efficiency tracking.
- Dependencies and risk: service (additive write on stage creation) + UI. Medium risk — touches a write path, but additive optional fields only; backfill explicitly out of scope.
- Classification: **IMPLEMENT NOW**.

## G09 — Supplier identity in NCR receipt options

- Real factory task: filing a supplier NCR that will drive a return/debit/claim — must verify the right supplier's receipt while filing (daily quality work).
- Current workaround: pick the GR by number/date (date was added), then open the GR elsewhere to confirm the supplier. Two screens per filing, every time.
- Why P0 is not sufficient: P0 (lot capture, quotes, NCR ownership) did not touch receipt-option content; mis-filing against the wrong receipt remains easy.
- Missing data/workflow: one join — `GoodsReceipt.purchaseOrderId` → PO `supplierId` → name — as a secondary line in receipt options (verified: GR carries no supplier field itself; PO carries it).
- Smallest ERP solution: supplier secondary line in receipt options from already-loadable PO data. Nothing else.
- Excel/paper dependency if left unresolved: no Excel forced, but mis-filed NCRs poison supplier claims — a data-integrity control gap on a daily entry, cheap to close.
- Dependencies and risk: service (read join) + UI option label. Very low risk.
- Classification: **IMPLEMENT NOW**.

## G10 — Audit before/after values (field-level change history)

- Real factory task: dispute/fraud review — "who changed this invoice amount from X to Y".
- Current workaround: none. Verified in types: `AuditLog` carries `details: Record<string, unknown>` plus actor/resource/time/IP, but no before/after snapshots; the drawer already renders stored details. There is no paper alternative — without snapshots the control simply does not exist.
- Why P0 is not sufficient: P0 built the operational flows; this is the detective control over them.
- Missing data/workflow: before/after payload snapshots on audited financial writes (invoices, payments, journals first) + a diff view in the drawer.
- Smallest ERP solution: snapshot changed fields on write for financial documents only (not everything), diff view in the existing drawer; deep record links stay list-level.
- Excel/paper dependency if left unresolved: forensic questions stay unanswerable anywhere — not an Excel problem, an absent control.
- Dependencies and risk: service (additive payload on audited writes) + UI. Medium risk — touches audited write paths, but additive and scoped to three document families first.
- Classification: **IMPLEMENT NOW** (control/traceability prong — detective, so ordered last).

## Final implementation order

1. **G06 — credit exposure visibility.** Smallest effort (finder exists), prevents real money loss through the unguarded delivery path; surfaces the delivery-assert decision for the business.
2. **G07 — BOM archive usage check.** Tiny (read-only count), closes a verified silent-breakage hole (`archiveBom` has no guard today).
3. **G05 — aging invoice breakdown.** Daily collections workflow; AR reuses the existing dunning finder, AP needs one mirror finder.
4. **G09 — NCR receipt supplier line.** Tiny (one join), removes the main mis-filing risk on a daily entry.
5. **G08 — stage planned-time snapshot.** Moderate (write-path addition); kills the paper traveler loop.
6. **G10 — audit before/after snapshots.** Moderate (audited-write payloads + diff view); detective control, rarest use — last.

Nothing is deferred and nothing is dropped: all six clear the bar (daily operations: G05, G08, G09; control: G06, G07, G10; traceability: G10; Excel/paper replacement: G05, G08). The two NOT-NEEDED items from the earlier review (G24 PO warehouse, G25 order warehouse) stay deferred — re-checked, still no consumer for either field. P1 implementation would move the inventory to C0 / H20 / M63 / L49 (the 20 remaining HIGH are all P2-or-deferred scope plus schema-blocked residuals).

## Implementation log (2026-09-17 — all six implemented in order, gates green)

- **G06:** `createDelivery` asserts via `assertWithinCreditLimit(order.customerId, order.total, { excludeOrderId })` after lifecycle guards, with audited `CREDIT_OVERRIDE` (avoids deadlocked override-confirmed orders); confirm/post paths untouched. `useCustomerExposure` hook shares the CustomersPage cache key; exposure line + over-limit badge on SO table/dialog; Arabic wrap of the limit error at the SO call site. +4 tests. Note: delivery creation exists only in SalesOrdersPage — no second call site.
- **G07:** open = pending/approved/processing/**partially_completed** (verified live in complete/short-close/cancel paths); read-only `getOpenOrdersByBom`; `archiveBom` throws naming BOM + count + numbers; dialog shows count/numbers with safe/warning/loading states. +2 tests (blocked-commits-nothing incl. no ARCHIVED audit; cancelled-only reference still archives).
- **G05:** new read-only `getArAgingDetail`/`getApAgingDetail` (same filters/formula/bands as the aggregations, reconcile-by-construction) + report pass-throughs + hooks + shared expandable detail table; aggregation and exports untouched; AP mirror instead of dunning-reuse (dunning collapses 61–90/90+ and joins notices). +6 tests incl. per-counterparty-per-bucket and grand-total reconcile.
- **G09:** pure helper `ncrReceiptOptions.ts` (GR→PO→supplier join, `—` fallback, supplier in secondary + keywords) wired into create-dialog options; no type/payload changes. +7 tests.
- **G08:** optional planned minutes on stage types; snapshot at stage creation inside `createProductionOrder` (`startProduction` creates nothing — verified); pure null-safe `computeStageTimeVariance`; detail columns; routing-edit-after-start immunity proven. +3 tests.
- **G10:** `details.before/after` (changed-fields maps; per-invoice sub-maps on payment paths) on shipped financial audits only; same action names, additive keys; drawer diff renders changed fields + invoice sections + legacy whole-doc `before`. +13 lib, +3 journal, +1 each in five extended suites; pre-existing audit suites unweakened.
- Gates: `tsc --noEmit` clean, `eslint` clean on all touched files, full `vitest` green, `npm run build` success (see inventory re-audit log). Inventory: 6 P1 rows → FIXED (C0 / H16 / M63 / L49). The 16 remaining HIGH are P2 scope (13), deferred (2: G24/G25), and the NCR-create customer-picker/reporter payload items plus quote-commercial/stock and dashboard-identity residuals explicitly out of approved P1 scope.
