# Read Budget — Phase 1

## Why this document exists

`BaseService.query()` reads **every document a filter matches** when no `limit` is
given, and `getAll()` cannot filter at all. On the Spark plan's daily read budget
a single unbounded read on a hot page is an outage, and — worse — a KPI computed
from an unbounded read is indistinguishable from a correct one.

Phase 1 has three stages, and only the first two are done:

1. **Inventory** — enumerate every read that is not bounded. Done.
2. **Classification + remediation** — decide, per read, whether it is small by
   nature (leave it), or it grows with the company (fix it). Partially done;
   the offenders below are the remaining work.
3. **The default limit** — `query()` bounded by default, `getAll()` gone or
   explicitly scoped. **NOT started, deliberately.** It waits until the backlog
   is empty, because flipping it early converts read-budget debt into silently
   wrong numbers.

## The mechanism: a named scope, never a boolean

Opting out of the future default requires a `readScope` whose name exists in
[`src/services/readScopes.ts`](../src/services/readScopes.ts) with a **structural**
proof of its bound — why the document count cannot exceed the ceiling *by
construction*, independent of how much data the business creates.

Why not `unbounded: true`:

- it is invisible at the call site, so nobody reviews it;
- it cannot be argued with — there is nowhere to record *why*;
- it turns every later reader into someone guessing which reads are safe.

Why the registry cannot become a dumping ground:

- every entry needs a written proof and a review date, and may not claim a
  ceiling below the count already measured in production
  (`audit/.collection-cardinality.json`);
- `NEVER_EXEMPT` lists the transactional and append-only collections. A scope
  naming one of them **fails the build**. Those must be paginated, windowed or
  aggregated — the registry is not allowed to launder them;
- a registered scope that nothing uses is a **failure**, so the registry cannot
  accumulate historical entries.

Guards:

| Command | Proves |
|---|---|
| `node scripts/check-read-scopes.mjs` | registry integrity, scope validity, no `NEVER_EXEMPT` collection, no stale scope, and the ratchet below |
| `node scripts/check-read-scopes.mjs --json` | the machine-readable census this document is generated from |
| `node scripts/check-read-scopes.mjs --write-baseline` | re-baseline the ratchet **after** a remediation tranche, once the reduction is real |
| `node audit/static/generate-read-budget-doc.mjs --check` | this document matches the census |

Both run in CI and in `node audit/static/run-all.mjs`.

### The ratchet

`scripts/read-budget-baseline.json` records the number of unbounded reads that
carry **no** registered scope. The guard fails if that number goes **up**. It may
go down, and the only way down is a real fix — a limit, a page, or an aggregate.
That is what makes stage 3 safe to do later: the backlog is visible, owned, and
cannot grow while it is being worked down.

## The rule that decides every case

A read that grows with the size of the business does **not** get a limit and a
scope. It gets:

- a **page** (`queryPaginated`, which already defaults to 20), with the filters
  inside the query so no row can be skipped; or
- a **window** (a date/status range that the user chose); or
- an **aggregate** — a count query for a count, a maintained totals document for
  a sum, a denormalised flag when a cross-field comparison is the predicate; or
- for the three inventory questions Firestore genuinely cannot answer
  (`quantity <= minimumStockLevel`, distinct `productId`, `sum(quantity)`), one
  audited paged scan that **reports its own truncation** so a capped number is
  never passed off as a whole-company one (`InventoryService.readStockLevels`).

A read that is small **by construction** — one parent document, a single equality
on a key field, an `in` list the caller already chunks — needs no scope. It will
inherit the default limit when stage 3 lands, and the limit will not bite.

## Measured cardinality, for context only

`audit/.collection-cardinality.json` is a service-account count of every
collection on `elhamd-erp-b755a` (ids only, no documents transferred). Today's
numbers are small almost everywhere (`roles` 5, `stock_levels` 36,
`journal_entries` 3, `audit_logs` 172), which is exactly why they are **not**
sufficient justification for a ceiling: they describe a company that has not
grown yet. Every registry entry is argued structurally instead.

**It is committed as a guard INPUT, not as an artifact.** `scripts/check-read-scopes.mjs`
reads it to compare each entry's `measuredCount` against the live capture, so a
scope cannot claim a ceiling the production data already passes, and a
`measuredCount` nobody re-checked fails the build. Without the file the guard
still runs but degrades to a warning.

