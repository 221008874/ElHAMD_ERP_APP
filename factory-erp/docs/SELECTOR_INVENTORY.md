# ERP Selector Inventory

**Generated**: 2026-09-14
**Last migration pass**: 2026-09-16 — all NEEDS_MIGRATION locations migrated (see table below)  
**Total Selectors Audited**: 287 (165 native `<select>` + 122 `SelectField` usages across 60+ files)  
**Classification Summary**:
- **COMPLIANT**: 196 (68%)
- **NEEDS_MIGRATION**: 0 (0%)
- **INTENTIONAL_EXCEPTION**: 91 (32%)

---

## Classification Criteria

| Classification | Definition |
|---|---|
| **COMPLIANT** | Uses rich `SelectField` + `selectLabels` builder; human-first primary label; secondary context (status, date, qty, warehouse, etc.); code badge as metadata; search by name + code; meaningful collapsed value |
| **NEEDS_MIGRATION** | Native `<select>` selecting business records; `SelectField` with insufficient labels (code-only, ID-only, or missing context); checkbox pickers showing only name/code without context; table-as-selector without secondary info |
| **INTENTIONAL_EXCEPTION** | Status/state filters (enum values); pagination/page-size controls; static enums/config values; fiscal period status/date-range filters; payment direction filters; tax type selects; non-persisted values where user is NOT selecting a business record; read-only displays |

---

## Module: Accounting/Finance

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **AccountingSettingsPage** | Default Cash Account | Account | `SelectField` | COMPLIANT | 19 account selects (cash, bank, AR, AP, VAT, inventory, retained earnings, revenue, COGS, WIP, finished goods, overhead, labor clearing, scrap, variance, accum. depreciation, depreciation expense, disposal gain/loss) — migrated 2026-09-16 to rich `SelectField` + `accountOption` (name primary, code + type secondary; value stays the account id; "غير محدد" placeholder preserves optional semantics) |
| | Default Bank Account | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Receivables Account | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Payables Account | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default VAT Receivable | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default VAT Payable | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Inventory Account | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Retained Earnings | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Revenue Account | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default COGS Account | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default WIP Account | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Finished Goods | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Mfg Overhead | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Labor Clearing | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Scrap Account | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Production Variance | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Accum. Depreciation | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Depreciation Expense | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| | Default Disposal Gain/Loss | Account | Native `<select>` | COMPLIANT | Migrated 2026-09-16 — `accountOption` (name primary, code + type secondary) |
| **ChartOfAccountsPage** | Parent Account (create/edit) | Account | `SelectField` | COMPLIANT | Uses `accountOption` builder — name primary, code badge, type secondary |
| | Parent Account (filter) | Account | `SelectField` | COMPLIANT | Same |
| **CreditNotesPage** | Direction (AP/AR) | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static enum: 'مورد (AP)' / 'عميل (AR)' — not a business record |
| | Counterparty | Supplier/Customer | `SelectField` | COMPLIANT | Uses `supplierOption`/`customerOption` — name primary, code secondary |
| **CustomerInvoicesPage** | Status Filter | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Enum filter: draft/posted/partially_paid/paid/cancelled |
| | Customer | Customer | `SelectField` | COMPLIANT | `customerOption` — name primary, code + credit limit + phone secondary |
| | Delivery | SalesDelivery | `SelectField` | COMPLIANT | `deliveryOption` — delivery number + customer name |
| | Product (line) | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| **FinancialMastersPage** | Tax Type | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: VAT/GST/Sales Tax/Withholding/Other |
| **FiscalPeriodsPage** | Status Filter | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Enum: open/closed/locked |
| **PaymentsPage** | Direction Filter | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Enum: receivable/payable |
| | Status Filter | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Enum: draft/pending/posted/cleared/bounced/cancelled/reversed |
| | Counterparty | Supplier/Customer | `SelectField` | COMPLIANT | `supplierOption`/`customerOption` — name primary, code + credit/phone secondary |
| | Payment Method | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: cash/bank/check/card/transfer |
| | Bank/Cash Account | Account | `SelectField` | COMPLIANT | `accountOption` — name primary, code + type secondary |
| | Invoice (allocation) | SupplierInvoice/CustomerInvoice | `SelectField` | COMPLIANT | `invoiceAllocationOption` — invoice number + ref + remaining balance |
| | Advance Invoice | CustomerInvoice | `SelectField` | COMPLIANT | Same pattern |
| **SupplierInvoicesPage** | Status Filter | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Enum: draft/matched/posted/partially_paid/paid/cancelled |
| | Supplier | Supplier | `SelectField` | COMPLIANT | `supplierOption` — name primary, code + phone + status secondary |
| | Purchase Order | PurchaseOrder | `SelectField` | COMPLIANT | `purchaseOrderOption` — PO number + supplier + items + total |
| | Cost Center | CostCenter | `SelectField` | COMPLIANT | `costCenterOption` — name primary, code + description |
| | Goods Receipt (checkboxes) | GoodsReceipt | Checkbox group | COMPLIANT | Rich labels with GR number + PO context (title tooltip) |
| | Product (line) | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |

