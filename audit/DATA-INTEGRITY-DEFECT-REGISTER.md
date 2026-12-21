# Data Integrity & Cross-Module Validation — Defect Register

Audit date: 2026-10-08. Scope: inter-module action validation + UX derivation across
`src/services` (79 services), `src/modules` (17), `firestore.rules` (82 collections).

**Policies chosen by the owner (2026-10-08):**
1. A child document dated before its parent is a **hard block** on both save and post.
2. Future-dated documents are **blocked everywhere**.
3. Missing parent date fields are **added and backfilled from `createdAt`**.
4. The three P0 authorization holes from the dependency audit are **in scope**.

---

## Class A — Date compatibility

> Root cause: the services layer uses **no date-comparison library at all**. Every
> ordering test is hand-rolled on `.getTime()`. Across 81 service files there are
> exactly **three** cross-document date checks. 44 methods set a date field with no
> validation on it.

| ID | Defect | Location | Severity | Phase |
|---|---|---|---|---|
| A-01 | `paymentDate >= invoiceDate` — **no code exists** | `PaymentService.ts:116-131`, `:369`, `:582` | **Critical** | 2 |
| A-02 | `paymentDate` not future — no check, no `max` on input | `PaymentService.ts:142`; `PaymentsPage.tsx:620` | High | 2 |
| A-03 | `valueDate >= paymentDate` — no check | `PaymentService.ts:142-143` | Medium | 2 |
| A-04 | `clearedAt` may pre-date the payment | `PaymentService.ts:689` | Medium | 2 |
| A-05 | `dueDate` appears **0 times** in `PaymentService` — no overdue awareness | whole file | High | 2 |
| A-06 | `dueDate >= invoiceDate` accepted (both invoice services) | `InvoiceService.ts:792`; `CustomerInvoiceService.ts:376` | High | 3 |
| A-07 | `GoodsReceipt` has **no `receiptDate` field** | `goods_receipts.ts` | High | 3 |
| A-08 | `PurchaseOrder` has **no `orderDate`** (only `expectedDelivery`) | `purchase_orders.ts` | High | 3 |
| A-09 | `PurchaseRequisition` has **no date field at all** | `purchase_requisitions.ts` | High | 3 |
| A-10 | `PurchaseReturn` / `SalesReturn` have no return date (only `postedAt`) | — | High | 3 |
| A-11 | `CreditNote` has **no date field at all** | `credit_notes.ts` | High | 3 |
| A-12 | `ProductionOrder` has `startDate` but no persisted `actualStartDate` / `completionDate` | — | Medium | 3 |
| A-13 | `Bom.activateBom` writes no activation date | `ProductionService.ts:2005` | Medium | 3 |
| A-14 | `DepreciationService.calculateLines` filters `status==='active'` only — **depreciates assets bought after `runDate`** | `DepreciationService.ts:57-72` | **Critical** | 4 |
| A-15 | WO `completedDate = now` vs unvalidated future `scheduledDate` — order can invert | `MaintenanceService.ts:508`, `:794` | High | 4 |
| A-16 | `performedDate < scheduledDate` possible | `QualityService.ts:110`, `:145` | High | 4 |
| A-17 | NCR/CAPA `targetDate` never compared to the source NCR's `reportedDate` | `QualityService.ts:598`, `:730` | High | 4 |
| A-18 | `reversalDate` may precede the `entryDate` it reverses | `JournalService.ts:834` | **Critical** | 4 |
| A-19 | Manual JE `entryDate` may be future; may pre-date its `sourceDocument` | `JournalService.ts:646` | High | 4 |
| A-20 | Credit note / FX revaluation date never compared to the invoice dates | `CreditNoteService.ts:22`; `FxRevaluationService.ts:122` | High | 4 |
| A-21 | Employee hire/termination dates never bounded by the payroll period — a mid-period hire gets a **full** payslip | `EmployeesService.ts:168`; `PayrollService.ts:107` | High | 4 |
| A-22 | SO / delivery / customer-invoice date chain unvalidated | `SalesService.ts:936`, `:1038`; `CustomerInvoiceService.ts:257` | High | 4 |

### Class A — standalone correctness bugs (not ordering)