**It is evidence, not application data**: document COUNTS only — no field values,
no customer data, no credentials. The other `audit/*.json` files in that
directory are untracked local run artifacts and stay that way; this one is the
single committed measurement because a check depends on it.

<!-- BEGIN GENERATED: audit/static/generate-read-budget-doc.mjs -->

## Generated census

Produced by `node scripts/check-read-scopes.mjs --json`. Regenerate with
`node audit/static/generate-read-budget-doc.mjs`; verify with `--check`.

| Metric | Value |
|---|---:|
| Read call sites classified | 139 unbounded (+ 6 carrying a registered scope) |
| Unscoped, unbounded (the remediation backlog) | **133** = 54 that grow with the business + 79 bounded by construction |
| Ratchet baseline (REMEDIATE only — must never rise) | **54** @ 2026-12-23 |
| Registered scopes | 3 |
| Measured cardinality evidence | `audit/.collection-cardinality.json` (2026-10-04) |

### Buckets, and what each one is allowed to do

| Bucket | Unscoped | Scoped | Verdict | Rule |
|---|---:|---:|---|---|
| `FULL_COLLECTION` | 25 | 5 | **REMEDIATE** | A whole-table read is only acceptable through a registered scope with a structural proof. Master-data management tables get PAGINATION; transactional tables get PAGINATION or a real aggregate. Never a silent ceiling. |
| `NO_FILTER` | 10 | 0 | **REMEDIATE** | Order-by-only over a growing collection is a correctness problem, not a budget one: a list page silently shows the first N forever. Paginate, or window it by date. |
| `MULTI` | 14 | 0 | **REMEDIATE** | Two or more filters with no limit: paginate with the filters preserved, so no row can be skipped by filtering after the fact. |
| `RANGE` | 5 | 0 | **REVIEW** | A date/status window is naturally bounded by the window, but the window grows with the reporting range. Confirm the range is user-bounded, then either paginate or register the scope. |
| `IN_LIST` | 11 | 0 | **ACCEPT-SMALL** | Bounded by the length of the `in` list, which callers already chunk (30 at a time). Confirm every caller chunks; no scope needed. |
| `PARENT_SCOPED` | 30 | 0 | **ACCEPT-SMALL** | One parent document (a delivery, an order, a run). Structurally small: the parent owns its children. No scope needed — the default limit will not bite. |
| `SINGLE_EQ` | 38 | 1 | **ACCEPT-SMALL** | A single equality. Small by nature, but NOT automatically: confirm the field is not one where rows accumulate (a customer with 10k invoices). Reviewed in bulk below. |

The verdict is the whole point of the classification: `ACCEPT-SMALL` reads need no
scope and will simply inherit the default limit when it lands, while `REMEDIATE` reads
must be fixed or proved before that happens. A read is never moved into the registry to
make a bucket look better.

### Collections carrying the most unscoped unbounded reads

| Collection | Unscoped unbounded reads |
|---|---:|
| `customer_invoices` | 6 |
| `production_orders` | 6 |
| `fiscal_periods` | 5 |
| `supplier_invoices` | 5 |
| `purchase_orders` | 5 |
| `production_routings` | 5 |
| `account_balances` | 4 |
| `sales_orders` | 4 |
| `boms` | 4 |
| `warehouse_bins` | 4 |
| `stock_levels` | 3 |
| `journal_entries` | 3 |
| `stock_lots` | 3 |
| `serial_numbers` | 3 |
| `supplier_prices` | 3 |
| `employee_attendance` | 2 |
| `dunning_notices` | 2 |
| `payroll_runs` | 2 |
| `production_stages` | 2 |
| `users` | 2 |
| `work_centers` | 2 |
| `bom_revisions` | 1 |
| `deliveries` | 1 |
| `depreciation_runs` | 1 |
| `employees` | 1 |
| `demand_forecasts` | 1 |
| `fx_rates` | 1 |
| `fx_revaluations` | 1 |
| `locations` | 1 |
| `price_lists` | 1 |
| `customers` | 1 |
| `tax_codes` | 1 |
| `stock_transfers` | 1 |
| _(collection not statically resolvable)_ | 46 |

### Every unscoped unbounded read

