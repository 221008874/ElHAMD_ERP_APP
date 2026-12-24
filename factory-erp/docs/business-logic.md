# El-Hamd ERP — Business Logic & Features

*Business logic, workflows, and state-machine reference across all modules.*

> **Source of truth:** verified against `src/` as of 2026-08-01. Line references point at `src/services/*.ts`.

## Table of Contents

1. Architecture Overview
2. Authentication & RBAC
3. Data Layer & Transaction Infrastructure
4. Master Data Module
5. Inventory Module
6. Procurement Module
7. Production & MRP
8. Quality Module
9. Assets & Maintenance Module
10. Sales Module
11. Reports, Documents, Admin, Settings
12. HR & Payroll Module
13. Dashboard & Analytics
14. Cross-Cutting Business Rules Summary
15. Known Issues & Data Quirks

---

## 1. Architecture Overview

**Stack** (`package.json`): React **19** + TypeScript ~6 + Vite 8, Firebase (Auth, Firestore), Zustand 5, TanStack React Query 5, TanStack Table, Tailwind **v4** (`@tailwindcss/vite`), react-router-dom **v7**, react-hook-form + zod (form schemas), framer-motion (motion primitives), lucide-react (icons), date-fns. No charting library — "reports" are tables + CSV (see §11). Tests: Vitest 4 + `@firebase/rules-unit-testing` + Playwright.

Single-page app, Arabic-first RTL UI (`src/i18n/ar.ts` + `useTranslation`), deployed on Vercel against Firebase project `elhamd-erp-b755a`.

**App shell** (`src/app/`): `createBrowserRouter` with two layouts — `AuthLayout` (login) and `AppLayout` (protected). Every functional route is wrapped in `ProtectedRoute` with a permission guard (`src/app/routes/index.tsx:75-81`). All pages are lazy-loaded and animated with `PageTransition`.

**Modules (11):** master-data, inventory, procurement, production, quality, assets, sales, reports, documents, admin, settings. Each is a self-contained folder with `pages/`, `hooks/`, and sometimes `components/`, `services/`, `schemas/`, `stores/`.

**Data flow:** UI hooks (React Query) → module services → `BaseService` (Firestore CRUD) or domain services that wrap `runBusinessTransaction`/`runBusinessBatch` → atomic writes + audit trail.

---

## 2. Authentication & RBAC

**Auth flow** (`src/stores/authStore.ts`, `src/services/AuthService.ts`):
- Login via Firebase `signInWithEmailAndPassword`; on success the store loads the user doc (`users/<uid>`) and their role doc (`roles/<roleId>`).
- `auth.onAuthStateChanged` drives session restore; the `owner` role bypasses all checks.
- `hasPermission` / `hasAnyPermission` / `hasAllPermissions` selectors power UI gating (menu items, buttons, routes).
- Password reset and re-authenticated password change, with friendly Arabic error mapping (weak password, wrong current password, recent-login requirement).

**`AuthorizationService`** (`src/services/AuthorizationService.ts`) — server-side-equivalent enforcement in the client:
- Resolves the auth context from the Firebase ID token claims (`roleId`) and the `roles` collection.
- `owner` role → `ALL_PERMISSIONS` (full bypass).
- Permission cache with 60s TTL, invalidated on token refresh (`onIdTokenChanged`).
- Guards: `requirePermission`, `requireAnyPermission`, `requireAllPermissions` — all throw `AuthorizationError`.

**Permission model** (`src/types/firebase/roles.ts`) — 45 fine-grained permissions grouped by domain: users, roles, products, categories, suppliers, customers, warehouses, locations, inventory (+ `inventory:transfer`), procurement (+ `:approve`), production (+ `:approve`), quality, assets, sales (+ `:approve`), reports (+ `:export`), `audit:read`, settings, documents.

> **Segregation of duty:** approve permissions are separate from write permissions, so approvers can't approve their own requests.
>
> **Approval permissions:** `procurement:approve`, `production:approve`, and `sales:approve` are all enforced — in the service layer (`requirePermission`) and in `firestore.rules` (`hasPerm`). `sales:approve` gates `SalesService.confirmSalesOrder` (pending → approved).