| ID | Defect | Location | Severity | Phase |
|---|---|---|---|---|
| A-23 | **`FxRateService.getRate` returns a FUTURE rate** when none is effective on/before `asOfDate` (`orderBy effectiveDate desc` → `rates[0]`) | `FxRateService.ts:24` | **Critical** | 4 |
| A-24 | **`invoice.invoiceDate instanceof Date` is always false** for a Firestore `Timestamp`, so the customer-invoice JE is dated **today**, not the invoice date | `CustomerInvoiceService.ts:533` | **Critical** | 4 |
| A-25 | `AttendanceService.assertNotFuture` is written and tested but **never called** — future attendance is recordable and payroll consumes it | `AttendanceService.ts:257`, `:91`, `:144` | High | 4 |

---

## Class B — Parent-document integrity

> Root cause: `firestore.rules` calls `exists()` **exactly once in 4,000 lines**, and every
> "schema" validator is shape-only. No rules↔service drift test exists. So a blind foreign
> key is invisible to every layer.

| ID | Defect | Location | Severity | Phase |
|---|---|---|---|---|
| B-01 | **Payroll has no period claim** — two approved runs for `2026-03` pays everyone twice and doubles the journal | `PayrollService.ts:75`, `:245` | **Critical** | 5 |
| B-02 | `postCreditNote` passes `getById` results to `upsertBalances` with **no null / `isGroup` / `allowPosting` / `isActive` check** | `CreditNoteService.ts:148` | **Critical** | 5 |
| B-03 | Same gap in `FxRevaluationService.run` | `FxRevaluationService.ts:122` | **Critical** | 5 |
| B-04 | Same gap in `postPayment` | `PaymentService.ts:375` | **Critical** | 5 |
| B-05 | Same gap in `PayrollService.approveRun` | `PayrollService.ts:362` | **Critical** | 5 |
| B-06 | `createInspection` **never reads `referenceId`** across 5 possible parent collections | `QualityService.ts:91` | **Critical** | 5 |
| B-07 | `createNcr` **never reads `goodsReceiptId`** — the join key that blocks GR posting | `QualityService.ts:529` | **Critical** | 5 |
| B-08 | `createWorkOrder` never resolves `assetId`; no "already under maintenance" check | `MaintenanceService.ts:478` | High | 5 |
| B-09 | `completeWorkOrder` client-supplied `unitCost` fallback **skips both** the stock check and the deduction | `MaintenanceService.ts:746-753` | High | 5 |
| B-10 | `createCapa` writes `ncrId`/`ncrNumber` verbatim | `QualityService.ts:707` | Medium | 5 |
| B-11 | `createTransfer` never resolves either warehouse | `InventoryService.ts:521` | Medium | 5 |
| B-12 | `createAdjustment` creates a `stock_levels` doc for a phantom product/warehouse | `InventoryService.ts:811` | Medium | 5 |
| B-13 | `createStocktake` mints lines for arbitrary `productIds` | `InventoryService.ts:1182` | Medium | 5 |
| B-14 | `createBom` never resolves `productId` | `ProductionService.ts:287` | Medium | 5 |
| B-15 | `BomRevisionService.createRevision` never reads `bomId`; promotes client-supplied `version` | `BomRevisionService.ts:16`, `:112` | Medium | 5 |
| B-16 | `ProductionStageService.createStage` blind `productionOrderId`/`routingId`/`workCenterId` | `ProductionStageService.ts:55` | Medium | 5 |
| B-17 | `InspectionPlanService.createPlan` blind `productId` and **no `AuthorizationService` call at all** | `InspectionPlanService.ts:14` | High | 5 |
| B-18 | `createGoodsReceipt` never resolves `warehouseId` (inconsistent — `createDelivery` does) | `ProcurementService.ts:1096` | Medium | 5 |
| B-19 | `SerialNumberService.assignToOrder` silently overwrites `currentOrderId`, non-atomic | `SerialNumberService.ts:212` | Medium | 5 |
| B-20 | TOCTOU: `createPurchaseOrderFromRequisition` checks parent outside the batch, re-checks **nothing** inside | `ProcurementService.ts:535-564` | High | 5 |
| B-21 | TOCTOU: `createGoodsReceipt` — same shape | `ProcurementService.ts:1097-1151` | High | 5 |
| B-22 | TOCTOU: `createDelivery` — same shape | `SalesService.ts:1048-1144` | High | 5 |
| B-23 | TOCTOU: `CustomerInvoiceService.createInvoice` — same shape | `CustomerInvoiceService.ts:293-349` | High | 5 |
| B-24 | `createPayment`'s in-batch re-read checks **existence only** — not status, not balance | `PaymentService.ts:119-130` | High | 2 |
| B-25 | No duplicate prevention: inspection per GR; open work order per asset | `QualityService.ts:91`; `MaintenanceService.ts:478` | Medium | 5 |
| B-26 | `markPaymentBounced` silently `continue`s on a missing invoice | `PaymentService.ts:728` | Low | 2 |