| File:line | Method | Kind | Collection | Shape | Bucket |
|---|---|---|---|---|---|
| `D:/factory-erp-recovery-20261224/src/modules/accounting/hooks/useCreditNotes.ts:7` | `useCreditNotes` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/modules/accounting/hooks/useCustomerInvoices.ts:66` | `useCustomers` | query | ? | no filter, orderBy name | `NO_FILTER` |
| `D:/factory-erp-recovery-20261224/src/modules/accounting/hooks/useFiscalPeriods.ts:19` | `useFiscalPeriods` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/modules/accounting/hooks/useInvoices.ts:77` | `useSuppliers` | query | ? | no filter, orderBy name | `NO_FILTER` |
| `D:/factory-erp-recovery-20261224/src/modules/accounting/hooks/useInvoices.ts:89` | `rows` | query | ? | status == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/modules/accounting/hooks/usePayments.ts:176` | `useSuppliers` | query | ? | no filter, orderBy name | `NO_FILTER` |
| `D:/factory-erp-recovery-20261224/src/modules/accounting/hooks/usePayments.ts:183` | `useCustomers` | query | ? | no filter, orderBy name | `NO_FILTER` |
| `D:/factory-erp-recovery-20261224/src/modules/accounting/pages/FinancialMastersPage.tsx:61` | `taxQuery` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/modules/accounting/pages/FinancialMastersPage.tsx:62` | `ccQuery` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/modules/accounting/pages/FinancialMastersPage.tsx:63` | `fxQuery` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/modules/sales/hooks/usePriceLists.ts:8` | `usePriceLists` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/modules/sales/hooks/useSales.ts:97` | `useSalesQuotations` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/modules/sales/hooks/useSales.ts:104` | `useSalesOrders` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/modules/sales/hooks/useSales.ts:120` | `useSalesDeliveries` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/modules/sales/hooks/useSales.ts:151` | `useSalesReturns` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/services/AccountBalanceService.ts:213` | `getByPeriod` | query | account_balances | periodId ==, orderBy accountCode | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/AccountBalanceService.ts:235` | `periods` | getAll | fiscal_periods | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/services/AccountBalanceService.ts:246` | `balances` | query | account_balances | accountId == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/AccountBalanceService.ts:270` | `balances` | query | account_balances | accountId == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/AccountBalanceService.ts:299` | `balances` | query | account_balances | accountId == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/AssetService.ts:313` | `all` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/services/AttendanceService.ts:78` | `listForDate` | query | employee_attendance | date == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/AttendanceService.ts:84` | `listForRange` | query | employee_attendance | date >= + date <= | `RANGE` |
| `D:/factory-erp-recovery-20261224/src/services/BaseEntityService.ts:95` | `rows` | query | ? | deletedAt == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/BomRevisionService.ts:103` | `getRevisionsByBom` | query | bom_revisions | bomId ==, orderBy revisionNumber | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/CustomerInvoiceService.ts:251` | `getInvoicesByCustomer` | query | customer_invoices | customerId ==, orderBy invoiceDate | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/CustomerInvoiceService.ts:260` | `getInvoicesByDelivery` | query | customer_invoices | deliveryId ==, orderBy invoiceDate | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/CustomerInvoiceService.ts:830` | `allInvoices` | query | customer_invoices | status in, orderBy invoiceDate | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/CustomerInvoiceService.ts:890` | `allInvoices` | query | customer_invoices | status in, orderBy dueDate | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/CustomerInvoiceService.ts:944` | `allInvoices` | query | customer_invoices | status in, orderBy dueDate | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/CustomerInvoiceService.ts:1044` | `getDunningNotices` | query | dunning_notices | invoiceId ==, orderBy sentAt | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/CustomerInvoiceService.ts:1065` | `rows` | query | dunning_notices | invoiceId in | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/CustomerInvoiceService.ts:1087` | `invoices` | query | customer_invoices | customerId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/CustomerInvoiceService.ts:1096` | `orders` | query | sales_orders | customerId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/CustomerInvoiceService.ts:1101` | `customerDeliveries` | query | deliveries | customerId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/DepreciationService.ts:237` | `periodRuns` | query | depreciation_runs | period == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/DocumentChainService.ts:525` | `find` | query | ? | no filter | `NO_FILTER` |
| `D:/factory-erp-recovery-20261224/src/services/EmployeesService.ts:296` | `rows` | query | employees | userId == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/FiscalPeriodService.ts:63` | `getAll` | query | fiscal_periods | no filter, orderBy startDate | `NO_FILTER` |
| `D:/factory-erp-recovery-20261224/src/services/FiscalPeriodService.ts:78` | `periods` | query | fiscal_periods | status == + startDate <=, orderBy startDate | `RANGE` |
| `D:/factory-erp-recovery-20261224/src/services/FiscalPeriodService.ts:100` | `periods` | query | fiscal_periods | startDate <=, orderBy startDate | `RANGE` |
| `D:/factory-erp-recovery-20261224/src/services/FiscalPeriodService.ts:140` | `existing` | getAll | fiscal_periods | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/services/ForecastService.ts:24` | `listActive` | query | demand_forecasts | isActive ==, orderBy createdAt | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/FxRateService.ts:27` | `rates` | query | fx_rates | baseCurrency == + targetCurrency ==, orderBy effectiveDate | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/FxRevaluationService.ts:52` | `priorRuns` | query | fx_revaluations | asOfDate == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/InventoryService.ts:260` | `getStockLevelsByProduct` | query | stock_levels | productId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/InventoryService.ts:266` | `getStockLevelsByWarehouse` | query | stock_levels | warehouseId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/InventoryService.ts:321` | `getNegativeStock` | query | stock_levels | quantity < | `RANGE` |
| `D:/factory-erp-recovery-20261224/src/services/InventoryService.ts:1065` | `getBinBalances` | query | ? | no filter, orderBy binId | `NO_FILTER` |
| `D:/factory-erp-recovery-20261224/src/services/InvoiceService.ts:649` | `getInvoicesBySupplier` | query | supplier_invoices | supplierId ==, orderBy invoiceDate | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/InvoiceService.ts:669` | `getInvoicesByPO` | query | supplier_invoices | purchaseOrderId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/InvoiceService.ts:680` | `getInvoicesByGoodsReceipt` | query | supplier_invoices | goodsReceiptIds array-contains, orderBy invoiceDate | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/InvoiceService.ts:1608` | `allInvoices` | query | supplier_invoices | status in, orderBy dueDate | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/InvoiceService.ts:1664` | `allInvoices` | query | supplier_invoices | status in, orderBy dueDate | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/JournalService.ts:412` | `getDraftEntries` | query | journal_entries | status ==, orderBy entryDate | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/JournalService.ts:435` | `getEntriesByStatus` | query | journal_entries | status in, orderBy entryDate | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/JournalService.ts:444` | `getEntriesBySource` | query | journal_entries | sourceDocumentId ==, orderBy entryDate | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/LaborCostingService.ts:69` | `allStages` | query | ? | productionOrderId ==, orderBy stepNumber | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/LocationsService.ts:45` | `listByWarehouse` | query | locations | deletedAt == + warehouseId ==, orderBy name | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/LotService.ts:187` | `lots` | query | stock_lots | no filter, orderBy lotNumber | `NO_FILTER` |
| `D:/factory-erp-recovery-20261224/src/services/LotService.ts:198` | `getExpiringLots` | query | stock_lots | status == + expiryDate <= + expiryDate !=, orderBy expiryDate | `RANGE` |
| `D:/factory-erp-recovery-20261224/src/services/LotService.ts:210` | `getLotsByWarehouse` | query | stock_lots | warehouseId ==, orderBy lotNumber | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/MaintenanceService.ts:455` | `planWorkOrders` | query | ? | maintenancePlanId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/MaintenanceService.ts:499` | `existingWorkOrders` | query | ? | assetId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/MasterDataService.ts:365` | `records` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/services/MrpService.ts:911` | `getResultsByRun` | query | ? | mrpRunId ==, orderBy shortageCost | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/MrpService.ts:919` | `getPlannedOrdersByRun` | query | ? | mrpRunId ==, orderBy totalCost | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/MrpService.ts:927` | `getPendingPlannedOrders` | query | ? | status ==, orderBy requiredByDate | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/OverheadAllocationService.ts:70` | `allStages` | query | ? | productionOrderId ==, orderBy stepNumber | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/PayrollService.ts:107` | `runsForPeriod` | query | payroll_runs | period == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/PayrollService.ts:397` | `runsForPeriod` | query | payroll_runs | period == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/PriceListService.ts:55` | `rows` | query | price_lists | customerId == + productId in + isActive == | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/ProcurementService.ts:104` | `getSuppliersByStatus` | query | ? | isActive == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/ProcurementService.ts:110` | `getRequisitionsByStatus` | query | ? | status ==, orderBy createdAt | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/ProcurementService.ts:118` | `getPurchaseOrdersByStatus` | query | purchase_orders | status ==, orderBy createdAt | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/ProcurementService.ts:551` | `existingPOs` | query | purchase_orders | requisitionId == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/ProcurementService.ts:1912` | `getPurchaseReturnsForNcr` | query | ? | ncrId ==, orderBy createdAt | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionCostSummaryService.ts:25` | `orders` | query | ? | status == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionCostSummaryService.ts:80` | `orders` | query | ? | status == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionService.ts:118` | `getBomsByProduct` | query | boms | productId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionService.ts:124` | `getActiveBoms` | query | boms | status == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionService.ts:130` | `getOrdersByStatus` | query | production_orders | status == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionService.ts:136` | `getOrdersByProduct` | query | production_orders | productId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionService.ts:159` | `orders` | query | production_orders | bomId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionService.ts:173` | `orders` | query | production_orders | lotId == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionService.ts:2313` | `existingActives` | query | boms | productId == + status == | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionService.ts:2384` | `actives` | query | boms | productId == + status == | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionStageService.ts:238` | `getStagesByOrder` | query | production_stages | productionOrderId ==, orderBy stepNumber | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/ProductionStageService.ts:245` | `getStagesByWorkCenter` | query | production_stages | workCenterId == + status in, orderBy stepNumber | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/ProductsService.ts:212` | `openSales` | query | sales_orders | status in | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/ProductsService.ts:220` | `openPos` | query | purchase_orders | status in | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/ProductsService.ts:236` | `openProd` | query | production_orders | status in | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/QualityService.ts:241` | `existing` | query | ? | referenceId == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/RolesService.ts:122` | `readProvisionedUsers` | query | users | deletedAt == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/RoutingService.ts:234` | `all` | query | production_routings | productId == + status ==, orderBy createdAt | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/RoutingService.ts:261` | `getRoutingsByProduct` | query | production_routings | productId ==, orderBy createdAt | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/RoutingService.ts:269` | `getActiveRoutings` | query | production_routings | status ==, orderBy createdAt | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/RoutingService.ts:299` | `existingActives` | query | production_routings | productId == + status == | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/RoutingService.ts:359` | `actives` | query | production_routings | productId == + status == | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/SalesService.ts:606` | `getCustomersByStatus` | query | customers | isActive == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/SalesService.ts:612` | `getQuotationsByStatus` | query | ? | status == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/SalesService.ts:694` | `getOrdersByStatus` | query | sales_orders | status == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/SalesService.ts:735` | `getOrdersByCustomer` | query | sales_orders | customerId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/SalesService.ts:2616` | `getPickListsByDelivery` | query | ? | deliveryId ==, orderBy createdAt | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/SalesService.ts:3073` | `getSalesReturnsForNcr` | query | ? | ncrId ==, orderBy createdAt | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/SerialNumberService.ts:105` | `getSerialNumbersByLot` | query | serial_numbers | lotNumber ==, orderBy serialNumber | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/SerialNumberService.ts:114` | `getSerialNumbersByProduct` | query | serial_numbers | no filter, orderBy serialNumber | `NO_FILTER` |
| `D:/factory-erp-recovery-20261224/src/services/SerialNumberService.ts:121` | `getAvailableSerialNumbers` | query | serial_numbers | productId == + warehouseId == + status == + qualityStatus ==, orderBy serialNumber | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/SupplierPriceService.ts:38` | `entries` | query | supplier_prices | supplierId == + productId == + isActive == | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/SupplierPriceService.ts:58` | `entries` | query | supplier_prices | productId == + isActive == | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/SupplierPriceService.ts:70` | `entries` | query | supplier_prices | supplierId == + productId ==, orderBy createdAt | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/SupplierScorecardService.ts:103` | `pos` | query | purchase_orders | supplierId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/TaxCodeService.ts:30` | `all` | getAll | tax_codes | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/services/UsersService.ts:176` | `readProvisionedUsers` | query | users | deletedAt == | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/WarehouseLayoutService.ts:68` | `all` | query | warehouse_bins | no filter, orderBy code | `NO_FILTER` |
| `D:/factory-erp-recovery-20261224/src/services/WarehouseLayoutService.ts:101` | `zones` | query | warehouse_bins | warehouseId ==, orderBy code | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/WarehouseLayoutService.ts:187` | `bins` | query | warehouse_bins | zoneId ==, orderBy code | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/WarehouseLayoutService.ts:198` | `bins` | query | warehouse_bins | zoneId == + isActive == | `MULTI` |
| `D:/factory-erp-recovery-20261224/src/services/WarehousesService.ts:52` | `openTransfers` | query | stock_transfers | status in | `IN_LIST` |
| `D:/factory-erp-recovery-20261224/src/services/WarehousesService.ts:67` | `poRows` | query | purchase_orders | warehouseId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/WarehousesService.ts:74` | `prodRows` | query | production_orders | warehouseId == | `PARENT_SCOPED` |
| `D:/factory-erp-recovery-20261224/src/services/WorkCenterService.ts:153` | `getWorkCentersByStatus` | query | work_centers | status ==, orderBy code | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/services/WorkCenterService.ts:160` | `getAvailableWorkCenters` | query | work_centers | status ==, orderBy code | `SINGLE_EQ` |
| `D:/factory-erp-recovery-20261224/src/stores/procurementStore.ts:45` | `suppliers` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/stores/procurementStore.ts:57` | `requisitions` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/stores/procurementStore.ts:69` | `purchaseOrders` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/stores/procurementStore.ts:81` | `goodsReceipts` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/stores/productionStore.ts:35` | `boms` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/stores/productionStore.ts:47` | `productionOrders` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/stores/salesStore.ts:46` | `customers` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/stores/salesStore.ts:58` | `quotations` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/stores/salesStore.ts:70` | `salesOrders` | getAll | ? | no filter | `FULL_COLLECTION` |
| `D:/factory-erp-recovery-20261224/src/stores/salesStore.ts:82` | `deliveries` | getAll | ? | no filter | `FULL_COLLECTION` |