---

## 3. Data Layer & Transaction Infrastructure

**`BaseService`** (`src/services/BaseService.ts`) — generic CRUD over any collection:
- `getById`, `getAll`, `query` (constraints + orderBy + limit), `queryPaginated` (cursor-based keyset pagination using `startAfter` + a take+1 trick to detect `hasMore`).
- `create` / `update` / `delete` with server timestamps + `createdBy`; `softDelete` (sets `deletedAt`). Note: the plain CRUD methods are **not** audit-logged; audited variants exist (`createWithAudit`, `updateWithAudit` with before/after snapshot, `deleteWithAudit`).
- `count` used heavily for dashboard KPI cards.

**Transactional core** (`src/services/TransactionContext.ts`) — the heart of data integrity:
- `runBusinessTransaction`: Firestore `runTransaction` + automatic atomic audit logging — writes the operation's audit entries in the same transaction, so a failure writes nothing.
- `runBusinessBatch`: `writeBatch` (writes only, no reads — a documented constraint; services pre-read stock levels before calling).
- Both resolve the auth context automatically, expose `ctx.userId` / `ctx.userEmail`, and wrap errors in `TransactionError`.
- Used consistently across procurement, inventory, production, quality, assets, sales.

**Audit trail:** every state-changing *workflow* operation writes an entry to `audit_logs` with `{action, resource, resourceId, userId, userEmail, details, timestamp}`. Actions are semantic (e.g. `PO_APPROVED`, `GOODS_RECEIPT_POSTED`, `PRODUCTION_COMPLETED`, `TRANSFER_COMPLETED`). `AuditService` (`src/services/AuditService.ts`) queries by resource, user, or recent activity.

**Collections** (`src/constants/collections.ts`) — 42 collections:
- Users/roles, products, master data
- Inventory: `stock_levels`, `stock_movements`, `stock_transfers`, `stock_lots`, `serial_numbers`, warehouse zones/bins
- Production: `boms`, `work_centers`, `routings`, `stages`, `mrp_runs` / `results` / `planned_orders`, `production_orders`
- Quality: inspections, `ncrs`, `capas`, metrics
- Assets: assets, maintenance plans/work orders, spare parts + usage
- Procurement: requisitions, orders, goods receipts
- Sales: quotations, sales orders, deliveries
- Documents, `audit_logs`, notifications

---

## 4. Master Data Module

Thin CRUD services (`CategoriesService`, `ProductsService`, `SuppliersService`, `CustomersService`, `WarehousesService`, `LocationsService`) extending `BaseEntityService`, exposed via list/detail pages.

- Suppliers/Customers carry `isActive` toggles, consumed by the procurement and sales flows.
- Products underpin every other module (inventory levels, BOMs, MRP, sales items, lots/serials).
- Warehouses + Locations + `WarehouseLayout` define the storage hierarchy; `warehouse_zones` / `warehouse_bins` feed the warehouse-layout visualization.
- Routes gate each page with its `*:read` permission (`routes/index.tsx:112-120`).

---

## 5. Inventory Module — the core domain engine

`src/services/InventoryService.ts` + `InventoryTransactionService.ts` + `LotService.ts` + `SerialNumberService.ts`

**Stock levels** are per `(productId, warehouseId)` pairs:
- `resolveStockLevelId` finds an existing level or pre-generates a doc ID (`InventoryTransactionService.ts:12`).
- `ensureAndUpdateStock` — atomic upsert: creates the level (`quantity = delta`, `reserved = 0`) or increments `quantity` / `availableQuantity` inside the transaction (`InventoryTransactionService.ts:30`).
- `updateStockQuantity` (direct delta, transactional but **not audit-logged**), `getLowStock` (`quantity ≤ minimumStockLevel`), `getNegativeStock`, `getStockSummary` → `{totalProducts, totalItems, lowStockCount, negativeStockCount}`.