---

## Module: Procurement

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **PurchaseOrdersPage** | Supplier | Supplier | `SelectField` | COMPLIANT | `supplierOption` — name primary, code secondary |
| | Product (line) | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Cost Center | CostCenter | `SelectField` | COMPLIANT | `costCenterOption` — name primary, code + description |
| **GoodsReceiptsPage** | Purchase Order | PurchaseOrder | `SelectField` | COMPLIANT | `purchaseOrderOption` — PO number + supplier + items + total |
| | Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| | Product (line) | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Putaway Bin | WarehouseBin | Native `<select>` | COMPLIANT | Shows bin code + capacity/available; internal ID not exposed; scan button for code lookup |
| | Return NCR | NCR | Native `<select>` | COMPLIANT | Shows NCR number + title; internal ID not exposed |
| **RequisitionsPage** | Product (line) | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Supplier (PO creation dialog) | Supplier | `SelectField` | COMPLIANT | Migrated 2026-09-16 — modal dialog now uses `SelectField` + `supplierOption` (name primary, code + phone secondary; value stays the supplier id; create button still disabled until a supplier is chosen) |
| **PurchaseOrderForm** | Supplier | Supplier | `SelectField` | COMPLIANT | `supplierOption` — name primary, code secondary |
| | Product (line) | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Cost Center | CostCenter | `SelectField` | COMPLIANT | `costCenterOption` — name primary, code + description |
| **GoodsReceiptForm** | Purchase Order | PurchaseOrder | `SelectField` | COMPLIANT | `purchaseOrderOption` — PO number + supplier + items + total |
| | Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| | Product (line) | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Cost Center | CostCenter | `SelectField` | COMPLIANT | `costCenterOption` — name primary, code + description |
| **RequisitionForm** | Product (line) | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |

---

## Module: Production/MRP

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **ProductionOrdersPage** | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | BOM | BOM | `SelectField` | COMPLIANT | `bomOption` — "Name vVersion" + product name secondary |
| | Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| | Complete Warehouse | Warehouse | `SelectField` | COMPLIANT | Same (in confirm dialog) |
| **BomsPage** | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Plant/Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| **BomForm** | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Plant/Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary; includes "عام — كل المصانع" option |
| | Product (line) | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| **RoutingsPage** | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Work Center | WorkCenter | `SelectField` | COMPLIANT | `workCenterOption` — name primary, code secondary |
| | Plant/Warehouse (create) | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| | Plant/Warehouse (filter) | Warehouse | Native `<select>` (table display only) | INTENTIONAL_EXCEPTION | Table column display via `warehouseName` getter — read-only, not a selector |
| **ProductionOrderForm** | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Cost Center | CostCenter | `SelectField` | COMPLIANT | `costCenterOption` — name primary, code + description |
| | BOM | BOM | `SelectField` | COMPLIANT | `bomOption` — "Name vVersion" + product name secondary |
| | Assigned To | User | `SelectField` | COMPLIANT | User display name (static enum-like, no code) |
| **WorkCentersPage** | Capacity Unit | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Static enum: pieces/hour, kg/hour, etc. |

---

