# Factory-ERP: Implementation-Verified Architecture & User Flows

> **Date**: 2026-08-20
> **Status**: Verified against source code
> **Pages**: 58 total (56 module pages + DashboardPage + NotFoundPage)

---

## 1. Architecture Overview

### Communication Pattern

The app uses a **hybrid** communication model:

| Channel | Used For | Protocol |
|---------|----------|----------|
| **Firestore Client SDK** | All CRUD reads/writes for business data (products, orders, stock, accounting, quality, assets, etc.) | `firebase/firestore` direct from browser |
| **Vercel Serverless Functions** | Admin operations only: user creation, role assignment, password management | REST endpoints under `/api/` |

**No Express server exists in the client codebase.** Services import `{ where, doc, collection, runTransaction }` from `firebase/firestore` and execute directly against Firestore.

### Data Flow

```
React Component
  → TanStack Query hook (useQuery / useMutation)
    → Service method (e.g. InventoryService.createMovement)
      → AuthorizationService.requirePermission() (client-side guard)
        → Firestore operation (direct SDK call, sometimes within runTransaction)
          → AccountingEventHandler.emit() (for financial transactions)
            → JournalService.createEntry + postEntry (auto-posted JEs)
              → AccountBalanceService.upsertBalances()
```

### Transactional Integrity

All financial-critical operations use `runBusinessTransaction()` from `TransactionContext.ts`, which wraps Firestore's `runTransaction()`. This guarantees:

- **Atomic commit**: stock level update + movement record + audit log = single atomic write
- **Optimistic concurrency**: concurrent conflicting writes cause automatic retry
- **Read-set consistency**: all reads inside the transaction see a consistent snapshot

---

## 2. Permission System

### 2.1 Permission Strings

18 resource groups × read/write/delete variants = **41 distinct permissions**.

| Domain | Read | Write | Delete | Extra |
|--------|------|-------|--------|-------|
| Users | `users:read` | `users:write` | `users:delete` | — |
| Roles | `roles:read` | `roles:write` | — | — |
| Products | `products:read` | `products:write` | `products:delete` | — |
| Categories | `categories:read` | `categories:write` | — | — |
| Suppliers | `suppliers:read` | `suppliers:write` | `suppliers:delete` | — |
| Customers | `customers:read` | `customers:write` | `customers:delete` | — |
| Warehouses | `warehouses:read` | `warehouses:write` | — | — |
| Locations | `locations:read` | `locations:write` | — | — |
| Inventory | `inventory:read` | `inventory:write` | — | `inventory:transfer` |
| Procurement | `procurement:read` | `procurement:write` | — | `procurement:approve` |
| Production | `production:read` | `production:write` | — | `production:approve` |
| Quality | `quality:read` | `quality:write` | — | — |
| Assets | `assets:read` | `assets:write` | — | — |
| Sales | `sales:read` | `sales:write` | — | `sales:approve` |
| **Accounting** | **`accounting:read`** | **`accounting:write`** | — | **`accounting:post`** |
| Reports | `reports:read` | — | — | `reports:export` |
| Audit | `audit:read` | — | — | — |
| Settings | `settings:read` | `settings:write` | — | — |
| Documents | `documents:read` | `documents:write` | — | — |

### 2.2 Accounting Permissions (Corrected)

The accounting domain has **3 dedicated permissions** — not just `accounting:write`:

| Permission | Used For |
|-----------|---------|
| `accounting:read` | Route guard for `/accounting/*` parent route, sidebar visibility for all accounting sub-items |
| `accounting:write` | Create/edit chart of accounts, create journal entries, create/update fiscal periods, post customer/supplier invoices, post depreciation |
| `accounting:post` | Finalize journal entries (draft→posted), reverse posted entries, close/lock fiscal periods |

**Cross-domain permissions used by accounting pages:**

| Permission | Accounting Page |
|-----------|----------------|
| `procurement:write` | Supplier Invoices, Payments (payable direction) |
| `procurement:read` | Supplier Invoices (sidebar/route visibility) |
| `sales:write` | Customer Invoices, Payments (receivable direction) |
| `assets:write` | DepreciationService.calculateDepreciation |
| `reports:export` | Accounting Reports (export button) |

### 2.3 Reports Permissions (Corrected)