**Stock movements** — an append-only ledger. Every quantity change records a `stock_movements` doc with `movementType`, `referenceType` / `referenceId` (traceability back to the source document), `notes`, `createdBy`. Movement types include `in` / `out` / `adjustment` / `transfer_in` / `transfer_out`.

**Stock transfers** (`draft` → `approved` → `completed`, or `cancelled`):
- `createTransfer` (status `draft`, permission `inventory:transfer`) → `approveTransfer` (draft only) → `completeTransfer`: an atomic two-sided ledger update — validates source quantity, decrements the source level, increments the destination level (`ensureAndUpdateStock`), and writes both a `transfer_out` (source warehouse) and `transfer_in` (destination warehouse) movement inside one transaction (`InventoryService.ts:239-296`).
- **Adjustments** (`createAdjustment`): corrects a level to an absolute `newQuantity`, computes the delta, and writes an `adjustment` movement with the reason — a cycle-count correction with full audit.

**Lot tracking** (`LotService.ts`):
- Lots carry `quantity`, `reservedQuantity`, `availableQuantity`, `expiryDate`, `status` (`active` / `quarantine` / `expired`), `qualityStatus` (`pending` / `passed` / `failed`).
- FEFO-friendly: `getLotsByProduct` orders by `expiryDate`; `getExpiringLots(daysAhead)` alerts on near-expiry.
- Reservation lifecycle: `reserveLotQuantity` (reduces available, blocks oversell) / `releaseLotQuantity` (reverses) / `updateLotQuantity` (checks `quantity - reserved ≥ 0`) — audited via `updateWithAudit`.
- `quarantineLot` flips status and quality status with a reason, tying into the quality module.
- `createLot` itself is plain CRUD (not audited).

**Serial number tracking** (`SerialNumberService.ts`):
- States: `in_stock` → `shipped` / `returned` / `scrapped`, plus `currentOrderId` / `currentShipmentId` binding.
- `scanSerialNumber` — a barcode scan lookup that records `lastScannedAt` (warehouse receiving/shipping UX).
- `getAvailableSerialNumbers` requires `in_stock` **and** `qualityStatus=passed` (only QC-cleared units are sellable).
- `bulkCreateSerialNumbers` dedupes on the serial value.

> **Atomic helpers:** `createLotMovement` and `receiveLot` run in a single Firestore transaction that also writes the audit entry, so the lot/movement and stock-level updates are atomic.

---

## 6. Procurement Module — requisition → PO → goods receipt

`src/services/ProcurementService.ts` — a complete 3-stage workflow with strict state guards.

**Requisitions:** `draft` → `submitted` → `approved` / `rejected` → (`cancelled`)
- Create (PR number `PR-<ts>`), `submitRequisition` (draft only), `approveRequisition` / `rejectRequisition` — require `procurement:approve` and cannot act on your own requisition (`ProcurementService.ts:175-178, :207-210`), `cancelRequisition` (draft/submitted only).
- Approvals stamp `approvedBy` / `approvedAt`; rejections stamp `rejectedBy` / `rejectedAt` / `rejectionReason`.