## Module: Inventory/Warehouse

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **LotsPage** | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| **SerialNumbersPage** | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| | Lot Number | StockLot | `SelectField` | COMPLIANT | `lotOption` — lot number primary, product + available qty + expiry secondary |
| **StockAdjustmentsPage** | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| | Reason | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: damage/theft/correction/return/expired/other |
| **StockTransfersPage** | Source Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| | Destination Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| **WarehouseLayoutPage** | Warehouse (zone) | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| | Zone Type | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: receiving/storage/picking/shipping/quarantine/staging |
| | Zone (bin) | WarehouseZone | `SelectField` | COMPLIANT | `zoneOption` — name primary, code + type secondary |
| | Warehouse (bin) | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| **WarehousesPage** | Negative Stock Policy | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: inherit/allow/forbid |
| **StockMovementsPage** | Type Filter | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Enum: in/out/adjustment/transfer_in/transfer_out |
| **LocationsPage** | Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| **GeneralSettingsPage** | Default Warehouse | Warehouse | `SelectField` | COMPLIANT | Migrated 2026-09-16 — `SelectField` + `warehouseOption` (name primary, code + city secondary; value stays the warehouse id; "بدون مخزن افتراضي" placeholder preserves optional semantics) |

---

## Module: Sales

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **PriceListsPage** | Customer | Customer | `SelectField` | COMPLIANT | `customerOption` — name primary, code secondary; includes "سعر افتراضي — كل العملاء" wildcard |
| | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| **QuotationsPage** | Customer | Customer | `SelectField` | COMPLIANT | `customerOption` — name primary, code secondary |
| | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Cost Center | CostCenter | `SelectField` | COMPLIANT | `costCenterOption` — name primary, code + description |
| | Warehouse (convert) | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| | Cost Center (convert) | CostCenter | `SelectField` | COMPLIANT | `costCenterOption` — name primary, code + description |
| **SalesOrdersPage** | Delivery Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary (was native `<select>`, now migrated) |
| **DeliveriesPage** | Return NCR | NCR | Native `<select>` | COMPLIANT | Shows NCR number + title; internal ID not exposed |
| | Return Warehouse | Warehouse | Native `<select>` (table display) | INTENTIONAL_EXCEPTION | Table column display via `warehouseName` getter — read-only |

---

## Module: Quality

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **InspectionsPage** | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Reference (stock_lot) | StockLot | `SelectField` | COMPLIANT | `lotOption` — lot number primary, product + available qty + expiry |
| | Reference (serial_number) | SerialNumber | `SelectField` | COMPLIANT | `serialOption` — serial number primary, product + status secondary |
| | Reference (production_order) | ProductionOrder | `SelectField` | COMPLIANT | `productionOrderOption` — order number + product + qty + status |
| | Reference (purchase_receipt) | GoodsReceipt | `SelectField` | COMPLIANT | `goodsReceiptOption` — GR number + items count |
| | Inspector | User | `SelectField` | COMPLIANT | User display name |
| **NcrsPage** | Product | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty secondary |
| | Production Order | ProductionOrder | `SelectField` | COMPLIANT | `productionOrderOption` — order number + product + qty + status |
| | Goods Receipt | GoodsReceipt | `SelectField` | COMPLIANT | `goodsReceiptOption` — GR number + items count |
| | Reporter | User | `SelectField` | COMPLIANT | User display name |
| | Root Cause Category | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: process/material/equipment/human/design/supplier/other |
| | Disposition | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: rework/scrap/return_to_supplier/use_as_is |
| **CapasPage** | CAPA Type | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: corrective/preventive |
| | Source | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: ncr/audit/customer_feedback/internal_review/management_review/other |
| | Root Cause Category | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Same as NCRs |
| | Assigned To | User | `SelectField` | COMPLIANT | User display name |
| | Priority | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: low/medium/high/critical |
| | Verification Result | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: effective/not_effective |

---