| Action | Permission | Checked Where |
|--------|-----------|--------------|
| **View reports** | `reports:read` | Route-level guard on `/reports` |
| **Export CSV** | `reports:export` | ExportCsvButton hidden when missing |

Reports pages (`ReportsPage.tsx`, `AccountingReportsPage.tsx`) have `reports:read` as a route-level guard. The export button additionally checks `hasPermission('reports:export')`.

---

## 3. Accounting Settings: Default Posting Accounts

The `AccountingSettings` type defines **17 posting account fields** plus `currency`, `fiscalYearStartMonth`, and `autoPostEnabled` (20 fields total in the form).

### Section 1: General Accounts (8)

| # | Field | Purpose |
|---|-------|---------|
| 1 | `defaultCashAccountId` | Cash |
| 2 | `defaultBankAccountId` | Bank |
| 3 | `defaultReceivablesAccountId` | Accounts Receivable |
| 4 | `defaultPayablesAccountId` | Accounts Payable |
| 5 | `defaultInventoryAccountId` | Raw Materials Inventory |
| 6 | `defaultRetainedEarningsAccountId` | Retained Earnings |
| 7 | `defaultRevenueAccountId` | Sales Revenue |
| 8 | `defaultCostOfGoodsSoldAccountId` | Cost of Goods Sold |

### Section 2: Manufacturing Accounts (6)

| # | Field | Purpose |
|---|-------|---------|
| 9 | `defaultWorkInProgressAccountId` | Work In Progress (WIP) |
| 10 | `defaultFinishedGoodsAccountId` | Finished Goods Inventory |
| 11 | `defaultManufacturingOverheadAccountId` | Manufacturing Overhead |
| 12 | `defaultLaborClearingAccountId` | Labor Clearing |
| 13 | `defaultScrapAccountId` | Scrap |
| 14 | `defaultProductionVarianceAccountId` | Production Variance |

### Section 3: Fixed Asset Accounts (3)

| # | Field | Purpose |
|---|-------|---------|
| 15 | `defaultAccumulatedDepreciationAccountId` | Accumulated Depreciation |
| 16 | `defaultDepreciationExpenseAccountId` | Depreciation Expense |
| 17 | `defaultDisposalGainLossAccountId` | Disposal Gain/Loss |

### Additional Settings

| Field | Purpose |
|-------|---------|
| `currency` | Display currency |
| `fiscalYearStartMonth` | Month (1-12) when fiscal year starts |
| `autoPostEnabled` | Whether accounting events auto-post journal entries |

---

## 4. Fiscal Periods

### Infrastructure

`FiscalPeriodService` is fully implemented with:
- `getAll()`, `getOpenPeriodForDate()`, `getPeriodForDate()`
- `createPeriod()`, `closePeriod()`, `lockPeriod()`
- `requireOpenPeriod()` — throws if no open period exists for a date

Note: There is **no `reopenPeriod()` method**. Closed periods can only be reopened via `updatePeriod()` (generic update). Locked periods are terminal — no transitions out.

### UI

**No dedicated fiscal period management page or route exists.** Fiscal period configuration is limited to:
- `AccountingSettingsPage`: `fiscalYearStartMonth` dropdown (which month the year starts) — the single source of truth for the fiscal year
- `GeneralSettingsPage`: no fiscal-year field; the year is derived from `fiscalYearStartMonth` above

### Impact on Posting

Fiscal periods **directly gate journal posting**. Every `JournalService.postEntry()` call goes through `FiscalPeriodService.requireOpenPeriod()`. If no open period exists for the entry date, the post is rejected with "لا توجد فترة محاسبية مفتوحة لهذا التاريخ".

---

## 5. Production Costing: F0–F6 Chain

The production costing chain is orchestrated by `ProductionService.completeProduction()` and consists of 7 steps (F0 through F6):

### F0 — Standard Cost Snapshot (at Order Creation)

**When**: `createProductionOrder()` — NOT at completion
**Event**: None (snapshot only)
**What**: Reads routing's standard costs × order quantity, stores on production order:
```
expectedMaterialCost   = routing.standardMaterialCostPerUnit × quantity
expectedLaborCost      = routing.standardLaborCostPerUnit × quantity
expectedOverheadCost   = routing.standardOverheadCostPerUnit × quantity
expectedProductionCost = sum of three
```
Used later by F5 for variance comparison. If routing has no standard costs, F5 is skipped.

### F1 — Material Issue