**Purchase Orders:** `draft` → `approved` → `sent` → `completed` / `partially_received` (or `cancelled`)
- `createPurchaseOrder` or `createPurchaseOrderFromRequisition` (only from an approved requisition; items and subtotals are copied over — `ProcurementService.ts:290-342`).
- `approvePurchaseOrder` (draft only, `procurement:approve`, can't approve own), `sendPurchaseOrder` (approved only, stamps `sentAt`), `cancelPurchaseOrder` (blocks completed/cancelled).

**Goods Receipts:** `draft` → `posted` (or `cancelled`; posted is final)
- `createGoodsReceipt` requires the PO be `sent` / `partially_received`. `postGoodsReceipt`:
  - Atomically increases stock via `ensureAndUpdateStock` per line and writes `in` movements referencing the PO (`:477-494`).
  - **PO auto-closure logic:** aggregates received vs. ordered quantity per product — if every line is fully received the PO moves to `completed`, otherwise `partially_received` (`:496-509`).

> **Quirk:** the procurement dashboard's `openRequisitions` and `pendingApprovals` both count `status == 'submitted'` — they are always equal (`:118-119`).

---

## 7. Production & MRP

**BOMs** (`ProductionService.ts`): `draft` → `active` → `archived`
- `activateBom` enforces one active BOM per product — checks for an existing active BOM and blocks with a message to archive it first (`:282-293`).
- Items carry `quantity`, `unit`, `unitCost`, `wastePercentage`.

### Cost authority — `BomItem.unitCost` is the formula's cost, full stop

**The rule:** `unitCost` is the approved formula cost. It is the SINGLE source for the BOM total, the BOM cost sheet, and production material issue. `Product.costPrice` **never** re-prices a BOM or a production order. An explicit `unitCost: 0` is a real declared cost (a free or internally-supplied component) and is never replaced.

`Product.costPrice` may *assist* when authoring a BOM — `BomForm` pre-fills a new line's cost from it — but that is only a starting suggestion. Nothing re-reads it at costing time.

**Why this matters.** The previous policy preferred `Product.costPrice` and fell back to the BOM snapshot, so a later edit to any component's product master silently re-priced production whose formula had not changed. Real cases from the factory's own data:

| Component | BOM (`unitCost`) | Product master | Booked (before) | Booked (now) |
|---|---|---|---|---|
| PGPR | 550 | 250 | 250 | **550** |
| Cocoa | 490 | 510 | 510 | **490** |
| Glycerin | 0 (declared free) | 250 | 250 | **0** |

None of those were BOM edits, so none appeared anywhere a user could see or approve — the cost simply moved under an unchanged formula. The display side was always correct; the divergence was at ledger posting.

**Enforcement points:**
- `MaterialCostingService.computeMaterialCost` — unit cost is `item.unitCost`; it reads no product documents at all. `costSource` is always `'bom_snapshot'` (`'product'` remains in the union only so historical breakdowns still deserialize truthfully).
- `MrpService.runMrp` — shortage cost from the same BOM snapshot.
- `bomCostSheet` / `BomCostSheetDialog` — the sheet the factory reads; already snapshot-based, and now provably agrees with the ledger.

**Production orders freeze their own basis.** A `ProductionOrder` carries `bomSnapshot` (BOM identity, version, full items incl. each `unitCost`, total, timestamp), written in `createProductionOrder` alongside the existing routing snapshot — one write site, not a second one at approval. `bomId` alone was never sufficient: the BOM document is mutable in place (`BomRevisionService.approveRevision` overwrites `items`/`totalCost`), so an order storing only the id was re-priced by any later revision.

`firestore.rules` makes the snapshot write-once: an existing snapshot is never overwritten, terminal orders cannot acquire one, and the one-time migration branch is restricted to `hasOnly(['bomSnapshot','updatedAt'])` so it cannot smuggle other changes.

**Migration, not reconstruction.** `scripts/backfill-production-order-bom-snapshots.ts` attaches a snapshot to `pending`/`approved`/`processing`/`partially_completed` orders only, copying the CURRENT BOM. Completed and cancelled orders are untouched — their material issue is already posted. The true historical figures are unrecoverable (no order ever recorded them), so this establishes a stable basis once rather than restoring what was true at raise time.

**Production Orders:** `pending` → `approved` → `processing` → `completed` (or `cancelled`)
- `createProductionOrder` (auto `PO-<ts>` number, `pending`, **writes `bomSnapshot`**), `approveProductionOrder` (`production:approve`, cannot approve own order, pending only), `startProduction` (approved only → `processing`), `cancelProductionOrder` (blocks completed/cancelled).

**Completion** — the most sophisticated business operation (`completeProduction`, `:162-266`):
1. Resolves the BOM ONCE via `resolveOrderCostBasis` — the order's frozen `bomSnapshot`, falling back to the live BOM only for pre-migration orders — and uses that same basis for BOTH the quantities consumed here and the cost booked by `MaterialCostingService`. They must agree: consuming stock per one recipe while charging another would look like a real production loss and would be invisible without a line-by-line diff.
2. Pre-fetches stock-level IDs for every consumed component plus the finished product.
3. Inside one transaction: validates each component has sufficient stock, decrements component stock levels, writes `out` movements (`referenceType: production_order`), increments the finished-product level (`ensureAndUpdateStock`), writes an `in` movement, and completes the order — all-or-nothing, with rich audit metadata including the material consumption breakdown.

**MRP engine** (`src/services/MrpService.ts`) — full material requirements planning:
- `runMrp`: creates a run record (`running`), pulls open production orders (`pending` + `processing`), explodes BOMs to aggregate gross component demand per product (with the waste multiplier), sums available/reserved stock across warehouses, and computes `net requirement = gross − available + reserved`.
- Generates per-component `mrp_results` with `shortageCost = netReq × unitCost`, `suggestedOrderQuantity = ceil(netReq × 1.1)` (a 10% safety buffer), a lead time (default 14 days), and due/release dates.
- Aggregates `mrp_planned_orders` (`pending`), batch-writes everything, and marks the run `completed` with a summary; on failure the run is marked `failed` with the error.
- **Planned order lifecycle:** approve/cancel, and `convertToRequisition` — generates a purchase requisition (requester "MRP System", department "Production", notes referencing the planned order) and marks the order `converted_to_pr` with the PR number (`:381-444`). Requires `procurement:write`.

---

## 8. Quality Module

`src/services/QualityService.ts` — three interlinked workstreams.

**Inspections:** `scheduled` → `in_progress` → `completed` / `cancelled`. Stores pass/fail/hold quantities plus per-check results; auto inspection number `QI-YYYYMMDD-###`.

**NCRs (Non-Conformance Reports):** status machine is `open | investigating | containment | corrective_action | verified | closed | cancelled`.
- `createNcr` (severity, source, affected quantity), `investigateNcr` (root cause + category → `investigating`), `dispositionNcr` (disposition, by, date, notes — records the decision **without** changing status), `updateNcrStatus` (allows any jump between the statuses above), `closeNcr` (optional `actualCost`).
- CAPAs optionally link back to their source NCR (`Capa.ncrId`/`capaNumber`); the NCR side keeps **no** stored back-pointer — the CAPA document is the single source of the link.

**CAPAs (Corrective & Preventive Actions):**
- Status set: `open | investigating | action_planned | implementing | verifying | effective | closed`.
- `createCapa` with an action plan (each action `pending` → `completed` with notes/date).
- `completeCapaAction` auto-advances the CAPA to `verifying` once all actions are complete (`:334-336`).
- `verifyCapa`: an effective verification closes the loop (`effective`); a failed verification returns the CAPA to `open` (`:357`).
- Closing/effectiveness transitions auto-stamp `completedDate`.

**Quality KPIs** (`getDashboardSummary`): open NCRs/CAPAs, overdue CAPAs (`targetDate < now`), scheduled/pending inspections, **first-pass yield** from the last 100 completed inspections (`passed / completed`), critical open NCRs, and a 6-month NCR trend bucketed by reported month (`reportedDate`).

---

## 9. Assets & Maintenance Module

`src/services/AssetService.ts` (+ `MaintenanceService`)

- **Assets:** status machine `active | inactive | maintenance | breakdown | retired`; categories equipment/tooling/vehicle/it/facility/other; criticality (default 3), `operatingHours` (incremented), purchase/warranty dates, book value / useful life. Entering `maintenance` stamps `lastPreventiveMaintenance`.
- **Spare parts:** stock tracked via `stockQuantity` / `minimumStock`; `deductSparePartStock` and `recordSparePartUsage` (records a usage doc and atomically deducts, floored at `Math.max(0, ...)`). Low-stock and asset-compatibility filters; `getLowStockSpareParts`.
- **Maintenance:** preventive **plans** (auto-number `MP-...`, task list, `workOrdersGenerated` counter) and maintenance **work orders**:
  - Work order machine: `scheduled` → `in_progress` → `completed` (or `cancelled`); `generateWorkOrder(planId)` instantiates a WO from a plan's tasks.
  - `completeWorkOrder` stamps `completedDate`, `actualCost`, `downtimeHours`, `partsUsed`, and updates the asset's `lastPreventiveMaintenance` (preventive) or `lastCorrectiveMaintenance` (corrective).
  - `getMetrics` (`MaintenanceService.ts:316-350`) computes `overdueWorkOrders`, `availability`, plus `mtbf`, `mttr`, `monthlyCost`, `preventiveRatio`.
  - **Quirks:** `totalAssets`/`activeAssets`/`assetsInMaintenance`/`assetsDown` come from the **assets** collection (`active`/`maintenance`/`breakdown`); MTBF is a rough estimate (`totalDowntime/count × 8`); availability defaults to **100%** when there are no corrective orders (see §14).

---

## 10. Sales Module

`src/services/SalesService.ts`

- **Quotations:** `draft` status, auto `QTE-<ts>` number, `validUntil` date.
- **`convertToOrder`** (the interesting one): creates the sales order (`SO-<ts>`, `pending`, `orderedBy`) and flips the source quotation to `approved` in one batch (`:75-103`).
- **`confirmSalesOrder`** (`:125-172`): the approval step — `pending` → `approved`, reserves stock per line via `InventoryTransactionService.reserveStock`, records `approvedBy`. Requires `sales:approve` (not just `sales:write`); mirrors `procurement:approve` / `production:approve`.
- **`cancelSalesOrder`** (`:174-224`): `pending|approved` → `cancelled`, releases reserved stock if approved. Requires `sales:write`.
- **Deliveries:** `pending` → `completed` — `completeDelivery` validates stock per line, decrements stock levels, writes `out` movements (`referenceType: delivery`), and auto-completes the linked sales order if it's `pending` or `approved` (`:226-300`).

> **Approval workflow:** the sales order lifecycle is `pending` → `approved` (confirm, reserves stock) → `completed` (delivery completion). `sales:approve` gates the confirm step at both the service layer and `firestore.rules`.

---

## 11. Reports, Documents, Admin, Settings

- **Reports** (`src/modules/reports/pages/ReportsPage.tsx`): gated by `reports:read`; **five tabs** — overview / stock / production / quality / procurement. Overview is KPI cards from `useFactoryKpis`; each data tab is a plain HTML table (capped at 50–100 on-screen rows) with a **CSV export** button using `exportToCsv` (`src/lib/exportCsv.ts`, BOM-prefixed UTF-8, RFC-4180-style quoting). No charting library.
- **Documents** (`DocumentService` + `modules/documents`: pages, hooks, schemas, `documentStore`): upload/list/preview widgets, `documents:read` / `documents:write`.
- **Admin/Users** (`UsersPage`, `RolesService`): user and role management — the users page drives the RBAC model described in §2.
- **Settings:** profile update and password change.
- **Notifications** (`NotificationService`, singleton): per-user notifications, unread count, mark read/all.

---

## 12. HR & Payroll Module

Gated on `hr:read` / `hr:write` / `hr:approve` — a two-authority split mirroring
`procurement:write` vs `procurement:approve`: `hr:write` prepares, `hr:approve`
releases the money. `admin-role` and `manager-role` hold all three,
`viewer-role` holds `hr:read` only, and the four operational roles hold none.

### Employees (`/hr/employees`, `EmployeesService`)

- **Every employee has a login account.** `userId` is required and validated
  against a live, non-deleted `users` document *inside the writing transaction*,
  and it is immutable afterwards — re-pointing it would move payroll history onto
  a different identity.
- **Salary components, not a single number:** `basic` + `housingAllowance` +
  `transportAllowance` + `otherAllowances`, summed by `monthlyGross()`.
- **Status drives payroll eligibility:** `active` and `on_leave` are payable;
  `inactive` and `terminated` are not. `terminated` requires an `endDate`.
- **Terminate, don't delete.** Soft delete is refused while the employee is still
  employed; `allow delete: if false` in the rules.
- **No statutory rates on the employee record.** Social-insurance percentages are
  company-and-jurisdiction policy, so they live in accounting settings.

### Attendance (`/hr/attendance`, `AttendanceService`)

- **One document per employee-day**, id `<employeeId>_<YYYY-MM-DD>` in **local**
  time. Re-entering a day corrects the existing record (flagged `corrected`)
  rather than creating a second conflicting row.
- **Statuses:** `present | absent | leave | holiday`. Leave and holiday are *not*
  absences — whether a day costs the employee pay is payroll's decision.
- **A day is committed in chunks of 20**, not one transaction: a commit is capped
  at 1000 rule expressions and a full factory's day sheet exceeds that. A partial
  failure leaves a partially-recorded day, and `written`/`corrected` report what
  landed; re-saving is safe because every write is an upsert.
- **Absence is read, never assumed.** An employee with no attendance record is
  paid in full — this module records facts and does not invent them.

### Payroll runs (`/hr/payroll`, `PayrollService`)

- **Lifecycle:** `draft` → `approved`, terminal. A correction is not an edit:
  once approved, `payslips`/`totals`/`payDate` are frozen in the rules so the
  detail cannot drift from the posted entry. The posted entry must be reversed in
  accounting and an adjustment prepared; approval also takes a transactional
  period claim, so a second approved run for the same period is refused.
- **Payslips are embedded in the run document** (the opposite of attendance's
  chunking) because a run is one indivisible accounting fact. `assertPayslipsFit`
  refuses near Firestore's 1 MiB limit rather than silently truncating.
- **Absence deduction uses the BASIC daily rate, not gross** — an allowance is not
  earned per day worked, so a gross-based rate would over-charge absence.
- **`netPay` floors at 0** even with hostile input (negative allowance, >100% rate,
  negative addition), because a negative net would post as a *credit on salary
  expense*.
- **Rates come from settings, never hardcoded.** Unset rates mean no contribution
  is deducted, which is honest, rather than a guessed statutory percentage.
- **`approveRun` is one transaction**: payslips + journal entry + account balances
  + status + audit commit together, via `resolveEntry` (never `emit` — that posts
  in a *different* transaction). Ordering is `requireOpenPeriodInTxn` →
  `upsertBalances` as the last read → writes, satisfying read-before-write.

### The payroll journal entry

```
Dr  payroll expense        gross (net + employee contribution)
Dr  employee benefits      employer share        [line omitted if no rate]
    Cr  payroll payable    net + employee contribution
```

The employee contribution **credits the payable, not an expense**: withheld money
was never company cost, it is held for the employee. Only the *employer* share is
additional cost, so only that line is debited to an expense. Accounts are
configured in Accounting Settings (`5300` / `2130` are the seeded fits) rather
than hardcoded, and approval refuses — loudly — when they are unset.

Settlement is a second, explicit entry on the same run: `Dr payroll payable /
Cr cash (or bank)` for the payable amount approval booked. It is one transaction
with the run's `paidAt`/`paymentEntryId` and is refused twice, or when the payroll
entry has been reversed.

---

## 13. Dashboard & Analytics

`src/services/AnalyticsService.ts` orchestrates all module dashboards into one `FactoryKpis` payload — `{inventory, procurement, production, quality, maintenance, mrp, generatedAt}` — via parallel calls (`getFactoryKpis`, `src/services/AnalyticsService.ts:28-54`).

`DashboardPage` (`src/app/pages/DashboardPage.tsx`) renders **12 KPI cards** (total products, total items, low/negative stock, processing/pending production orders, open requisitions, open NCRs, overdue CAPAs, overdue work orders, availability %, MRP planned items) plus permission-filtered module links. The dashboard is Arabic-first, with RTL cards and `ar-EG` timestamps.

---

## 14. Cross-Cutting Business Rules Summary

- **Workflow operations are transactional + audited** — procurement, production, quality, asset, sales and payroll state changes run in `runBusinessTransaction`/`runBusinessBatch` with semantic audit entries; atomic, no partial state.
- **Strict state machines** — every transition validates the current status (e.g. only `approved` POs can be sent; only `sent` POs can receive goods). *Exceptions:* NCR status updates and quality `startInspection` do not validate prior state.
- **Segregation of duty** — approvers cannot approve or reject their own requisitions, POs, or production orders. Payroll splits the same way: `hr:write` prepares a run, `hr:approve` releases it.
- **Authorization enforced at the service layer** (`requirePermission`), not just the UI — defense in depth.
- **Traceable inventory** — every quantity change is a ledger entry linked back to its source document (`referenceType` / `referenceId`).
- **Waste-aware BOM consumption** and MRP safety-stock buffering (1.1×).
- **PO/order auto-closure** — goods receipts and deliveries automatically advance their parent documents based on aggregated quantities.
- **Quality gates feed inventory** — only `qualityStatus=passed` serial numbers are sellable/available; lots can be quarantined.
- **Not everything is audited** — generic `BaseService` CRUD and low-level inventory helpers (`updateStockQuantity`, `createLot`, `createSerialNumber`, `scanSerialNumber`) bypass the audit trail; `receiveLot` and `createLotMovement` do write atomic audit entries.

---

## 15. Known Issues & Data Quirks

Verified against the code; included so readers aren't misled by the design intent.

### Resolved (2026-08-01)

1. **NCR 6-month trend is always zero** — **FIXED**: `getDashboardSummary` now queries NCRs with `reportedDate >=` six months ago and buckets counts per month (`QualityService.ts`).
2. **Maintenance asset counters read work orders, not assets** — **FIXED**: `getMetrics` now derives `totalAssets`/`activeAssets`/`assetsInMaintenance`/`assetsDown` from the `assets` collection by real asset status (`active`/`maintenance`/`breakdown`); the `workOrders['getAll']` hack is gone (`MaintenanceService.ts`).
3. **Procurement dashboard duplicates a metric** — **FIXED**: `openRequisitions` now counts `draft` + `submitted`; `pendingApprovals` counts `submitted` only (`ProcurementService.ts`).
4. **`createLotMovement` is not atomic** — **FIXED**: lot quantity update + stock-movement ledger entry now run in one Firestore transaction with an atomic audit entry (`InventoryService.ts`).
5. **`receiveLot` is sequential, not batched** — **FIXED**: lot create/update + stock-level ensure/update now run in one Firestore transaction with an atomic audit entry (`InventoryService.ts`).

### Remaining

1. **`updateStockQuantity` is transactional but unaudited** — no `audit` option passed to `runBusinessTransaction` (`InventoryService.ts:44-67`).
2. **NCR transitions are not strictly enforced** — `updateNcrStatus` permits arbitrary jumps across the full status set; `dispositionNcr` records a disposition without moving status.
3. **HR: no leave management, no loans/advances, no departments master** — an employee's `department` is free text and its `costCenterId` is optional, so per-department payroll cost is only as good as that field. Leave is recorded as an *attendance status*, not a workflow with balances/accrual; there is no leave-request approval path and no loan/advance recovery from net pay. Scoped out deliberately; each would be its own aggregate, not a field on `employees`.
4. **HR: the employee list reads a single-field index** — `EmployeesService.listActive` orderBy/ranges on `fullName` alone (no `deletedAt` equality) because the `(deletedAt, fullName)` composite is not deployed. A soft-deleted row can therefore occupy a page slot. Same trade-off `cost_centers` already makes; deploying the composite would remove it.
5. **HR: attendance day writes are chunked, not atomic across the day** — a mid-day failure leaves the day partially recorded (see §12). The alternative is a write that fails outright at realistic headcount.