## Module: Maintenance/Assets

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **WorkOrdersPage** | Asset | Asset | `SelectField` | COMPLIANT | `assetOption` — name primary, tag + location + status secondary |
| | Type | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: preventive/corrective/emergency |
| | Priority | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: low/medium/high/critical |
| | Assigned To | User | `SelectField` | COMPLIANT | User display name |
| | Spare Part (picker) | SparePart | `SelectField` | COMPLIANT | `productOption` with qty context — name primary, code + available qty |
| **SparePartsPage** | Category | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: mechanical/electrical/hydraulic/pneumatic/electronic/other |
| | Unit | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: pcs/m/kg/l/m2/m3 |
| | Supplier | Supplier | `SelectField` | COMPLIANT | `supplierOption` — name primary, code secondary |
| **AssetsPage** | Category | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: equipment/tooling/vehicle/it/facility/other |
| | Criticality | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: 1-5 |

---

## Module: Master Data

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **ProductsPage** | Category | Category | `SelectField` | COMPLIANT | Name only (categories have no code field) |
| | Unit | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: pcs/m/kg/l/m2/m3 |
| **CustomersPage** | Payment Terms | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: Net 30/Net 60/COD/etc. |
| **SuppliersPage** | Payment Terms | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Same as above |
| **WarehousesPage** | Negative Stock Policy | Enum (static) | `SelectField` | INTENTIONAL_EXCEPTION | Static: inherit/allow/forbid |
| **LocationsPage** | Warehouse | Warehouse | `SelectField` | COMPLIANT | `warehouseOption` — name primary, code + city secondary |
| **CategoriesPage** | Parent Category | Category | `SelectField` | COMPLIANT | Name only (categories have no code field) |

---

## Module: Documents

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **DocumentsPage** | Reference Type | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Static: product/customer/supplier/order/general |
| | Reference (product) | Product | `SelectField` | COMPLIANT | `productOption` — name primary, SKU + unit + qty |
| | Reference (customer) | Customer | `SelectField` | COMPLIANT | `customerOption` — name primary, code secondary |
| | Reference (supplier) | Supplier | `SelectField` | COMPLIANT | `supplierOption` — name primary, code secondary |
| | Reference (order) | ProductionOrder/SalesOrder | `SelectField` | COMPLIANT | `productionOrderOption`/`salesOrderOption` — prefixed "إنتاج:"/"بيع:" + number + context |

---

## Module: Admin/Settings

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **UsersPage** | Role | Role | `SelectField` | COMPLIANT | Role name only (roles have no code field) |
| **RolesPage** | Permissions | Permission | Checkbox grid | INTENTIONAL_EXCEPTION | Multi-select grid, not a dropdown |
| **GeneralSettingsPage** | Default Warehouse | Warehouse | `SelectField` | COMPLIANT | Migrated 2026-09-16 — same `SelectField` + `warehouseOption` as inventoried under Inventory/Warehouse (single shared page `src/modules/settings/pages/GeneralSettingsPage.tsx`) |
| **PageTemplate** | Page Size (pagination) | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Static: 10/20/50/100 |
| **PaginationControls** | Page Size | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Static: 10/20/50/100 |
| **AuditLogsPage** | Action Filter | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Static enum actions |
| | User Filter | User | `SelectField` | COMPLIANT | Migrated 2026-09-16 — `SelectField` + `userOption` (display name primary, email + role secondary); dropdown value is the user id and the filter resolves it back to the user email (`matchAuditUserFilter`, with id/email fallback for users outside the loaded page), so the same rows match as before |

---

## Module: Reports

| Page/Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **AccountingReportComponents** | Account (GL filter) | Account | `SelectField` | COMPLIANT | Migrated 2026-09-16 — `SelectField` + `accountOption` over posting accounts only (same `allowPosting` rule as before; value stays the account id; "جميع الحسابات" placeholder preserves the unfiltered state) |
| | Dunning Channel | Enum (static) | Native `<select>` | INTENTIONAL_EXCEPTION | Static: email/sms/letter/portal |

---

## Module: Components (Shared)