### Registered scopes

| Scope | Collection | Structural ceiling | Measured | Reviewed |
|---|---|---:|---:|---|
| `role-administration-table` | `roles` | 50 | 5 | 2026-10-04 |
| `permission-index-keyed-by-role` | `role_permission_index` | 50 | 1 | 2026-10-04 |
| `chart-of-accounts-structure` | `accounts` | 1000 | 43 | 2026-10-04 |

Never exempt (a scope naming any of these fails the build): `journal_entries`, `account_balances`, `audit_logs`, `payments`, `supplier_invoices`, `customer_invoices`, `credit_notes`, `fx_revaluations`, `depreciation_runs`, `payroll_runs`, `customer_credit_reservations`, `delivery_return_ledgers`, `dunning_notices`, `bank_transactions`, `stock_levels`, `stock_movements`, `stock_lots`, `serial_numbers`, `stock_bin_balances`, `inventory_reservations`, `stocktakes`, `stock_transfers`, `goods_receipts`, `purchase_returns`, `purchase_requisitions`, `purchase_orders`, `blanket_orders`, `rfqs`, `quotations`, `sales_orders`, `deliveries`, `sales_returns`, `pick_lists`, `production_orders`, `production_stages`, `bom_revisions`, `bom_activation_claims`, `production_reservations`, `quality_inspections`, `ncrs`, `capas`, `quality_metrics`, `maintenance_work_orders`, `spare_part_usage`, `depreciation_runs`, `asset_depreciations`, `notifications`, `documents`.

### Dead stores holding unbounded reads — NOT deleted, decision pending

These stores contain whole-collection reads, but nothing imports them, so the reads
never execute. They are listed, not removed: deleting unused code is a separate decision
from read-budget hardening, and it belongs to whoever owns that call.

| Store | Importers | Unbounded reads inside |
|---|---:|---|
| `src/stores/inventoryStore.ts` | **0** | 0 |
| `src/stores/procurementStore.ts` | **0** | 0 |
| `src/stores/productionStore.ts` | **0** | 0 |
| `src/stores/salesStore.ts` | **0** | 0 |

<!-- END GENERATED -->