**Service**: `MaterialCostingService`
**Event**: `MATERIAL_ISSUE`
**Journal**: Dr WIP (1145) / Cr Inventory (1141)
**What**: For each BOM component: `requiredQty = bomQty × producedQty × (1 + waste%)`, total = `requiredQty × unitCost`.

**Cost authority**: `BomItem.unitCost` — the approved formula cost — is the single source. **BOM `unitCost` is the authoritative formula cost for production material costing. Product master cost may assist when authoring a BOM but does not re-price an existing BOM or production order.** An explicit `unitCost: 0` is a real declared cost and stays 0; a missing cost is refused rather than substituted.

The BOM items come from the order's own frozen `bomSnapshot` (written at `createProductionOrder`), falling back to the live BOM only for orders predating the migration. This supersedes an earlier policy that preferred `Product.costPrice` with the BOM as fallback, under which a later product-master edit silently re-priced production whose formula had not changed. `Product.costPrice` is not read at all on this path.

### F2 — Labor Absorption

**Service**: `LaborCostingService`
**Event**: `LABOR_ABSORPTION`
**Journal**: Dr WIP (1145) / Cr Labor Clearing (2130)
**What**: For each active production stage with a work center: `cost = (actualTimeMinutes / 60) × workCenter.costPerHour`. Falls back to routing step's standard times if actual times not recorded.

### F3 — Overhead Absorption

**Service**: `OverheadAllocationService`
**Event**: `OVERHEAD_ABSORPTION`
**Journal**: Dr WIP (1145) / Cr Manufacturing Overhead (5500)
**What**: Same structure as F2: `cost = (actualTimeMinutes / 60) × workCenter.overheadRate`.

**WIP balance after F1+F2+F3**: Three debits accumulated.

### F4 — Finished Goods Receipt

**Service**: `ProductionService.completeProduction()` (orchestrator, not separate service)
**Event**: `FINISHED_GOODS_RECEIPT`
**Journal**: Dr Finished Goods (1150) / Cr WIP (1145)
**Amount**: `totalMaterialCost + totalLaborCost + totalOverheadCost`

**WIP balance after F4**: **Nets to zero** (F1+F2+F3 debits cancelled by F4 credit).

### F5 — Production Variance

**Service**: `ProductionVarianceService`
**Event**: `PRODUCTION_VARIANCE`
**What**: Compares actual (F1+F2+F3) vs expected (F0 snapshot). Only runs when routing has standard costs.

| Direction | Journal |
|-----------|---------|
| **Unfavorable** (actual > expected) | Dr Variance (5600) / Cr FG (1150) |
| **Favorable** (actual < expected) | Dr FG (1150) / Cr Variance (5600) |

**FG balance after F5**: Adjusted to **standard cost** in both directions. Variance isolated in account 5600.

### F6 — Cost Analytics (Read Layer)

**Service**: `ProductionCostSummaryService`
**Event**: None (pure reporting)
**What**: Aggregates completed order costs for dashboards — `getCompletedOrdersCostSummary()`, `getCostTrend(months)`.

### Complete Event Chain Summary

| Step | Service | Event Type | Debit | Credit | WIP | FG |
|------|---------|-----------|-------|--------|-----|-----|
| F0 | ProductionService | *(none)* | — | — | — | — |
| F1 | MaterialCostingService | `MATERIAL_ISSUE` | WIP 1145 | Inventory 1141 | +material | — |
| F2 | LaborCostingService | `LABOR_ABSORPTION` | WIP 1145 | Labor Clearing 2130 | +labor | — |
| F3 | OverheadAllocationService | `OVERHEAD_ABSORPTION` | WIP 1145 | Mfg Overhead 5500 | +overhead | — |
| F4 | ProductionService | `FINISHED_GOODS_RECEIPT` | FG 1150 | WIP 1145 | **nets 0** | +actual |
| F5 | ProductionVarianceService | `PRODUCTION_VARIANCE` | Variance 5600 or FG | FG or Variance 5600 | — | **adj to standard** |
| F6 | ProductionCostSummaryService | *(none)* | — | — | — | — |

### Verified Invariants

1. WIP nets to zero after F1+F2+F3→F4
2. FG ends at standard cost regardless of variance direction
3. All journal entries are balanced (debit = credit)
4. Zero-cost production: F4 skipped when totalProductionCost = 0
5. Missing accounts: event returns null (no JE) when required account unconfigured
6. Closed period: all five events rejected
7. autoPost disabled: all events suppressed
8. All JEs carry sourceDocumentId + sourceModule: 'production'