---

## Class C — UX derivation (re-entering data the system already has)

| ID | Defect | Location | Severity | Phase |
|---|---|---|---|---|
| C-01 | **Customer-invoice tax/discount not copied from the delivery, and the inputs are HIDDEN** — so `CustomerInvoiceService:331` tax-match guard is unsatisfiable from the UI | `CustomerInvoicesPage.tsx:242-250`, `:569`, `:588-593` | **Critical (blocking)** | 6 |
| C-02 | `StockAdjustmentsPage` opens `newQuantity` at **0** (destructive total write-off) with default reason `COUNT_CORRECTION` | `StockAdjustmentsPage.tsx:97`, `:379` | High | 6 |
| C-03 | Delivery qty defaults to **full ordered**, not remaining — a partially-delivered order is *guaranteed* to fail `assertDeliveryWithinOrdered` | `SalesOrdersPage.tsx:233` | High | 6 |
| C-04 | GR form re-picks every line that the PO already has; prior receipts not shown | `GoodsReceiptsPage.tsx:881`; `GoodsReceiptForm.tsx:189` | High | 6 |
| C-05 | PO-from-requisition picker is documented **DISPLAY ONLY** — lines re-typed by hand | `PurchaseOrderForm.tsx:29`, `:200-208` | High | 6 |
| C-06 | `AssetsPage.linkedAccountId` is **free text** ("مثال: 1210") while the chart of accounts exists | `AssetsPage.tsx:375` | High | 6 |
| C-07 | `paymentTerms` free text on both invoice pages although `paymentTermsOptions` exists | `SupplierInvoicesPage.tsx:822`; `CustomerInvoicesPage.tsx:556` | High | 6 |
| C-08 | `currency` free text on both invoice pages | `SupplierInvoicesPage.tsx:808`; `CustomerInvoicesPage.tsx:559` | Medium | 6 |
| C-09 | Inspection: product/lot/serial/qty all typed blind though already computed | `InspectionsPage.tsx:528-571` | Medium | 6 |
| C-10 | NCR: product/qty/unit/customer not derived from the picked order/GR | `NcrsPage.tsx:637-644` | Medium | 6 |
| C-11 | CAPA has **no NCR picker** at all; description/priority/assignee not derived | `CapasPage.tsx:418-435` | Medium | 6 |
| C-12 | GR checkbox list not scoped to the selected PO | `SupplierInvoicesPage.tsx:840-848` | Medium | 6 |
| C-13 | Work-order manual form re-asks 5 fields the `MaintenancePlan` already holds | `WorkOrdersPage.tsx:547-561` | Medium | 6 |
| C-14 | Stock transfer shows no on-hand quantity | `StockTransfersPage.tsx:455` | Medium | 6 |
| C-15 | Payment form: `amount`, `currency`, `exchangeRate`, `paymentDate`, `reference` all re-typed | `PaymentsPage.tsx:213-236`, `:615-623` | High | 2 |
| C-16 | Payment picker ordered `invoiceDate DESC` capped at 100 — **the most overdue invoices are the most likely to be missing** | `usePayments.ts:196-236` | High | 2 |
| C-17 | Payment picker shows balance but **not `dueDate` or overdue state** | `usePayments.ts:186-194` | High | 2 |
| C-18 | 10 forms give no `loading`/`loadError`/`emptyMessage`/`hasMore` feedback (all 4 props already exist on `SelectField`) | 10 sites | Medium | 6 |
| C-19 | Editing a draft payment is **impossible** — `PaymentsPage.tsx:288` sends `{id, data}` to `createPayment` → burns a PY number then TypeErrors | `PaymentsPage.tsx:287-291` | High | 2 |