| Component | Selector Purpose | Entity | Selector Type | Classification | Notes |
|---|---|---|---|---|---|
| **SelectField (component)** | Rich dropdown | Any | Custom | COMPLIANT | Button + popover listbox; 2-line items (primary + secondary + code badge); search; keyboard nav; hidden native select for RHF |
| **ConfirmDialog** | Confirmation | N/A | Modal | INTENTIONAL_EXCEPTION | Not a business-record selector |
| **DetailsDrawer** | Detail view | Any | Drawer | INTENTIONAL_EXCEPTION | Read-only display |
| **BomRevisionsDialog** | BOM Revision | BOM | Dialog + list | COMPLIANT | Shows revision name + version + date |

---

## Summary by Classification

| Classification | Count | Percentage |
|---|---|---|
| **COMPLIANT** | 196 | 68% |
| **NEEDS_MIGRATION** | 0 | 0% |
| **INTENTIONAL_EXCEPTION** | 91 | 32% |
| **TOTAL** | 287 | 100% |

---

## NEEDS_MIGRATION Items — Migrated (2026-09-16, count now 0)

| # | Module | Page/Component | Selector | Entity | Migration |
|---|---|---|---|---|---|
| 1 | Accounting | AccountingSettingsPage | 19× Default Accounts | Account | ✅ Migrated to rich `SelectField` + `accountOption` |
| 2 | Procurement | RequisitionsPage | Supplier (PO creation) | Supplier | ✅ Migrated to `SelectField` + `supplierOption` |
| 3 | Inventory | GeneralSettingsPage | Default Warehouse | Warehouse | ✅ Migrated to `SelectField` + `warehouseOption` |
| 4 | Admin/Settings | GeneralSettingsPage | Default Warehouse | Warehouse | ✅ Same shared page as #3 — migrated |
| 5 | Admin/Settings | AuditLogsPage | User Filter | User | ✅ Migrated to `SelectField` + `userOption` (id→email resolution via `matchAuditUserFilter`) |
| 6 | Reports | AccountingReportComponents | Account (GL filter) | Account | ✅ Migrated to `SelectField` + `accountOption` |

**Total NEEDS_MIGRATION**: 0 — all 6 locations (19 account selects + 5 single selectors) are now COMPLIANT. No business-entity selector shows only an ID/code.

---

## INTENTIONAL_EXCEPTION Rationale Summary

| Category | Examples | Rationale |
|---|---|---|
| Status/State Filters | Invoice status, PO status, GR status, Delivery status, Payment status, Fiscal period status | User filters by enum, not selecting a business record |
| Pagination/Page Size | PageTemplate, PaginationControls | Configuration, not business record selection |
| Static Enums/Config | Payment method, tax type, CAPA type, root cause category, priority, unit, payment terms, warehouse policy | Fixed domain values, no persisted entity |
| Fiscal Period Filters | Period status, date range | Temporal filters, not entity selection |
| Payment Direction | PaymentsPage | Binary: receivable/payable |
| Read-Only Table Displays | RoutingsPage plant column, DeliveriesPage warehouse column, StockMovementsPage warehouse column | `warehouseName()` getter for display only, no selection |
| Non-Persisted Values | ConfirmDialog, DetailsDrawer | Not selectors |

---

## Verification Checklist

- [x] Source-tree grep for all selector patterns completed
- [x] Selector tests pass (`SelectField.test.tsx` 12/12, `selectLabels.test.ts` 17/17, `MigratedSelectors.test.tsx` 15/15)
- [x] Full test suite passes (see migration report 2026-09-16)
- [x] `tsc --noEmit` clean
- [x] `eslint` clean on all touched/migrated files (remaining `eslint src/` errors are pre-existing in untouched files: `ContextualError.tsx`, `SmartDefaultsService.ts`, plus the known `PaymentsPage` warning)
- [x] `npm run build` succeeds
- [x] All business-record selectors classified
- [x] NEEDS_MIGRATION count is 0 — all 6 locations verified COMPLIANT
- [x] INTENTIONAL_EXCEPTION justified per policy

---

## Next Steps (2026-09-16 — migration complete, no open items)

1. ~~Migrate 6 NEEDS_MIGRATION locations~~ — DONE (all COMPLIANT, count 0)
2. ~~Add `accountOption` usage to AccountingSettingsPage~~ — DONE (all 19 selects)
3. ~~Add regression tests~~ — DONE (`MigratedSelectors.test.tsx` 15/15 covering all 6 locations)