---

## 6. Accounting Event Pipeline

```
Business Transaction (Inventory/Procurement/Production/Sales/Assets)
  → AccountingEvent { eventType, sourceDocumentId, sourceModule, data }
    → AccountingEventHandler.emit()
      → AccountingSettings (resolve account IDs for event type)
        → JournalService.createEntry() (auto-numbered, balanced lines)
          → JournalService.postEntry() (if autoPostEnabled)
            → AccountBalanceService.upsertBalances()
```

### Event Types → Default Account Mappings (14 total)

| Event Type | Domain | Debit | Credit |
|-----------|--------|-------|--------|
| `PURCHASE_RECEIPT` | Procurement | Inventory | AP |
| `SUPPLIER_INVOICE` | Procurement | Inventory (+tax) | AP |
| `PAYMENT_PAYABLE` | Procurement | AP | Cash-Bank |
| `SALES_DELIVERY` | Sales | AR / COGS | Revenue / Inventory |
| `PAYMENT_RECEIVABLE` | Sales | Cash-Bank | AR |
| `PAYMENT_REVERSAL` | Sales/Procurement | Swaps D/C of reversed payment | — |
| `MATERIAL_ISSUE` | Production | WIP | Inventory |
| `LABOR_ABSORPTION` | Production | WIP | Labor Clearing |
| `OVERHEAD_ABSORPTION` | Production | WIP | Mfg Overhead |
| `FINISHED_GOODS_RECEIPT` | Production | Finished Goods | WIP |
| `PRODUCTION_VARIANCE` | Production | Variance or FG | FG or Variance |
| `ASSET_ACQUISITION` | Assets | Fixed Asset | AP or Cash |
| `DEPRECIATION` | Assets | Dep Expense | Accum Depreciation |
| `ASSET_DISPOSAL` | Assets | Accum Dep / Cash / Loss | Fixed Asset / Gain |

---

## 7. Inventory: Atomic Stock Movements

**Verified**: Stock level updates are **atomic** with movement creation.

### createMovement() Step-by-Step

1. `AuthorizationService.requirePermission('inventory:write')` — runs outside transaction
2. `InventoryTransactionService.resolveStockLevelId(productId, warehouseId)` — resolves document ID (outside transaction)
3. `runBusinessTransaction()` — opens Firestore `runTransaction`:
   a. `ensureAndUpdateStock()` — reads stock level inside transaction, upserts with delta
   b. Creates movement record in `stock_movements` collection
   c. Writes audit log entry
4. All three writes commit atomically — if any step throws, nothing persists

### completeTransfer() Atomicity

Also fully atomic within a single `runBusinessTransaction`:
- Read + validate source stock (sufficient quantity check)
- Decrement source stock
- Increment destination stock
- Create 2 movement records (transfer_out + transfer_in)
- Update transfer status to COMPLETED

---

## 8. All Pages (58 total)

### App Shell (2)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| DashboardPage | `/dashboard` | None | KPI cards, quick actions, role-based sections |
| NotFoundPage | `*` | None | 404 fallback |

### Authentication (1)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| LoginPage | `/auth/login` | Public | Email + password login, forgot password |

### Admin (3)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| UsersPage | `/users` | `users:read` (route) | Search, create, edit, delete, toggle active, assign role |
| RolesPage | `/roles` | `roles:read` (route) | Create, edit (name + permissions), delete |
| AuditLogsPage | `/audit-logs` | `audit:read` | View filterable audit trail (read-only) |

### Master Data (6)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| CategoriesPage | `/master-data/categories` | `categories:read` (route); `categories:write` (CRUD) | CRUD |
| ProductsPage | `/master-data/products` | `products:read` (route); `products:write` (CRUD) | CRUD (with category filter) |
| CustomersPage | `/master-data/customers` | `customers:read` (route); `customers:write` (CRUD) | CRUD |
| SuppliersPage | `/master-data/suppliers` | `suppliers:read` (route); `suppliers:write` (CRUD) | CRUD |
| WarehousesPage | `/master-data/warehouses` | `warehouses:read` (route); `warehouses:write` (CRUD) | CRUD |
| LocationsPage | `/master-data/locations` | `locations:read` (route); `locations:write` (CRUD) | CRUD (with warehouse filter) |