---

## Class D — Authorization (from the dependency audit)

| ID | Defect | Location | Severity | Phase |
|---|---|---|---|---|
| D-01 | **Sales self-approval unguarded** — no service check *and* no `notSelfApprove` in rules (9 sites, none on `sales_orders`) | `SalesService.ts:849`, `:1293` | **Critical** | 7 |
| D-02 | **Credit reservations written with no permission check at all** — first check in the file is `:275`; rules accept `accounting:write` | `CustomerInvoiceService.ts:119`, `:175`; `firestore.rules:4014` | **Critical** | 7 |
| D-03 | **Master-data soft-delete has no permission check** on 6 of 8 services | `BaseEntityService.ts:223`; `ProductsService.ts:181`, `CustomersService.ts:33`, `SuppliersService.ts:62`, `WarehousesService.ts:42`, `EmployeesService.ts:242` | **Critical** | 7 |

---

## Class E — Dead code / latent traps

| ID | Item | Location | Action |
|---|---|---|---|
| E-01 | `AuthorizationService.requireAnyPermission` — 0 production callers | `AuthorizationService.ts:151` | remove or use |
| E-02 | `InvoiceService.applyPayment` / `CustomerInvoiceService.applyPayment` — 0 callers, **weaker guards than the live path**, no permission check | `InvoiceService.ts:1554`; `CustomerInvoiceService.ts:616` | delete |
| E-03 | `AccountBalanceService.carryForward` — 0 callers; `openingDebit` stays 0 forever | `AccountBalanceService.ts:173` | decide |
| E-04 | `useUpdatePayment` — 0 importers | `usePayments.ts:40-47` | wire in Phase 2 |
| E-05 | `src/schemas/productionLotSchema.ts` — 0 refs repo-wide | — | delete |
| E-06 | `src/modules/documents/schemas/documentSchema.ts` — 0 refs, duplicates `src/schemas/documentSchema.ts` | — | delete |
| E-07 | `documentRetentionClassLabel`, `isRedactedAuditField`, `readReferencePickerPage` — dead exports | — | prune |

---

## Class F — Governance (prevents recurrence)

| ID | Gap | Action | Phase |
|---|---|---|---|
| F-01 | **No rules↔service drift test.** `firestoreRulesCoverage.test.ts` proves block *presence*, not permission *agreement* | new | 1 |
| F-02 | **31 of 53 permissions have zero service-layer reference; 7 are inert in every layer** (`products:delete`, `suppliers:delete`, `customers:delete`, `maintenance:read`, `admin:read`, `admin:write`, `reports:export`) | classify or wire | 7 |
| F-03 | 27 services gate writes but have **no `:read` gate** | declare intent | 7 |
| F-04 | `usePostingGate` is wired only to the row post button, **not the create/edit dialogs** — so a hard block on *save* would surface as a raw error toast | extend + wire | 1, 2 |
| F-05 | `docs/permission-validation.md` claims 4 of 11 services gate themselves (actual: 27); `docs/FIRESTORE-RULES.md` uses a dead role vocabulary | rewrite | 7 |
| F-06 | No CI step runs `check-deployed-rules.mjs` — nothing proves production runs the committed ruleset | add | 7 |
| F-07 | 2 live import cycles, and `ProcurementService.ts:1979` falsely claims the graph is acyclic | break / correct | out of scope |
| F-08 | 20 collections have bare-permission `create`/`update`; `create-rule-inventory.mjs` is report-only | validators | 5 |

---

## Verification gates (per phase)

```
npx tsc -b                                  # stricter than `tsc --noEmit` (project refs + noUncheckedIndexedAccess)
npx eslint <touched files>
npx vitest run <target suites>
npm run build
firebase emulators:exec --project demo-factory-erp --only firestore -- npx vitest run --project emulator
```

Regression floor: the 488/122 app-wide suite and the 135/135 accounting/transaction
suite must stay green. `SecurityRules.test.ts` fails for environmental reasons if
anything listens on `127.0.0.1:8081`.

**Sequencing gate:** audit the live database for existing violations *before* enabling
any hard-block guard, or data debt becomes user-facing dead ends.