### Inventory (8)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| InventoryDashboardPage | `/inventory/dashboard` | `inventory:read` | Read-only KPIs, low/negative stock alerts |
| StockLevelsPage | `/inventory/stock-levels` | `inventory:read` (route) | View levels, edit minimum stock |
| StockMovementsPage | `/inventory/movements` | `inventory:read` (route) | Create movement (in/out/adjustment/transfer_in/transfer_out) — **atomic stock update** |
| StockAdjustmentsPage | `/inventory/adjustments` | `inventory:read` (route) | Create adjustment (damage/loss/count_correction/production_usage/other) |
| StockTransfersPage | `/inventory/transfers` | `inventory:read` (route) | Create, approve, complete (atomic), cancel |
| SerialNumbersPage | `/inventory/serial-numbers` | `inventory:read` (route) | Create serial number |
| LotsPage | `/inventory/lots` | `inventory:read` (route) | Create, update, quarantine lot |
| WarehouseLayoutPage | `/inventory/warehouse-layout` | `warehouses:read` (route) | Manage zones + bins |

### Procurement (4)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| ProcurementDashboardPage | `/procurement/dashboard` | `procurement:read` (route) | Read-only KPIs |
| RequisitionsPage | `/procurement/requisitions` | `procurement:read` (route) | Create, submit, approve, reject, cancel |
| PurchaseOrdersPage | `/procurement/purchase-orders` | `procurement:read` (route) | Create, approve, send, cancel |
| GoodsReceiptsPage | `/procurement/goods-receipts` | `procurement:read` (route) | Create, post (→ inventory + accounting), cancel |

### Production (7)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| ProductionDashboardPage | `/production/dashboard` | `production:read` (route) | Read-only KPIs, cost summary |
| BomsPage | `/production/boms` | `production:read` (route) | Create, activate, archive BOM |
| WorkCentersPage | `/production/work-centers` | `production:read` (route) | Create work center |
| RoutingsPage | `/production/routings` | `production:read` (route) | Create routing with steps |
| ProductionOrdersPage | `/production/orders` | `production:read` (route) | Create, approve, start, **complete (F1–F5 chain)**, cancel |
| ProductionOrderDetailPage | `/production/orders/:id` | `production:read` | Read-only detail: stages, costs, variances, JEs |
| MrpDashboardPage | `/production/mrp` | `production:read` (route) | Run MRP, approve/cancel planned orders, convert to requisition |

### Quality (4)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| QualityDashboardPage | `/quality/dashboard` | `quality:read` (route) | Read-only KPIs, NCR trend |
| InspectionsPage | `/quality/inspections` | `quality:read` (route) | Create, start, complete, cancel |
| NcrsPage | `/quality/ncrs` | `quality:read` (route) | Create, investigate, disposition, close |
| CapasPage | `/quality/capas` | `quality:read` (route) | Create, complete action, verify, update status |

### Sales (4)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| SalesDashboardPage | `/sales/dashboard` | `sales:read` (route) | Read-only KPIs |
| QuotationsPage | `/sales/quotations` | `sales:read` (route) | Create, convert to order |
| SalesOrdersPage | `/sales/orders` | `sales:read` (route) | Confirm (reserve stock), cancel (release stock) |
| DeliveriesPage | `/sales/deliveries` | `sales:read` (route) | Complete (deduct stock + accounting event) |

### Accounting (7)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| ChartOfAccountsPage | `/accounting/chart-of-accounts` | `accounting:read` (route) | Seed defaults, create, edit, delete account |
| AccountingSettingsPage | `/accounting/settings` | `accounting:read` | Configure **17 default posting accounts**, currency, fiscal year, auto-post |
| JournalEntriesPage | `/accounting/journal-entries` | `accounting:read` | View draft/posted/reversed entries (read-only) |
| SupplierInvoicesPage | `/accounting/supplier-invoices` | `procurement:read` (route) | Create, match to PO/GRN, post, cancel |
| CustomerInvoicesPage | `/accounting/customer-invoices` | `sales:write` (route) | Create, post, cancel |
| PaymentsPage | `/accounting/payments` | `procurement:write` OR `sales:write` (route, requireAll=false) | Create (payable/receivable), post, cancel, reverse |
| AccountingReportsPage | `/accounting/reports` | `accounting:read` (route); `reports:export` (export button) | 8 sub-tab reports with CSV export |

### Assets & Maintenance (5)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| MaintenanceDashboardPage | `/assets/dashboard` | `assets:read` (route) | 10 KPI cards (read-only) |
| AssetsPage | `/assets/list` | `assets:read` (route) | Create, change status (active/inactive/maintenance/breakdown/retired) |
| WorkOrdersPage | `/assets/work-orders` | `assets:read` (route) | Create, start, complete (with parts/cost/downtime), cancel |
| SparePartsPage | `/assets/spare-parts` | `assets:read` (route) | Create spare part |
| DepreciationSchedulePage | `/assets/depreciation` | `assets:read` (route) | Create run, post run, reverse run |

### Settings (4)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| GeneralSettingsPage | `/settings/general` | `settings:read` (route); `settings:write` (save) | Company settings, negative stock toggle, expiry alerts |
| ProfilePage | `/settings/profile` | None | Edit name/phone |
| ChangePasswordPage | `/settings/password` | None | Change password |
| NotificationsPage | `/settings/notifications` | None | View/read notifications |

### Reports (1)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| ReportsPage | `/reports` | `reports:read` (route); `reports:export` (export button) | 6 tabs: Overview, Stock, Production, Quality, Procurement, Accounting |

### Help (1)

| Page | Route | Permission | Operations |
|------|-------|-----------|------------|
| UserManualPage | `/user-manual` | None | Searchable user manual (18 sections) |

---

## 9. Cross-Cutting Flows

### Accounting Event Pipeline

Every financial transaction automatically generates journal entries:

```
Business Transaction
  → AccountingEvent
    → AccountingEventHandler
      → AccountingSettings (resolve accounts)
        → JournalEntry (balanced lines)
          → AccountBalance (upserted)
```

### Document Numbering

Sequential IDs (PR-000001, PO-000001, SO-000001, etc.) generated atomically via `DocumentNumberService.getNextNumber()` using Firestore counter documents.

### Audit Trail

Every write operation logs to audit collection via `AuditService.log()` — viewable at `/audit-logs`. Audit writes are included in the same Firestore transaction as business writes.

### Notifications

Created by business events via `NotificationService` — displayed in bell icon + `/settings/notifications` page.

### Sidebar vs Route Permission Discrepancies

A few sidebar child items carry their **own** permission (independent of the parent module gate):

| Sidebar Child | Sidebar Permission | Route Permission | Note |
|---------------|--------------------|------------------|------|
| `/assets/depreciation` | `accounting:read` | `assets:read` (inherited) | Sidebar hides link from non-accounting users; direct URL bypasses this check |
| `/accounting/supplier-invoices` | `procurement:read` | `procurement:read` (own) | Both match |
| `/accounting/customer-invoices` | `sales:write` | `sales:write` (own) | Both match |
| `/settings/general` | `settings:read` | `settings:read` (own) | Both match |

---

## 10. Corrected Inconsistencies

| # | Issue | Previous (Wrong) | Verified (Correct) |
|---|-------|------------------|-------------------|
| 1 | Accounting permissions | Only `accounting:write` | 3 dedicated: `accounting:read`, `accounting:write`, `accounting:post` + cross-domain |
| 2 | Communication pattern | `/api/{entity}` REST endpoints | Client → Firestore SDK directly; `/api/` only for admin ops |
| 3 | Inventory movements | Behavior unclear | **Atomic** — single Firestore transaction |
| 4 | Production costing | F1+F2+F3+F5 | **F0→F1→F2→F3→F4→F5→F6** (7 steps) |
| 5 | Accounting pages | 7 pages | **7 pages** (verified correct) |
| 6 | Accounting settings accounts | 15 defaults | **17 posting accounts** + currency + fiscalYearStartMonth + autoPostEnabled |
| 7 | Fiscal periods | Not represented | Service implemented, **no dedicated UI** — config via settings fields only |
| 8 | Reports permission | `reports:export` on page | Read = **`reports:read`** (route guard); export = `reports:export` |
| 9 | Total pages | 56 | **58** (56 module + DashboardPage + NotFoundPage) |
| 10 | Production chain depth | Surface-level description | F0-F6 with verified journal entries, WIP invariant (nets to zero), FG standard-cost adjustment |
