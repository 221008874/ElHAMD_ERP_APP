# Report A — Historical Backup Inventory (`scripts/backup-before-wipe.json`)

**Generated:** 2026-09-28T08:37:45.831Z
**Backup date:** 2026-09-17 (file `lastWrite` 2026-09-17T04:03:12Z)
**Format:** raw Firestore REST typed values — `{ "<collection>": [ { name, fields, createTime, updateTime } ] }`
**Size:** 2,145,737 bytes · **41 collections · 1,031 documents**

> This is the **only** recovery source. It is **not** a complete representation of the
> state at the time of the incident: the real business dataset was created on
> 2026-09-21/22, four days *after* this backup, and exists only in current production.

Timestamps below are shown as `seconds.nanoseconds` to preserve full precision.

## 1. Global authenticity classification

| Class | Documents |
|---|---|
| **REAL** business records | **6** |
| TEST FIXTURES | 803 |
| SYSTEM configuration | 58 |
| UNCLASSIFIED (transactional/audit, no name field) | 164 |
| **Total** | **1,031** |

| Collection | Docs | REAL | FIXTURE | SYSTEM | UNCLASSIFIED |
|---|---:|---:|---:|---:|---:|
| `accounting_settings` | 1 | 0 | 0 | 1 | 0 |
| `accounts` | 38 | 0 | 0 | 38 | 0 |
| `assets` | 1 | 0 | 1 | 0 | 0 |
| `audit_logs` | 632 | 0 | 510 | 0 | 122 |
| `boms` | 1 | 0 | 1 | 0 | 0 |
| `capas` | 1 | 0 | 1 | 0 | 0 |
| `categories` | 28 | 1 | 27 | 0 | 0 |
| `cost_centers` | 1 | 0 | 1 | 0 | 0 |
| `customer_invoices` | 1 | 0 | 1 | 0 | 0 |
| `customers` | 49 | 1 | 48 | 0 | 0 |
| `deliveries` | 1 | 0 | 0 | 0 | 1 |
| `depreciation_runs` | 2 | 0 | 2 | 0 | 0 |
| `document_counters` | 17 | 0 | 0 | 17 | 0 |
| `documents` | 2 | 0 | 0 | 0 | 2 |
| `fiscal_periods` | 2 | 0 | 0 | 2 | 0 |
| `goods_receipts` | 6 | 0 | 0 | 0 | 6 |
| `journal_entries` | 13 | 0 | 11 | 0 | 2 |
| `locations` | 25 | 1 | 24 | 0 | 0 |
| `maintenance_work_orders` | 1 | 0 | 1 | 0 | 0 |
| `mrp_planned_orders` | 1 | 0 | 1 | 0 | 0 |
| `mrp_results` | 1 | 0 | 1 | 0 | 0 |
| `mrp_runs` | 1 | 0 | 0 | 0 | 1 |
| `ncrs` | 2 | 0 | 2 | 0 | 0 |
| `payments` | 2 | 0 | 0 | 0 | 2 |
| `production_orders` | 2 | 0 | 0 | 0 | 2 |
| `production_routings` | 1 | 0 | 1 | 0 | 0 |
| `products` | 55 | 1 | 54 | 0 | 0 |
| `purchase_orders` | 14 | 0 | 7 | 0 | 7 |
| `purchase_requisitions` | 6 | 0 | 0 | 0 | 6 |
| `quality_inspections` | 2 | 0 | 2 | 0 | 0 |
| `quotations` | 1 | 0 | 1 | 0 | 0 |
| `sales_orders` | 1 | 0 | 1 | 0 | 0 |
| `spare_part_usage` | 1 | 0 | 0 | 0 | 1 |
| `spare_parts` | 1 | 0 | 1 | 0 | 0 |
| `stock_levels` | 4 | 0 | 3 | 0 | 1 |
| `stock_lots` | 4 | 0 | 0 | 0 | 4 |
| `stock_movements` | 7 | 0 | 0 | 0 | 7 |
| `supplier_invoices` | 1 | 0 | 1 | 0 | 0 |
| `suppliers` | 49 | 1 | 48 | 0 | 0 |
| `warehouses` | 52 | 1 | 51 | 0 | 0 |
| `work_centers` | 1 | 0 | 1 | 0 | 0 |

## 2. Per-collection detail

### `accounting_settings` — 1 document

Authenticity: **1** SYSTEM

| Field | Type | Filled |
|---|---|---:|
| `autoPostEnabled` | boolean | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `currency` | string | 1/1 |
| `defaultAccumulatedDepreciationAccountId` | string | 1/1 |
| `defaultBankAccountId` | string | 1/1 |
| `defaultCashAccountId` | string | 1/1 |
| `defaultCostOfGoodsSoldAccountId` | string | 1/1 |
| `defaultDepreciationExpenseAccountId` | string | 1/1 |
| `defaultDisposalGainLossAccountId` | string | 1/1 |
| `defaultFinishedGoodsAccountId` | string | 1/1 |
| `defaultInventoryAccountId` | string | 1/1 |
| `defaultLaborClearingAccountId` | string | 1/1 |
| `defaultManufacturingOverheadAccountId` | string | 1/1 |
| `defaultPayablesAccountId` | string | 1/1 |
| `defaultProductionVarianceAccountId` | string | 1/1 |
| `defaultReceivablesAccountId` | string | 1/1 |
| `defaultRetainedEarningsAccountId` | string | 1/1 |
| `defaultRevenueAccountId` | string | 1/1 |
| `defaultScrapAccountId` | string | 1/1 |
| `defaultWorkInProgressAccountId` | string | 1/1 |
| `fiscalYearStartMonth` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `updatedBy` | string | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `default` | — | — | 1788723231.579000000 | NhbwocCSrFTIFsYRKuKMbMu69d53 | SYSTEM |

### `accounts` — 38 documents

Authenticity: **38** SYSTEM

| Field | Type | Filled |
|---|---|---:|
| `accountType` | string | 38/38 |
| `allowPosting` | boolean | 38/38 |
| `cashFlowCategory` | null|string|null|null|null|null|null|string|string|string|null|null|null|null|null|null|null|null|null|string|null|string|null|null|string|null|string|string|string|string|string|string|string|null|null | 14/38 |
| `category` | null|string|string|string|string|string|string|string|null|string|string|string|null|string|string|string|null|null|string|string|null|string|null|string|string|null|string|null|string|string|string|string|string|string|string|string|string | 28/38 |
| `code` | string | 38/38 |
| `createdAt` | Timestamp | 38/38 |
| `deletedAt` | null | 0/38 |
| `description` | string|null|null|null|string|null|string|string|string|null|null|null|null|string|string|string|string|string|null|string|null|null|null|null|null|null|null|null|null|null|null|null|null|string|string|string|string|string | 16/38 |
| `isActive` | boolean | 38/38 |
| `isGroup` | boolean | 38/38 |
| `isInventory` | null|boolean|boolean|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null|null | 2/38 |
| `level` | Integer | 38/38 |
| `name` | string | 38/38 |
| `parentCode` | null|string|string|string|string|string|string|string|string|string|string|string|string|string|string|string|string|null|string|string|string|string|string|null|string|string|null|string|null|string|string|string|string|string|string|string|string|string | 33/38 |
| `updatedAt` | Timestamp | 38/38 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `1000` | code=1000 | الأصول | 1789239140.120000000 | — | SYSTEM |
| `1100` | code=1100 | الأصول المتداولة | 1789239140.120000000 | — | SYSTEM |
| `1110` | code=1110 | النقدية | 1789239140.120000000 | — | SYSTEM |
| `1120` | code=1120 | البنوك | 1789239140.120000000 | — | SYSTEM |
| `1130` | code=1130 | حسابات القبض | 1789239140.120000000 | — | SYSTEM |
| `1140` | code=1140 | المخزون | 1789239140.120000000 | — | SYSTEM |
| `1141` | code=1141 | المواد الخام | 1789239140.120000000 | — | SYSTEM |
| `1145` | code=1145 | المخزون تحت التشغيل (WIP) | 1789239140.120000000 | — | SYSTEM |
| `1150` | code=1150 | البضائع التامة الصنع | 1789239140.120000000 | — | SYSTEM |
| `1200` | code=1200 | الأصول غير المتداولة | 1789239140.120000000 | — | SYSTEM |
| `1210` | code=1210 | المباني | 1789239140.120000000 | — | SYSTEM |
| `1220` | code=1220 | الآلات والمعدات | 1789239140.120000000 | — | SYSTEM |
| `1230` | code=1230 | المركبات | 1789239140.120000000 | — | SYSTEM |
| `1290` | code=1290 | إهلاك الأصول الثابتة | 1789239140.120000000 | — | SYSTEM |
| `1291` | code=1291 | إهلاك المباني | 1789239140.120000000 | — | SYSTEM |
| `1292` | code=1292 | إهلاك الآلات والمعدات | 1789239140.120000000 | — | SYSTEM |
| `1293` | code=1293 | إهلاك المركبات | 1789239140.120000000 | — | SYSTEM |
| `2000` | code=2000 | الخصوم | 1789239140.120000000 | — | SYSTEM |
| `2100` | code=2100 | الخصوم المتداولة | 1789239140.120000000 | — | SYSTEM |
| `2110` | code=2110 | حسابات الدفع | 1789239140.120000000 | — | SYSTEM |
| `2120` | code=2120 | الاستحقاقات | 1789239140.120000000 | — | SYSTEM |
| `2200` | code=2200 | الخصوم غير المتداولة | 1789239140.120000000 | — | SYSTEM |
| `2210` | code=2210 | القروض طويلة الأجل | 1789239140.120000000 | — | SYSTEM |
| `3000` | code=3000 | حقوق الملكية | 1789239140.120000000 | — | SYSTEM |
| `3100` | code=3100 | رأس المال | 1789239140.120000000 | — | SYSTEM |
| `3200` | code=3200 | الأرباح المحتجزة | 1789239140.120000000 | — | SYSTEM |
| `4000` | code=4000 | الإيرادات | 1789239140.120000000 | — | SYSTEM |
| `4100` | code=4100 | إيرادات المبيعات | 1789239140.120000000 | — | SYSTEM |
| `5000` | code=5000 | المصروفات | 1789239140.120000000 | — | SYSTEM |
| `5100` | code=5100 | تكلفة البضاعة المباعة | 1789239140.120000000 | — | SYSTEM |
| `5200` | code=5200 | مصروفات التشغيل | 1789239140.120000000 | — | SYSTEM |
| `5300` | code=5300 | الرواتب والأجور | 1789239140.120000000 | — | SYSTEM |
| `5400` | code=5400 | الإيجار والمرافق | 1789239140.120000000 | — | SYSTEM |
| `5500` | code=5500 | مصروفات التصنيع | 1789239140.120000000 | — | SYSTEM |
| `5600` | code=5600 | البواقي الإنتاجية | 1789239140.120000000 | — | SYSTEM |
| `5700` | code=5700 | فروقات التكلفة الإنتاجية | 1789239140.120000000 | — | SYSTEM |
| `5800` | code=5800 | مصروف الإهلاك | 1789239140.120000000 | — | SYSTEM |
| `5900` | code=5900 | خسارة التخلص من الأصول | 1789239140.120000000 | — | SYSTEM |

### `assets` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `accumulatedDepreciation` | Integer | 1/1 |
| `assetTag` | string | 1/1 |
| `category` | string | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `criticality` | Integer | 1/1 |
| `currentValue` | Integer | 1/1 |
| `lastPreventiveMaintenance` | Timestamp | 1/1 |
| `manufacturer` | string | 1/1 |
| `name` | string | 1/1 |
| `operatingHours` | Integer | 1/1 |
| `purchaseCost` | Integer | 1/1 |
| `serialNumber` | string | 1/1 |
| `status` | string | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `usefulLifeYears` | Integer | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `UPLPPJSFzEIc9ndYXVzs` | name=IT0945 أصل-تدفق | IT0945 أصل-تدفق | 1789239942.023000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `audit_logs` — 632 documents

Authenticity: **510** FIXTURE · **122** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `action` | string | 632/632 |
| `details` | Map | 632/632 |
| `resource` | string | 632/632 |
| `resourceId` | string | 632/632 |
| `timestamp` | Timestamp | 632/632 |
| `userEmail` | string | 632/632 |
| `userId` | string | 632/632 |

**632 audit entries — aggregated rather than listed individually.** Schema and
full row-level data remain in the JSON backup.

| action | n |  | resource | n |  | author (userEmail) | n |
|---|---:|---|---|---:|---|---|---:|
| `create` | 296 |  | `customers` | 101 |  | ElhamdOwner@gmail.com | 482 |
| `soft-delete` | 129 |  | `suppliers` | 101 |  | elhamdowner@gmail.com | 132 |
| `update` | 78 |  | `products` | 84 |  | approver@uitest.local | 18 |
| `PO_CREATED` | 16 |  | `categories` | 80 |  |  |  |
| `PO_SENT` | 10 |  | `warehouses` | 80 |  |  |  |
| `PO_APPROVED` | 10 |  | `purchase_orders` | 36 |  |  |  |
| `REQUISITION_CREATED` | 9 |  | `locations` | 26 |  |  |  |
| `GOODS_RECEIPT_POSTED` | 8 |  | `purchase_requisitions` | 23 |  |  |  |
| `GOODS_RECEIPT_CREATED` | 8 |  | `goods_receipts` | 16 |  |  |  |
| `REQUISITION_APPROVED` | 7 |  | `production_orders` | 9 |  |  |  |
| `REQUISITION_SUBMITTED` | 7 |  | `journal_entries` | 8 |  |  |  |
| `start` | 4 |  | `documents` | 8 |  |  |  |
| `PAYMENT_POSTED` | 4 |  | `ncrs` | 7 |  |  |  |
| `complete` | 4 |  | `quality_inspections` | 6 |  |  |  |
| `JOURNAL_ENTRY_POSTED` | 3 |  | `payments` | 6 |  |  |  |
| `JOURNAL_ENTRY_CREATED` | 3 |  | `supplier_invoices` | 6 |  |  |  |
| `investigate` | 2 |  | `maintenance_work_orders` | 6 |  |  |  |
| `download` | 2 |  | `depreciation_runs` | 4 |  |  |  |
| `APPROVED` | 2 |  | `boms` | 4 |  |  |  |
| `COMPLETED` | 2 |  | `deliveries` | 3 |  |  |  |
| `ACTIVATED` | 2 |  | `sales_orders` | 3 |  |  |  |
| `mrp_run` | 2 |  | `assets` | 2 |  |  |  |
| `PAYMENT_CREATED` | 2 |  | `customer_invoices` | 2 |  |  |  |
| `JOURNAL_ENTRY_REVERSED` | 2 |  | `mrp_runs` | 2 |  |  |  |
| `convert_to_pr` | 2 |  | `spare_parts` | 2 |  |  |  |
| `INVOICE_CREATED` | 2 |  | `capas` | 2 |  |  |  |
| `DEPRECIATION_RUN_CREATED` | 2 |  | `mrp_planned_orders` | 2 |  |  |  |
| `STARTED` | 2 |  | `quotations` | 2 |  |  |  |
| `disposition` | 2 |  | `stock_lots` | 1 |  |  |  |
| `INVOICE_POSTED` | 2 |  |  |  |  |  |  |
| `DEPRECIATION_RUN_REVERSED` | 1 |  |  |  |  |  |  |
| `DEPRECIATION_RUN_POSTED` | 1 |  |  |  |  |  |  |
| `CUSTOMER_INVOICE_CREATED` | 1 |  |  |  |  |  |  |
| `INVOICE_MATCHED` | 1 |  |  |  |  |  |  |
| `complete_action` | 1 |  |  |  |  |  |  |
| `close` | 1 |  |  |  |  |  |  |
| `CONFIRMED` | 1 |  |  |  |  |  |  |
| `PRODUCTION_COMPLETED` | 1 |  |  |  |  |  |  |

### `boms` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `items` | Array<1> | 1/1 |
| `name` | string | 1/1 |
| `notes` | string | 1/1 |
| `productId` | string | 1/1 |
| `status` | string | 1/1 |
| `totalCost` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `version` | string | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `VAbrer57kCVPfctdfXsZ` | name=IT0945 BOM | IT0945 BOM | 1789239676.394000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `capas` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `actions` | Array<1> | 1/1 |
| `assignedTo` | string | 1/1 |
| `assignedToName` | string | 1/1 |
| `capaNumber` | string | 1/1 |
| `capaType` | string | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `description` | string | 1/1 |
| `ncrId` | string | 1/1 |
| `ncrNumber` | string | 1/1 |
| `priority` | string | 1/1 |
| `rootCause` | string | 1/1 |
| `rootCauseCategory` | string | 1/1 |
| `source` | string | 1/1 |
| `status` | string | 1/1 |
| `targetDate` | Timestamp | 1/1 |
| `title` | string | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `83OEH951u69StweCfEuR` | title=IT0947Q CAPA | IT0947Q CAPA | 1789240933.700000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `categories` — 28 documents

Authenticity: **27** FIXTURE · **1** REAL

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 28/28 |
| `createdBy` | string | 28/28 |
| `deletedAt` | Timestamp|null|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|null|null|Timestamp|Timestamp|null|Timestamp|Timestamp|Timestamp | 24/28 |
| `description` | string | 28/28 |
| `isActive` | boolean | 28/28 |
| `name` | string | 28/28 |
| `updatedAt` | Timestamp | 28/28 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `5bPlbN0MDdSS9ejshBFV` | name=UT4013 فئة-معدلة | UT4013 فئة-معدلة | 1789425621.479000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `8Dq63LUXm2ccwnp3UY1m` | name=UT1500 فئة-معدلة | UT1500 فئة-معدلة | 1789429118.401000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `BMsFO8wMfwb8N9qB8ysB` | name=IT0947 فئة-تدفق | IT0947 فئة-تدفق | 1789240729.448000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `BRP5ST0R2X3FzvlIBRUe` | name=UT1753 فئة-معدلة | UT1753 فئة-معدلة | 1789423128.775000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `D5R7KQdXuD2TD6inlTOy` | name=IT0947 فئة-معدلة | IT0947 فئة-معدلة | 1789240621.655000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `DdG3TUvhkZRRCsAgkSrP` | name=UT0235 فئة-معدلة | UT0235 فئة-معدلة | 1789426648.290000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `HATeNycjPoCl4Mbchm8u` | name=UT8113 فئة-معدلة | UT8113 فئة-معدلة | 1789428536.420000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `IERNPMlDgH0ZPRBgtY0L` | name=UT5229 فئة-معدلة | UT5229 فئة-معدلة | 1789427825.891000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `JU5YlRzknz1r4E2247A9` | name=UT7463 فئة-معدلة | UT7463 فئة-معدلة | 1789432395.611000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Od94OYHuRVn1Bbcb4duZ` | name=UT1738 فئة-معدلة | UT1738 فئة-معدلة | 1789422489.122000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `RNGxWwsYBUCAr3pBjkRm` | name=UT7414 فئة-معدلة | UT7414 فئة-معدلة | 1789421054.885000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `RluKBg1X11qzJt35AWz1` | name=UT9337 فئة-معدلة | UT9337 فئة-معدلة | 1789433616.591000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `WHfpEihlWKDDYrZK20uE` | name=IT0946 فئة-معدلة | IT0946 فئة-معدلة | 1789240130.000000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `WX5PQd1YdWOB8vBTU4lm` | name=UT6233 فئة-معدلة | UT6233 فئة-معدلة | 1789424513.409000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Z8VzMfJf7clyevcaLnMz` | name=UT3902 فئة-معدلة | UT3902 فئة-معدلة | 1789435161.223000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `aqlxIt9JGejEMaUFmz4r` | name=IT0945 فئة-معدلة | IT0945 فئة-معدلة | 1789239367.023000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `c4XGDss4rL7TkMyvrvto` | name=UT2608 فئة-معدلة | UT2608 فئة-معدلة | 1789431161.015000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `dCFVqpJyUij3wAzgS8zc` | name=UT2549 فئة-معدلة | UT2549 فئة-معدلة | 1789430490.115000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `fvSuLrmQMQPRUY4gomem` | name=UT0748 فئة-معدلة | UT0748 فئة-معدلة | 1789429768.673000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `lfcDcTXN994JltQMq8rw` | name=UT1099 فئة-معدلة | UT1099 فئة-معدلة | 1789434352.792000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `ngidfFKA5c0zO7UkBgrd` | name=IT0945 فئة-تدفق | IT0945 فئة-تدفق | 1789239473.839000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `tMxq4ThPbn9WbareVEKW` | name=IT0946 فئة-تدفق | IT0946 فئة-تدفق | 1789240237.863000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `uzSUj0XpbrDcWvHp5fhy` | name=UT9308 فئة-معدلة | UT9308 فئة-معدلة | 1789435727.129000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `wH1uCaUVSspjQ2TGUctv` | name=UT8201 فئة-معدلة | UT8201 فئة-معدلة | 1789431775.837000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `xQ0bDMNXEO1ITQNtqS0o` | name=المواد الخام | المواد الخام | 1789466368.516000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | REAL |
| `xrZkiTjYrJOnWOvsp31q` | name=UT8854 فئة-معدلة | UT8854 فئة-معدلة | 1789420752.767000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `y1U5AKzLWwd6elf5XUoz` | name=UT5755 فئة-معدلة | UT5755 فئة-معدلة | 1789423813.072000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `znNjZtHXnYmdBlz4UzPO` | name=UT8364 فئة-معدلة | UT8364 فئة-معدلة | 1789433025.953000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `cost_centers` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `code` | string | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `description` | string | 1/1 |
| `isActive` | boolean | 1/1 |
| `name` | string | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `DPnGQ2DUfbDYAiUkfyyl` | code=DEVUXC | DEV-UXCC | 1789431731.122000000 | service-account | FIXTURE |

### `customer_invoices` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `balance` | Integer | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `currency` | string | 1/1 |
| `customerId` | string | 1/1 |
| `customerName` | string | 1/1 |
| `customerTaxId` | string | 1/1 |
| `deliveryId` | string | 1/1 |
| `deliveryNumber` | string | 1/1 |
| `discountTotal` | Integer | 1/1 |
| `dueDate` | Timestamp | 1/1 |
| `exchangeRate` | Integer | 1/1 |
| `invoiceDate` | Timestamp | 1/1 |
| `invoiceNumber` | string | 1/1 |
| `lines` | Array<1> | 1/1 |
| `paidAmount` | Integer | 1/1 |
| `paymentTerms` | string | 1/1 |
| `postedEntryId` | string | 1/1 |
| `salesOrderId` | string | 1/1 |
| `salesOrderNumber` | string | 1/1 |
| `status` | string | 1/1 |
| `subtotal` | Integer | 1/1 |
| `taxTotal` | Integer | 1/1 |
| `total` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `VYADGilyKdhc0gT8QC0i` | invoiceNumber=CIN-000001 | — | 1789239815.896000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `customers` — 49 documents

Authenticity: **48** FIXTURE · **1** REAL

| Field | Type | Filled |
|---|---|---:|
| `address` | Map | 49/49 |
| `code` | string | 49/49 |
| `contactPerson` | string | 49/49 |
| `createdAt` | Timestamp | 49/49 |
| `createdBy` | string | 49/49 |
| `creditLimit` | Integer | 24/49 |
| `deletedAt` | null|Timestamp|Timestamp|null|null|null|null|null|null|null|Timestamp|null|null|null|Timestamp|null|Timestamp|Timestamp|null|Timestamp|Timestamp|Timestamp|null|Timestamp|Timestamp|Timestamp|null|null|null|Timestamp|Timestamp|null|Timestamp|Timestamp|Timestamp|null|Timestamp|Timestamp|null|null|null|null|Timestamp|null|Timestamp|Timestamp|Timestamp|null|Timestamp | 24/49 |
| `email` | string | 49/49 |
| `isActive` | boolean | 49/49 |
| `name` | string | 49/49 |
| `notes` | string | 49/49 |
| `paymentTerms` | string | 49/49 |
| `phone` | string | 49/49 |
| `taxId` | string | 49/49 |
| `updatedAt` | Timestamp | 49/49 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `0yT0LoqaZVVOK7myrhpA` | code=CUS-001 | UT1099 عميل-معدلة | 1789434389.432000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `4pqDvWE4ufwvzAnmzbqv` | code=CUS-001 | UT8364N عميل-حذف | 1789433103.987000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `5QMmhbe1UhgehArp6qax` | code=CUS-001 | IT0946N عميل-حذف | 1789240202.004000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `5U2IUbNStCT9PZcnqnF8` | code=CUS-001 | UT0748 عميل-معدلة | 1789429797.063000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `6MursyGkzI6PuGwhx7Gq` | code=CUS-001 | IT0946 عميل-معدلة | 1789240158.416000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `7pyq63Q0DzLo2SfGFVvc` | code=CUS-001 | UT1500 عميل-معدلة | 1789429146.617000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `9LX0OphMvLsFwteVeneO` | code=CUS-001 | UT7463 عميل-معدلة | 1789432422.167000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `9MMh3ORzJnpYuxFG6KTv` | code=CUS-001 | UT4013 عميل-معدلة | 1789425651.018000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `B0zq4buugknHZfEsFfwP` | code=CUS-003 | البان الخير | 1789466745.962000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | REAL |
| `BHGOqdwgomxHA42cWdXl` | code=CUS-001 | UT5755 عميل-معدلة | 1789423841.964000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `BPhoG3KOYfUQOfiWqcQL` | code=CUS-001 | UT1099N عميل-حذف | 1789434426.412000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `C7rtCayjoZRDXlOtUxST` | code=CUS-001 | UT8364 عميل-معدلة | 1789433053.407000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `DIWUCuioweUu6l5quWcx` | code=CUS-001 | UT8113 عميل-معدلة | 1789428564.754000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `EVOkK0J6CU6SydbQaslw` | code=CUS-001 | UT6233 عميل-معدلة | 1789424541.144000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `FM4s5qdd9LSi3z8IP3I0` | code=CUS-001 | IT0947N عميل-حذف | 1789240693.882000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `GPWiGtd4q5QRPh1tkBWO` | code=CUS-001 | UT9308 عميل-معدلة | 1789435755.734000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Gb4SIeqmDaR2hYocqEvI` | code=CUS-001 | UT1738N عميل-حذف | 1789422563.371000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Gk7NJ7TTJTFC83PDs6sQ` | code=CUS-001 | UT4013N عميل-حذف | 1789425697.695000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `IwcbPDwRt2PZIIZZhu02` | code=CUS-001 | UT9337 عميل-معدلة | 1789433644.538000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `JHu7odJH2oGdzsybqIEI` | code=CUS-001 | UT2549N عميل-حذف | 1789430568.304000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `K7O3SwqN2SVjjysgr45j` | code=CUS-001 | UT7463N عميل-حذف | 1789432468.776000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Ks9zCosCuz0Mx5JxUwaa` | code=CUS-001 | UT0235N عميل-حذف | 1789426719.979000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `LXMhgZB6Cv35IXv8plSF` | code=CUS-001 | UT8854 عميل-معدلة | 1789420780.187000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `LxjOuxr7k1NFwI4OsVAp` | code=CUS-001 | UT0748N عميل-حذف | 1789429838.806000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `MT0GWEbmBIKag6D1vMZu` | code=CUS-001 | UT5229N عميل-حذف | 1789427893.061000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `NJJyqCvoZezqwFuf6DUU` | code=CUS-001 | UT5755N عميل-حذف | 1789423888.857000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `NbuN8fwslOlMXtBxHflV` | code=CUS-001 | UT8201 عميل-معدلة | 1789431802.748000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `QPHt6AAfAUfVPcbPaMRb` | code=CUS-001 | UT1753 عميل-معدلة | 1789423156.956000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Tk6N8cvhHc7nbJsqY1ak` | code=CUS-002 | UT3902 عميل-معدلة | 1789435203.080000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `UEW8AeLVn6nH6sf8ylZU` | code=CUS-001 | UT1753N عميل-حذف | 1789423197.196000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `UMaEMobSGNvmjSy6nzMq` | code=CUS-001 | UT7414N عميل-حذف | 1789421127.938000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Xu3WLE8ynmdW9hIb2DrZ` | code=CUS-001 | UT7414 عميل-معدلة | 1789421081.626000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `bypczOd9d5UlJPR66MK5` | code=CUS-001 | UT1500N عميل-حذف | 1789429193.901000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `ddt6JjXezZYqjZLj02qB` | code=CUS-001 | UT8113N عميل-حذف | 1789428605.666000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `eQfA4TJco8NQV1cKVT05` | code=CUS-001 | UT8201N عميل-حذف | 1789431843.295000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `f2E1qMDuii1yZfWJcslm` | code=CUS-001 | IT0945 عميل-معدلة | 1789239393.913000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `fIPlAyg7FfjYQRaFrHf2` | code=CUS-001 | UT9308N عميل-حذف | 1789435797.527000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `gFTjoNN1W1SMyDTOJHWM` | code=CUS-001 | IT0945N عميل-حذف | 1789239438.919000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `hT7THJpUdweJvjk2opb5` | code=CUS-001 | UT5229 عميل-معدلة | 1789427852.928000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `hjT0xjtM0j1v0c2nrm1S` | code=CUS-001 | UT0235 عميل-معدلة | 1789426675.617000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `kSl4MLRki3PgKRwgcGCt` | code=CUS-001 | IT0947 عميل-معدلة | 1789240649.406000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `n9Hnd3fZr7iLefiFncRN` | code=CUS-001 | UT1738 عميل-معدلة | 1789422516.028000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `orvWTwRsphMTLdXRWhYa` | code=CUS-003 | UT3902N عميل-حذف | 1789435288.783000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `qntE6zCvmOWu3VH8WeEf` | code=CUS-001 | UT2549 عميل-معدلة | 1789430518.913000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `u8fZxG0Huwyavf05rCL9` | code=CUS-001 | UT2608N عميل-حذف | 1789431227.025000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `uNmkQf4x6Dl7bkDZbQUP` | code=CUS-001 | UT9337N عميل-حذف | 1789433683.547000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `uovpOBVvD0J4WthAXp9d` | code=CUS-001 | UT8854N عميل-حذف | 1789420823.575000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `wUNAMEpbo6LwmQvbAtej` | code=CUS-001 | UT2608 عميل-معدلة | 1789431188.102000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `z4G2XgnnBZgjhbikexnN` | code=CUS-001 | UT6233N عميل-حذف | 1789424581.823000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `deliveries` — 1 document

Authenticity: **1** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `customerId` | string | 1/1 |
| `deliveredBy` | string | 1/1 |
| `deliveryNumber` | string | 1/1 |
| `items` | Array<1> | 1/1 |
| `recipient` | string | 1/1 |
| `salesOrderId` | string | 1/1 |
| `status` | string | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `warehouseId` | string | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `hr1vxOfHKfZocUgjv1FS` | status=completed | — | 1789239794.333000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `depreciation_runs` — 2 documents

Authenticity: **2** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 2/2 |
| `createdBy` | string | 2/2 |
| `journalEntryId` | string | 1/2 |
| `lines` | Array<1> | 2/2 |
| `notes` | string | 2/2 |
| `period` | string | 2/2 |
| `runDate` | Timestamp | 2/2 |
| `runNumber` | string | 2/2 |
| `status` | string | 2/2 |
| `totalAmount` | Double | 2/2 |
| `updatedAt` | Timestamp | 2/2 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `DDihBdpQxrEFvzy7WHjE` | status=reversed | — | 1789239961.934000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `gmH2qfsUGLFQnvzU8L7f` | status=draft | — | 1789238955.180000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `document_counters` — 17 documents

Authenticity: **17** SYSTEM

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 17/17 |
| `createdBy` | string | 17/17 |
| `updatedAt` | Timestamp | 17/17 |
| `value` | Integer | 17/17 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `CAPA` | — | — | 1789240933.616000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `CIN` | — | — | 1789239837.258000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `DEL` | — | — | 1789239793.721000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `DR` | — | — | 1789239961.857000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `GR` | — | — | 1789435937.050000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `JE` | — | — | 1789435969.343000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `MRP` | — | — | 1789239761.484000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `NCR` | — | — | 1789240872.554000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `PR` | — | — | 1789467863.613000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `PY` | — | — | 1789239844.601000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `QI` | — | — | 1789240860.821000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `QTE` | — | — | 1789239776.307000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `SI` | — | — | 1789239564.225000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `SO` | — | — | 1789239781.498000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `maintenance_work_orders` | — | — | 1789239951.470000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `production_orders` | — | — | 1789239755.759000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |
| `purchase_orders` | — | — | 1789467926.724000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | SYSTEM |

### `documents` — 2 documents

Authenticity: **2** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 2/2 |
| `createdBy` | string | 2/2 |
| `deletedAt` | Timestamp | 2/2 |
| `mimeType` | string | 2/2 |
| `module` | string | 2/2 |
| `name` | string | 2/2 |
| `referenceId` | string | 2/2 |
| `referenceType` | string | 2/2 |
| `repositoryPath` | string | 2/2 |
| `size` | Integer | 2/2 |
| `type` | string | 2/2 |
| `updatedAt` | Timestamp | 2/2 |
| `uploadedBy` | string | 2/2 |
| `url` | string | 2/2 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `Vs1tpCLOO3BLkOgFhKc1` | name=tsod-1.01.pdf | tsod-1.01.pdf | 1789524882.199000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `dVVTnYpOn7HG6pzDJEWp` | name=Screenshot 2026-08-24 212852.png | Screenshot 2026-08-24 212852.png | 1789524928.668000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `fiscal_periods` — 2 documents

Authenticity: **2** SYSTEM

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 2/2 |
| `endDate` | Timestamp | 2/2 |
| `granularity` | string | 2/2 |
| `name` | string | 2/2 |
| `periodNumber` | string | 2/2 |
| `startDate` | Timestamp | 2/2 |
| `status` | string | 2/2 |
| `updatedAt` | Timestamp | 2/2 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `2026` | periodNumber=2026 | 2026 | 1789239140.120000000 | — | SYSTEM |
| `2027` | periodNumber=2027 | 2027 | 1789239140.120000000 | — | SYSTEM |

### `goods_receipts` — 6 documents

Authenticity: **6** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `costCenterId` | string | 2/6 |
| `createdAt` | Timestamp | 6/6 |
| `createdBy` | string | 6/6 |
| `grNumber` | string | 6/6 |
| `items` | Array<1> | 6/6 |
| `landedCosts` | Array<0> | 2/6 |
| `notes` | string | 6/6 |
| `postedAt` | Timestamp | 4/6 |
| `purchaseOrderId` | string | 6/6 |
| `receivedBy` | string | 6/6 |
| `status` | string | 6/6 |
| `updatedAt` | Timestamp | 6/6 |
| `warehouseId` | string | 6/6 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `4AZ4yfiOOG4ciJotByLY` | status=posted | — | 1789240311.741000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `65S5Qzt6dq08PCBuI0Xs` | status=draft | — | 1789435468.428000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `EJ0nDHPqRnyaF7lj5rKk` | status=posted | — | 1789240802.060000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `GZ6TEujaK748CdePxuJ3` | status=draft | — | 1789435937.888000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `Yq24RQ8Ik5NcBFs9Eg41` | status=posted | — | 1789239558.121000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `e0NLAoLLlTPGXL1Ln8Up` | status=posted | — | 1789239893.869000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `journal_entries` — 13 documents

Authenticity: **11** FIXTURE · **2** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 13/13 |
| `createdBy` | string | 13/13 |
| `currency` | string | 13/13 |
| `description` | string | 13/13 |
| `entryDate` | Timestamp | 13/13 |
| `entryNumber` | string | 13/13 |
| `lines` | Array<2>|Array<4>|Array<2>|Array<2>|Array<2>|Array<2>|Array<2>|Array<2>|Array<2>|Array<2>|Array<2>|Array<2>|Array<2> | 13/13 |
| `reversedByEntryId` | string | 2/13 |
| `reversesEntryId` | string | 2/13 |
| `sourceDocumentId` | string | 13/13 |
| `sourceDocumentType` | string | 13/13 |
| `sourceModule` | string | 13/13 |
| `status` | string | 13/13 |
| `totalCredit` | Integer|Double|Integer|Double|Integer|Integer|Integer|Integer | 13/13 |
| `totalDebit` | Integer|Double|Integer|Double|Integer|Integer|Integer|Integer | 13/13 |
| `updatedAt` | Timestamp | 13/13 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `2br7ZLA2NAsZoUNjQXXt` | entryNumber=JE-000008 | — | 1789239740.466000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `8oK9F4ykexvSME4fyOsE` | entryNumber=JE-000010 | — | 1789239807.137000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `99zZWD3mTixDrFQF9nIp` | entryNumber=JE-000006 | — | 1789239630.236000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `9WLtQk9UdRhhWKuf0aKm` | entryNumber=JE-000005 | — | 1789239630.237000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `CRLDUDeRlEJ56uawo8xK` | entryNumber=JE-000004 | — | 1789239577.354000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `FEUuwvL6lT2maeWRYnzV` | entryNumber=JE-000009 | — | 1789239745.514000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `FVx63SclJIwwiabiecDw` | entryNumber=JE-000014 | — | 1789239974.194000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `JtLy1ZZ3RfmQdDTkHoU0` | entryNumber=JE-000007 | — | 1789239659.253000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `L8HTjI45QOYLuJoJfIy3` | entryNumber=JE-000013 | — | 1789239967.306000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `NCR0uu32wxhbNiZLEHBZ` | entryNumber=JE-000011 | — | 1789239857.700000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `SeKTnj8JS97qCte9D6rd` | entryNumber=JE-000015 | — | 1789240355.489000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `UMSpAWDC7lI7q6lzcfZd` | entryNumber=JE-000016 | — | 1789240897.243000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `kx6TavebAfa616YfdhZ4` | entryNumber=JE-000012 | — | 1789239936.531000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `locations` — 25 documents

Authenticity: **24** FIXTURE · **1** REAL

| Field | Type | Filled |
|---|---|---:|
| `code` | string | 25/25 |
| `createdAt` | Timestamp | 25/25 |
| `createdBy` | string | 25/25 |
| `deletedAt` | null | 0/25 |
| `isActive` | boolean | 25/25 |
| `name` | string | 25/25 |
| `notes` | string | 25/25 |
| `updatedAt` | Timestamp | 25/25 |
| `warehouseId` | string | 25/25 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `01VlOMQn75Av3pgJuXFe` | code=LOC-001 | UT1738 مكان | 1789422534.169000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `1Tj4QtMBLEZs9TK1O2yG` | code=LOC-001 | UT0235 مكان | 1789426690.349000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `4ScYhFysgSMtP1K8MiyN` | code=LOC-001 | IT0945 مكان | 1789239409.318000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `84d00JeGtZ0DCVHbAaDr` | code=LOC-001 | UT1753 مكان | 1789423175.857000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `9a7VKgisep3QfZvbslT0` | code=LOC-001 | UT2549 مكان | 1789430536.714000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `9sUm4Cb55twhJtUXN4og` | code=LOC-001 | UT9308 مكان | 1789435773.729000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `BNmXlpw4zmyGAhL25YOk` | code=LOC-001 | UT8113 مكان | 1789428582.733000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `I2V2bcM59cKf88AkXRSK` | code=LOC-001 | UT5229 مكان | 1789427871.259000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `K9oJ0oaMbFzKEHerHqEF` | code=LOC-001 | UT2608 مكان | 1789431204.938000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `LTRUHDgGEWuibQvOjomz` | code=LOC-001 | UT5755 مكان | 1789423859.099000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `MYy6Uwy0HK8O95CtCGzv` | code=LOC-002 | UT3902 مكان | 1789435233.150000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `NjGof5mVy0a3rqqa607F` | code=LOC-001 | UT7463 مكان | 1789432439.057000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Nsx0at1TaVpP2OMzTYnj` | code=LOC-001 | UT8364 مكان | 1789433071.593000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `SAwp9u2clHNR4hcZv2hM` | code=LOC-001 | IT0947 مكان | 1789240665.998000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `SLROCbXy2MDECo7RP2Fu` | code=LOC-001 | UT8201 مكان | 1789431820.780000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `UDtCXAxbL1uZ6SHiTAFK` | code=LOC-001 | UT0748 مكان | 1789429816.963000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `UgOduajntxTnnFpGcEcX` | code=LOC-001 | UT4013 مكان | 1789425667.966000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `ZXH31dMXCUh46yhjdsqS` | code=LOC-001 | UT1500 مكان | 1789429163.880000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `gLgLsdoCBVknmgyPGsOV` | code=LOC-001 | UT1099 مكان | 1789434405.250000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `gRGFdxcsJ7xUG8PLTgOL` | code=LOC-001 | UT7414 مكان | 1789421097.896000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `qy3xk72UbU0KWuS8jsW2` | code=LOC-001 | UT6233 مكان | 1789424558.965000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `sVGGGl9FRPabml1GWlZ7` | code=LOC-001 | IT0946 مكان | 1789240173.470000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `tkHjWZXxQ4VFfIIu4rQU` | code=LOC-001 | UT8854 مكان | 1789420799.874000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `vca6mmrp5GSEj823QLor` | code=LOC-003 | مواد خام | 1789466870.482000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | REAL |
| `zGIhbio2DLaVwWw1ZcOT` | code=LOC-001 | UT9337 مكان | 1789433663.229000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `maintenance_work_orders` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `assetId` | string | 1/1 |
| `assetName` | string | 1/1 |
| `assetTag` | string | 1/1 |
| `completedDate` | Timestamp | 1/1 |
| `completionNotes` | string | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `description` | string | 1/1 |
| `estimatedDurationMinutes` | Integer | 1/1 |
| `maintenanceType` | string | 1/1 |
| `partsUsed` | Array<1> | 1/1 |
| `priority` | string | 1/1 |
| `scheduledDate` | Timestamp | 1/1 |
| `startedDate` | Timestamp | 1/1 |
| `status` | string | 1/1 |
| `tasks` | Array<0> | 1/1 |
| `title` | string | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `workOrderNumber` | string | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `65wA2OBQkDjTqKmo7hGA` | title=IT0945F أمر | IT0945F أمر | 1789239951.529000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `mrp_planned_orders` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `leadTimeDays` | Integer | 1/1 |
| `mrpRunId` | string | 1/1 |
| `orderNumber` | string | 1/1 |
| `prNumber` | string | 1/1 |
| `productCode` | string | 1/1 |
| `productId` | string | 1/1 |
| `productName` | string | 1/1 |
| `purchaseRequisitionId` | string | 1/1 |
| `quantity` | Integer | 1/1 |
| `requiredByDate` | Timestamp | 1/1 |
| `sourceOrderIds` | Array<1> | 1/1 |
| `status` | string | 1/1 |
| `suggestedOrderDate` | Timestamp | 1/1 |
| `totalCost` | Integer | 1/1 |
| `unit` | string | 1/1 |
| `unitCost` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `0FAer59m4vK5GnxzosgV` | productCode=PRD-001 | — | 1789239763.712000000 |  | FIXTURE |

### `mrp_results` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `availableStock` | Integer | 1/1 |
| `bomId` | string | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `disposition` | string | 1/1 |
| `grossRequirement` | Integer | 1/1 |
| `leadTimeDays` | Integer | 1/1 |
| `mrpRunId` | string | 1/1 |
| `netRequirement` | Integer | 1/1 |
| `orderDueDate` | Timestamp | 1/1 |
| `orderNumber` | string | 1/1 |
| `orderReleaseDate` | Timestamp | 1/1 |
| `productCode` | string | 1/1 |
| `productId` | string | 1/1 |
| `productionOrderId` | string | 1/1 |
| `productName` | string | 1/1 |
| `reservedStock` | Integer | 1/1 |
| `shortageCost` | Integer | 1/1 |
| `suggestedOrderQuantity` | Integer | 1/1 |
| `unit` | string | 1/1 |
| `unitCost` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `VACOCgnQ03bGQsT3moEt` | productCode=PRD-001 | — | 1789239763.712000000 |  | FIXTURE |

### `mrp_runs` — 1 document

Authenticity: **1** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `completedAt` | Timestamp | 1/1 |
| `componentsAnalyzed` | Integer | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `lowStockItems` | Integer | 1/1 |
| `plannedOrdersGenerated` | Integer | 1/1 |
| `productionOrdersProcessed` | Integer | 1/1 |
| `runNumber` | string | 1/1 |
| `shortagesFound` | Integer | 1/1 |
| `startedAt` | Timestamp | 1/1 |
| `status` | string | 1/1 |
| `summary` | Map | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `92acXruBGwlUmYJX9EmC` | status=completed | — | 1789239762.098000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `ncrs` — 2 documents

Authenticity: **2** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `affectedQuantity` | Integer | 2/2 |
| `createdAt` | Timestamp | 2/2 |
| `createdBy` | string | 2/2 |
| `description` | string | 2/2 |
| `disposition` | string | 2/2 |
| `dispositionBy` | string | 2/2 |
| `dispositionDate` | Timestamp | 2/2 |
| `goodsReceiptId` | string | 1/2 |
| `lotNumber` | string | 1/2 |
| `ncrNumber` | string | 2/2 |
| `productCode` | string | 2/2 |
| `productId` | string | 2/2 |
| `productName` | string | 2/2 |
| `reportedBy` | string | 2/2 |
| `reportedByName` | string | 2/2 |
| `reportedDate` | Timestamp | 2/2 |
| `rootCause` | string | 2/2 |
| `rootCauseCategory` | string | 2/2 |
| `severity` | string | 2/2 |
| `source` | string | 2/2 |
| `status` | string | 2/2 |
| `title` | string | 2/2 |
| `updatedAt` | Timestamp | 2/2 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `JSVEvlxG7AZUrWhFqlQC` | title=عدم مطابقة من الفحص QI-000001 | عدم مطابقة من الفحص QI-000001 | 1789240822.433000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `McsifLLVWbdmMrM5rB6e` | title=عدم مطابقة من الفحص QI-000002 | عدم مطابقة من الفحص QI-000002 | 1789240872.737000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `payments` — 2 documents

Authenticity: **2** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `accountCode` | string | 2/2 |
| `accountId` | string | 2/2 |
| `accountName` | string | 2/2 |
| `allocations` | Array<1> | 2/2 |
| `amount` | Integer | 2/2 |
| `baseAmount` | Integer | 2/2 |
| `counterpartyId` | string | 2/2 |
| `counterpartyName` | string | 2/2 |
| `counterpartyType` | string | 2/2 |
| `createdAt` | Timestamp | 2/2 |
| `createdBy` | string | 2/2 |
| `currency` | string | 2/2 |
| `description` | string | 2/2 |
| `direction` | string | 2/2 |
| `exchangeRate` | Integer | 2/2 |
| `method` | string | 2/2 |
| `paymentDate` | Timestamp | 2/2 |
| `paymentNumber` | string | 2/2 |
| `postedEntryId` | string | 2/2 |
| `reference` | string | 2/2 |
| `status` | string | 2/2 |
| `totalAllocated` | Integer | 2/2 |
| `unallocatedAmount` | Integer | 2/2 |
| `updatedAt` | Timestamp | 2/2 |
| `valueDate` | Timestamp | 2/2 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `m1SFaWCuvPQQT2YfIWOS` | status=posted | — | 1789239846.774000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `njelJuvYA7eJNskQmVPh` | status=posted | — | 1789239639.212000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `production_orders` — 2 documents

Authenticity: **2** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `bomId` | string | 2/2 |
| `completionEntryId` | string | 1/2 |
| `createdAt` | Timestamp | 2/2 |
| `createdBy` | string | 2/2 |
| `endDate` | Timestamp | 1/2 |
| `materialIssueEntryId` | string | 1/2 |
| `notes` | string | 2/2 |
| `orderNumber` | string | 2/2 |
| `producedQuantity` | Integer | 2/2 |
| `productId` | string | 2/2 |
| `productionVariance` | Integer | 1/2 |
| `quantity` | Integer | 2/2 |
| `status` | string | 2/2 |
| `totalLaborCost` | Integer | 1/2 |
| `totalMaterialCost` | Integer | 1/2 |
| `totalOverheadCost` | Integer | 1/2 |
| `totalProductionCost` | Integer | 1/2 |
| `unitCost` | Integer | 1/2 |
| `updatedAt` | Timestamp | 2/2 |
| `updatedBy` | string | 1/2 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `dTWQheYZQH0LvIGT6SoN` | orderNumber=PO-000004 | — | 1789239756.601000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `zsXMLkFjzJmZYdk8lDtL` | orderNumber=PO-000003 | — | 1789239717.130000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `production_routings` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `estimatedCostPerUnit` | Integer | 1/1 |
| `name` | string | 1/1 |
| `productId` | string | 1/1 |
| `status` | string | 1/1 |
| `steps` | Array<1> | 1/1 |
| `totalLeadTime` | Integer | 1/1 |
| `totalRunTime` | Integer | 1/1 |
| `totalSetupTime` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `version` | string | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `hn8M08gndtRwyeavHhs2` | name=IT0945 مسار | IT0945 مسار | 1789239671.220000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `products` — 55 documents

Authenticity: **54** FIXTURE · **1** REAL

| Field | Type | Filled |
|---|---|---:|
| `abcClass` | string | 1/55 |
| `barcode` | string | 55/55 |
| `categoryId` | string | 55/55 |
| `code` | string | 55/55 |
| `createdAt` | Timestamp | 55/55 |
| `createdBy` | string | 55/55 |
| `deletedAt` | Timestamp|null|Timestamp|null|null|null|null|null|null|Timestamp|Timestamp|null|Timestamp|null|null|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|null|Timestamp|null|Timestamp|Timestamp|null|Timestamp|null|null|null|Timestamp|Timestamp|null|null|Timestamp|null|null|Timestamp|Timestamp|null|null|null|null|null|null|null|null|null|null|Timestamp|null|Timestamp | 24/55 |
| `description` | string | 55/55 |
| `isActive` | boolean | 55/55 |
| `name` | string | 55/55 |
| `notes` | string | 55/55 |
| `unit` | string | 55/55 |
| `updatedAt` | Timestamp | 55/55 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `0C2KxP87PrrTd0k69Cak` | code=PRD-001 | UT1099N منتج-حذف | 1789434410.921000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `1UJ1ja4iqFJDFIsJcx1x` | code=PRD-001 | UT9308N منتج-حذف | 1789435780.838000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `4KdAptC938n4KFEuj1aA` | code=PRD-001 | IT0946 منتج-نهائي | 1789240247.908000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `4T4iZMxyqzYY0ZYsBIPP` | code=PRD-001 | UT8201N منتج-حذف | 1789431827.131000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `5O7VsXVja4uNZZVdJCm0` | code=PRD-001 | UT1500 منتج | 1789429125.901000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `5WnRxodhsjQSEK9BmRp8` | code=PRD-001 | UT1738 منتج | 1789422496.895000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `5d1G0kx5S6TFHnm6CSye` | code=PRD-001 | UT8201 منتج | 1789431782.799000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `5wn7zAt3tW2sIBQJDbSM` | code=PRD-001 | UT9337 منتج | 1789433625.035000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `6HF43n18sPPnDhL6W9oJ` | code=PRD-001 | UT8113 منتج | 1789428544.186000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `6tvOS6rbmLbOmIPmMEme` | code=PRD-001 | UT8854 منتج | 1789420760.588000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `93xVcOKBDZfvZYr6x5CR` | code=PRD-001 | IT0947N منتج-حذف | 1789240670.776000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `AUs3wMsbmLsSLcPjPpLK` | code=PRD-001 | UT1500N منتج-حذف | 1789429169.905000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `AoxPZJqfjdglqI5V5EWM` | code=PRD-001 | UT5229 منتج | 1789427833.082000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `BpFWrCYSmfEDyXrH9n36` | code=PRD-004 | UT3902N منتج-حذف | 1789435244.044000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `CYof2GlE1s3wIpoNAHh5` | code=PRD-001 | UT4013 منتج | 1789425629.656000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `CrMHseREL0bkJWaVj9dG` | code=PRD-001 | UT1753 منتج | 1789423136.797000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `DLrGqWggwYkdoY9GBs3X` | code=PRD-001 | IT0946N منتج-حذف | 1789240178.657000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `EyjQeYqdOq8RPlmLeZIt` | code=PRD-001 | UT5755N منتج-حذف | 1789423864.222000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `FQenKCvLNOJyeUTK1VGh` | code=PRD-001 | UT5229N منتج-حذف | 1789427876.526000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `GMBYKPZhgYKl01rnERRU` | code=PRD-001 | UT6233N منتج-حذف | 1789424564.074000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `IPaaO8ibs5yUQnL9BebM` | code=PRD-001 | UT8113N منتج-حذف | 1789428588.041000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `KDLZXnzSWWOSXZ3hyP6X` | code=PRD-001 | UT0235N منتج-حذف | 1789426695.192000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `LYJLo6fls1LKeADihJQ3` | code=PRD-001 | UT0748N منتج-حذف | 1789429822.797000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `LhGDMeilZ6QFNR9BJ4vE` | code=PRD-001 | IT0946 خامة | 1789240242.427000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `LvWZplOJGvjuAe8SlLao` | code=PRD-001 | UT2608N منتج-حذف | 1789431209.716000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `M4JdmVqBb7Iau7MYUYq4` | code=PRD-001 | UT7414 منتج | 1789421062.027000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `N1YZMBbUezn0KPvWrRIx` | code=PRD-001 | UT8364N منتج-حذف | 1789433076.664000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `O95w2Y6rsiiPOmZ3AyhP` | code=PRD-001 | UT9337N منتج-حذف | 1789433668.019000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `PSh5MXERLS2e6eTFeS3Q` | code=PRD-001 | UT8364 منتج | 1789433033.075000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `PkTRoioIQc6hqR8fnTYN` | code=PRD-001 | UT1753N منتج-حذف | 1789423180.671000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `QRo3UzUsxMv3cmVAIXSF` | code=PRD-001 | IT0945 منتج | 1789239374.747000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `QSHgySoAOw759ggrJFxW` | code=PRD-002 | UT1099 منتج | 1789434367.473000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `TvDdi10LhbHaPnSYco19` | code=PRD-001 | UT0748 منتج | 1789429776.795000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `U1HYBk8K6H26jzaZzR4n` | code=PRD-001 | UT2549N منتج-حذف | 1789430542.116000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `YnTpEPWkjql6EMY9G9aZ` | code=PRD-001 | UT7414N منتج-حذف | 1789421102.669000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `YpFpmOfOmXMp4yfoUGpN` | code=PRD-001 | IT0946 منتج | 1789240137.796000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `aAXpJPfRoBIlVEp7Hd9y` | code=PRD-001 | UT2608 منتج | 1789431168.577000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `aPHpCmdIYmgrDe72XqCm` | code=PRD-001 | UT4013N منتج-حذف | 1789425672.447000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `bjhryNZOHYUNtEO4oGMp` | code=PRD-001 | UT2549 منتج | 1789430499.429000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `cExJiu7CsVCfHgIXirWS` | code=PRD-004 | بي جي بي ار | 1789466434.734000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | REAL |
| `dY3qudUsI79Y0brUu89h` | code=PRD-001 | IT0945N منتج-حذف | 1789239415.377000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `fAcJRTZhEUGw2W8xURUr` | code=PRD-001 | UT8854N منتج-حذف | 1789420804.881000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `hN5tHrV9xwvEiJGMxjPU` | code=PRD-003 | UT3902 منتج | 1789435171.929000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `haxp4ueUNFzmYUr6iR38` | code=PRD-001 | IT0947 منتج-نهائي | 1789240739.551000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `i4mio6KHio7zcCAdChLB` | code=PRD-001 | UT0235 منتج | 1789426655.175000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `iEXXYCS8Glb1R4UxMwQj` | code=PRD-001 | UT7463 منتج | 1789432402.541000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `jA695yHJQ4AjhYoqhQoz` | code=PRD-001 | IT0947 منتج | 1789240629.395000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `jOVBAIWJdl68cFelMmkw` | code=PRD-001 | IT0947 خامة | 1789240734.013000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `l667DEEPr966SwAjWFGp` | code=PRD-001 | UT5755 منتج | 1789423820.900000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `lFl9lpctPQnZT01oAeGI` | code=PRD-001 | UT6233 منتج | 1789424521.164000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `mWUZSrehOLKx8zEsV26e` | code=PRD-001 | IT0945 خامة | 1789239478.371000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `ryvKj1u3G7XJfhUlRxeL` | code=PRD-001 | IT0945 منتج-نهائي | 1789239483.865000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `s7zO8zNo2kd58wIrUXui` | code=PRD-001 | UT7463N منتج-حذف | 1789432444.649000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `sinFTTABDwddlpkLWmYu` | code=PRD-001 | UT9308 منتج | 1789435734.843000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `vJ4ZZQaER4rgFCW2zSCK` | code=PRD-001 | UT1738N منتج-حذف | 1789422538.672000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `purchase_orders` — 14 documents

Authenticity: **7** UNCLASSIFIED · **7** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `approvedAt` | Timestamp | 8/14 |
| `approvedBy` | string | 8/14 |
| `costCenterId` | string | 9/14 |
| `createdAt` | Timestamp | 14/14 |
| `createdBy` | string | 14/14 |
| `items` | Array<1> | 14/14 |
| `notes` | string | 9/14 |
| `orderedBy` | string | 14/14 |
| `poNumber` | string | 14/14 |
| `requisitionId` | string | 5/14 |
| `sentAt` | Timestamp | 8/14 |
| `status` | string | 14/14 |
| `subtotal` | Integer | 14/14 |
| `supplierId` | string | 14/14 |
| `tax` | Integer | 14/14 |
| `total` | Integer | 14/14 |
| `updatedAt` | Timestamp | 14/14 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `1ZpaZeY1aCoyVN5IMsYY` | status=draft | — | 1789431910.659000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `5PINTIYQLqH0Z9PvFLQQ` | status=draft | — | 1789432526.503000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `611JiCx8H3kim24yYksa` | status=completed | — | 1789240786.970000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `82JEy3d1R11cVSYO7OsC` | status=completed | — | 1789239878.345000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `8H01AmxwXrSAaSqMysac` | status=completed | — | 1789239539.751000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `CSCOBHh76o7UnPAF10AO` | status=draft | — | 1789431883.429000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `FbbL41j1LBIUAlktU2Ue` | status=draft | — | 1789433142.591000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Z3SyHJ8vgRbJQ8ugpVe8` | status=sent | — | 1789435837.854000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `cbh8RuA0Sp9LJTrEBtNT` | status=completed | — | 1789240294.783000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `dzNadfErjSzPljaBA1Uz` | status=sent | — | 1789434483.573000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `ftZEb3lPLfIQiLt8Q7gL` | status=draft | — | 1789432553.351000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `jmMQkRUTbJ9gEVRxgkOj` | status=sent | — | 1789435349.190000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `lkH9GOCYkNM1a56yjEIg` | status=sent | — | 1789433732.672000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `uINmn2wj9GbrdPKJgUH7` | status=draft | — | 1789467926.937000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `purchase_requisitions` — 6 documents

Authenticity: **6** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `approvedAt` | Timestamp | 5/6 |
| `approvedBy` | string | 5/6 |
| `createdAt` | Timestamp | 6/6 |
| `createdBy` | string | 6/6 |
| `department` | string | 6/6 |
| `items` | Array<1> | 6/6 |
| `notes` | string | 6/6 |
| `prNumber` | string | 6/6 |
| `requestedBy` | string | 6/6 |
| `status` | string | 6/6 |
| `updatedAt` | Timestamp | 6/6 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `9BNmMEMfLCKWX3BcCJSd` | status=approved | — | 1789240756.170000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `DvlZefw4M7F8bZvqPfcK` | status=draft | — | 1789239771.330000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `ELEn4ZfC5TXzp2cuWT80` | status=approved | — | 1789239506.009000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `FrCHzUtzjzKArmuZTqCS` | status=approved | — | 1789240264.810000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `r36SI7MZ61H6XWXl1Vih` | status=approved | — | 1789239863.466000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `rfOSxmiErBgO5OVOXbEL` | status=approved | — | 1789467863.762000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `quality_inspections` — 2 documents

Authenticity: **2** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `checks` | Array<0> | 2/2 |
| `createdAt` | Timestamp | 2/2 |
| `createdBy` | string | 2/2 |
| `failedQuantity` | Integer | 2/2 |
| `holdQuantity` | Integer | 2/2 |
| `inspectedQuantity` | Integer | 2/2 |
| `inspectionNumber` | string | 2/2 |
| `inspectionType` | string | 2/2 |
| `inspectorId` | string | 2/2 |
| `inspectorName` | string | 2/2 |
| `lotNumber` | string | 1/2 |
| `passedQuantity` | Integer | 2/2 |
| `performedDate` | Timestamp | 2/2 |
| `productCode` | string | 2/2 |
| `productId` | string | 2/2 |
| `productName` | string | 2/2 |
| `referenceId` | string | 2/2 |
| `referenceType` | string | 2/2 |
| `result` | string | 2/2 |
| `scheduledDate` | Timestamp | 2/2 |
| `status` | string | 2/2 |
| `updatedAt` | Timestamp | 2/2 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `a6F076ut5n2ufyOpEjp7` | productCode=PRD-001 | — | 1789240860.911000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `rFfOL8EGvQ0oDBIbRc1x` | productCode=PRD-001 | — | 1789240806.879000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `quotations` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `customerId` | string | 1/1 |
| `items` | Array<1> | 1/1 |
| `notes` | string | 1/1 |
| `quoteNumber` | string | 1/1 |
| `status` | string | 1/1 |
| `subtotal` | Integer | 1/1 |
| `tax` | Integer | 1/1 |
| `total` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `validUntil` | Timestamp | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `Z2ILTpFxy4yAyf5bUDBq` | status=approved | — | 1789239776.966000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `sales_orders` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `approvedBy` | string | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `customerId` | string | 1/1 |
| `items` | Array<1> | 1/1 |
| `notes` | string | 1/1 |
| `orderedBy` | string | 1/1 |
| `quotationId` | string | 1/1 |
| `soNumber` | string | 1/1 |
| `status` | string | 1/1 |
| `subtotal` | Integer | 1/1 |
| `tax` | Integer | 1/1 |
| `total` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `warehouseId` | string | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `MrKVFhvoPMLbrn4RifD3` | status=completed | — | 1789239782.298000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `spare_part_usage` — 1 document

Authenticity: **1** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `assetId` | string | 1/1 |
| `assetName` | string | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `quantityUsed` | Integer | 1/1 |
| `sparePartCode` | string | 1/1 |
| `sparePartId` | string | 1/1 |
| `sparePartName` | string | 1/1 |
| `totalCost` | Integer | 1/1 |
| `unitCost` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `usedBy` | string | 1/1 |
| `usedByName` | string | 1/1 |
| `workOrderId` | string | 1/1 |
| `workOrderNumber` | string | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `HuyCMYveCNygzf7h7wDC` | — | — | 1789239957.050000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `spare_parts` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `category` | string | 1/1 |
| `code` | string | 1/1 |
| `compatibleAssetIds` | Array<0> | 1/1 |
| `compatibleAssetNames` | Array<0> | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `minimumStock` | Integer | 1/1 |
| `name` | string | 1/1 |
| `reorderQuantity` | Integer | 1/1 |
| `stockQuantity` | Integer | 1/1 |
| `storageLocation` | string | 1/1 |
| `unit` | string | 1/1 |
| `unitCost` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `LyW7mtbuUaA3DARz8fGI` | code=SP-001 | IT0945F-SP | 1789239946.990000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `stock_levels` — 4 documents

Authenticity: **1** UNCLASSIFIED · **3** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `availableQuantity` | Integer | 4/4 |
| `createdAt` | Timestamp | 4/4 |
| `createdBy` | string | 4/4 |
| `minimumStockLevel` | Integer | 4/4 |
| `productCode` | string | 4/4 |
| `productId` | string | 4/4 |
| `productName` | string | 4/4 |
| `quantity` | Integer | 4/4 |
| `reservedQuantity` | Integer | 4/4 |
| `updatedAt` | Timestamp | 4/4 |
| `warehouseId` | string | 4/4 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `AWAZyEydrdHBi3tqXBjp` | — | — | 1789239736.314000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `CTSr9QQgesZqygEbKd0S` | productCode=PRD-001 | — | 1789240897.420000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `YQ5rMrZ30SU7f4UUUrFu` | productCode=PRD-001 | — | 1789239577.550000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `joJo3OBNjlhlJewwD9rg` | productCode=PRD-001 | — | 1789240355.669000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `stock_lots` — 4 documents

Authenticity: **4** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `availableQuantity` | Integer | 4/4 |
| `createdAt` | Timestamp | 4/4 |
| `createdBy` | string | 4/4 |
| `lotNumber` | string | 4/4 |
| `productId` | string | 4/4 |
| `qualityNotes` | string | 1/4 |
| `qualityStatus` | string | 4/4 |
| `quantity` | Integer | 4/4 |
| `reservedQuantity` | Integer | 4/4 |
| `status` | string | 4/4 |
| `updatedAt` | Timestamp | 4/4 |
| `warehouseId` | string | 4/4 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `74aQUhZ84KlqdHILgn3E` | status=active | — | 1789240330.755000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `PHT693guCsTcqEiFJWyh` | status=quarantine | — | 1789240855.237000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `asZsCLIZ1H5bWh15n1KN` | status=active | — | 1789239912.665000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `f7SaGkRCCXAvd1PuCKvw` | status=active | — | 1789238895.473000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `stock_movements` — 7 documents

Authenticity: **7** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 7/7 |
| `createdBy` | string | 7/7 |
| `movementType` | string | 7/7 |
| `notes` | string | 7/7 |
| `productId` | string | 7/7 |
| `quantity` | Integer | 7/7 |
| `referenceId` | string | 7/7 |
| `referenceType` | string | 7/7 |
| `updatedAt` | Timestamp | 7/7 |
| `warehouseId` | string | 7/7 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `DTNjHua8llQVPOcTCjon` | — | — | 1789239936.717000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `V0SFZVumXfNbtP5RIjSS` | — | — | 1789239577.550000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `XwYm5zuLIdvkV0NaYAyO` | — | — | 1789240897.420000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `ZMR9pX6te0jjXf3dYD8Y` | — | — | 1789239736.314000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `dNKBZVT1pOimYe8oNoON` | — | — | 1789239807.325000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `g731lV4fY72fxzBsRC6Y` | — | — | 1789240355.669000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |
| `g8hdezi67lYbvzo1dSQF` | — | — | 1789239736.314000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | UNCLASSIFIED |

### `supplier_invoices` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `balance` | Integer | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `currency` | string | 1/1 |
| `dueDate` | Timestamp | 1/1 |
| `exchangeRate` | Integer | 1/1 |
| `goodsReceiptIds` | Array<1> | 1/1 |
| `invoiceDate` | Timestamp | 1/1 |
| `invoiceNumber` | string | 1/1 |
| `lines` | Array<1> | 1/1 |
| `matchStatus` | string | 1/1 |
| `matchTolerance` | Map | 1/1 |
| `notes` | string | 1/1 |
| `paidAmount` | Integer | 1/1 |
| `paymentTerms` | string | 1/1 |
| `postedEntryId` | string | 1/1 |
| `purchaseOrderId` | string | 1/1 |
| `purchaseOrderNumber` | string | 1/1 |
| `status` | string | 1/1 |
| `subtotal` | Integer | 1/1 |
| `supplierId` | string | 1/1 |
| `supplierInvoiceNumber` | string | 1/1 |
| `supplierName` | string | 1/1 |
| `supplierTaxId` | string | 1/1 |
| `taxTotal` | Integer | 1/1 |
| `total` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `UuW4eUtrqVfmZ29IPGku` | invoiceNumber=SI-000002 | — | 1789239565.110000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `suppliers` — 49 documents

Authenticity: **48** FIXTURE · **1** REAL

| Field | Type | Filled |
|---|---|---:|
| `address` | Map | 49/49 |
| `code` | string | 49/49 |
| `contactPerson` | string | 49/49 |
| `createdAt` | Timestamp | 49/49 |
| `createdBy` | string | 49/49 |
| `deletedAt` | Timestamp|null|Timestamp|null|null|Timestamp|Timestamp|Timestamp|null|Timestamp|Timestamp|null|Timestamp|Timestamp|Timestamp|Timestamp|Timestamp|null|Timestamp|Timestamp|Timestamp|null|Timestamp|Timestamp|Timestamp|null|null|null|Timestamp|null|null|Timestamp|null|Timestamp|null|null|null|null|null|Timestamp|null|null|null|null|null|null|Timestamp|null|Timestamp | 24/49 |
| `email` | string | 49/49 |
| `isActive` | boolean | 49/49 |
| `name` | string | 49/49 |
| `notes` | string | 49/49 |
| `paymentTerms` | string | 49/49 |
| `phone` | string | 49/49 |
| `taxId` | string | 49/49 |
| `updatedAt` | Timestamp | 49/49 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `08aELDEZfwRlGWwAvkCE` | code=SUP-001 | UT1738N مورد-حذف | 1789422547.143000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `0IOvqedpOUXxIIruMOEw` | code=SUP-001 | IT0946 مورد-معدلة | 1789240149.903000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `1VvNhsbHZks8N4fmrTYy` | code=SUP-001 | UT2608N مورد-حذف | 1789431219.243000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `1u422QrWbNY804TvKcCb` | code=SUP-001 | UT9308 مورد-معدلة | 1789435747.413000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `3TT6NxvE2rX55kCJP2Bg` | code=SUP-001 | UT9337 مورد-معدلة | 1789433637.055000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `3Zb6JWVddA5LDJLTQ0cU` | code=SUP-001 | UT1099N مورد-حذف | 1789434419.641000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `3evofhb5K3HYuwbCgqeP` | code=SUP-001 | IT0945N مورد-حذف | 1789239423.021000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `3p5EliPNeXpUCXmhJJIT` | code=SUP-001 | IT0947N مورد-حذف | 1789240678.275000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `4I8xHxuaRohKO6fsapK0` | code=SUP-001 | UT5229 مورد-معدلة | 1789427845.304000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `4qYEx02rpLsV825RFgxb` | code=SUP-001 | UT2549N مورد-حذف | 1789430551.252000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `6GAqtCNWPg3vGaPKP8Jo` | code=SUP-001 | UT6233N مورد-حذف | 1789424572.818000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `7JmDr85ZlEkIByRDRbuR` | code=SUP-001 | UT8113 مورد-معدلة | 1789428557.560000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `AiVQF0QYVfejQCWWkhlD` | code=SUP-001 | UT1753N مورد-حذف | 1789423189.774000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `BaYpeHO2f1d3dhw1uvZR` | code=SUP-001 | UT9337N مورد-حذف | 1789433677.054000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `D0AjSIeO200pcluiTMMx` | code=SUP-001 | UT4013N مورد-حذف | 1789425681.501000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `G7FQBmg384y8Qkd8IlnU` | code=SUP-001 | UT8201N مورد-حذف | 1789431835.138000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `HYKM2oyvxlxnAAq2iDuS` | code=SUP-001 | UT8364N مورد-حذف | 1789433088.322000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `QIUguTp2VqZ4tByb3kq1` | code=SUP-001 | UT0235 مورد-معدلة | 1789426667.667000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `RT75VFQbRQhRncfTytHW` | code=SUP-001 | UT1500N مورد-حذف | 1789429178.275000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `RX66z1IWf0s7mVYgQuYG` | code=SUP-001 | UT5755N مورد-حذف | 1789423873.296000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `TIabSMigvRUC5yt9mTMM` | code=SUP-001 | UT5229N مورد-حذف | 1789427885.311000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `V25ZpPxGON5CzQ2LJqQZ` | code=SUP-001 | UT6233 مورد-معدلة | 1789424533.192000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Vncz6TthlmWZwaZCnGtQ` | code=SUP-001 | UT7463N مورد-حذف | 1789432452.526000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Xlt4mKeo6jK5O10B0z4S` | code=SUP-001 | UT7414N مورد-حذف | 1789421111.975000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `adumD5oM2iXxTwocW0hQ` | code=SUP-001 | IT0946N مورد-حذف | 1789240186.444000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `bWiwfYfHcUvhi0hYUhBW` | code=SUP-001 | UT8364 مورد-معدلة | 1789433045.556000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `e4SMu235G9kNiM9DpJtD` | code=SUP-001 | UT8854 مورد-معدلة | 1789420772.861000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `fBfmTEXOaaSGsg0Gigoo` | code=SUP-001 | UT0748 مورد-معدلة | 1789429789.099000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `fvGlKCS7zFf6zoT1pFq0` | code=SUP-001 | UT9308N مورد-حذف | 1789435789.831000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `gI7i1HIXTAI67E4wsTDk` | code=SUP-001 | UT2608 مورد-معدلة | 1789431181.378000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `hCPevz0dCW31h1OBQz2w` | code=SUP-001 | UT4013 مورد-معدلة | 1789425642.413000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `hOByjnwdtXn44yWFUjpi` | code=SUP-001 | UT8854N مورد-حذف | 1789420816.164000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `hmPu57AGu9aCcnRvD5zV` | code=SUP-001 | UT1738 مورد-معدلة | 1789422508.622000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `j4vWJwYPLGPvh7eCSTiQ` | code=SUP-001 | UT0748N مورد-حذف | 1789429831.707000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `jFekOc7st12QvEOHlwIw` | code=SUP-003 | UT3902 مورد-معدلة | 1789435187.436000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `ke0Ul7jJvY74Czlja2yi` | code=SUP-001 | UT7463 مورد-معدلة | 1789432414.642000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `mZd0fw9FFme4kQmNoEpg` | code=SUP-001 | UT2549 مورد-معدلة | 1789430511.476000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `mhMpLR4NhRsDFXegAVbH` | code=SUP-002 | UT1099 مورد-معدلة | 1789434381.128000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `nQtKdfTPa7QXYEXUsa2F` | code=SUP-001 | UT1753 مورد-معدلة | 1789423149.195000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `pQ397PgTUIk9lYZOJjr6` | code=SUP-001 | UT0235N مورد-حذف | 1789426703.734000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `rOtk8oye530OEPloAuhV` | code=SUP-001 | UT1500 مورد-معدلة | 1789429138.049000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `uK1OHoCtenbQF5AXTSSQ` | code=SUP-001 | IT0947 مورد-معدلة | 1789240642.021000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `uPdqg3RrrQTnKeATVIjK` | code=SUP-001 | UT5755 مورد-معدلة | 1789423833.947000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `uQwjTYHiXriG7qJroR27` | code=SUP-001 | IT0945 مورد-معدلة | 1789239386.415000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `vHQ0Jg0AUyg5pTsqQT0s` | code=SUP-004 | شركة توريدة للاستيراد | 1789466576.588000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | REAL |
| `vgwUKVwDMfyA4Wyh4UAz` | code=SUP-001 | UT8201 مورد-معدلة | 1789431794.530000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `xvoKWcYQAeoyz3zIuAK8` | code=SUP-004 | UT3902N مورد-حذف | 1789435264.772000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `y8Li6d1kzRA6psGBKz8V` | code=SUP-001 | UT7414 مورد-معدلة | 1789421074.245000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `ypPi8ywocg99Uj4ehSq4` | code=SUP-001 | UT8113N مورد-حذف | 1789428597.383000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `warehouses` — 52 documents

Authenticity: **51** FIXTURE · **1** REAL

| Field | Type | Filled |
|---|---|---:|
| `address` | Map | 52/52 |
| `code` | string | 52/52 |
| `createdAt` | Timestamp | 52/52 |
| `createdBy` | string | 52/52 |
| `deletedAt` | null|Timestamp|null|null|null|null|Timestamp|Timestamp|Timestamp|null|Timestamp|null|Timestamp|null|Timestamp|Timestamp|Timestamp|Timestamp|null|Timestamp|null|null|null|null|Timestamp|Timestamp|null|Timestamp|Timestamp|null|null|null|Timestamp|Timestamp|null|Timestamp|Timestamp|null|null|Timestamp|null|null|null|Timestamp|null|Timestamp|Timestamp|null|null|Timestamp|null|null | 24/52 |
| `isActive` | boolean | 52/52 |
| `name` | string | 52/52 |
| `negativeStockPolicy` | string | 43/52 |
| `notes` | string | 52/52 |
| `updatedAt` | Timestamp | 52/52 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `0Dcv7cuthaPEbZ2L0F4Y` | code=WH-001 | UT9308 مخزن | 1789435765.327000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `1d0npgfjoIgV2sU9kRbN` | code=WH-001 | IT0945N مخزن-حذف | 1789239453.963000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `3IE7h5ny5x2KAbG5DDBG` | code=WH-003 | مقر المصنع | 1789466803.295000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | REAL |
| `47CXFck7TUgOrEZUV42x` | code=WH-001 | UT0748 مخزن | 1789429807.032000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `4mrgHrPC7bIYrC9IiBAK` | code=WH-001 | UT9337 مخزن | 1789433655.301000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `4n7xxYBv6kbqGQzGqat5` | code=WH-002 | UT3902 مخزن | 1789435221.972000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `6qQI7kzldjOYUfFA3wlE` | code=WH-003 | UT3902N مخزن-حذف | 1789435302.271000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `6tFg9PQOFZXZyVlVyzh0` | code=WH-001 | UT4013N مخزن-حذف | 1789425704.560000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `7h5MOLI1qQbIWWh4o5FT` | code=WH-001 | UT8113N مخزن-حذف | 1789428612.663000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `91qwwLIzcWWQhGnpmUti` | code=WH-001 | UT8113 مخزن | 1789428574.488000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Bj1PiJWl1p3vFUaQmHh0` | code=WH-001 | UT1753N مخزن-حذف | 1789423203.663000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `DPD6cbevIsHufDPfesa8` | code=WH-001 | IT0946 مخزن | 1789240166.449000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `F5SAd5KNTIea7IA81wmj` | code=WH-001 | UT8201N مخزن-حذف | 1789431850.029000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `F8wbpmAuSNYusRx0jbbM` | code=WH-001 | UT4013 مخزن | 1789425659.071000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `HKJ9bl4LyMXlszKJhE1q` | code=WH-001 | UT1500N مخزن-حذف | 1789429209.343000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `KKaVOCsf45sIsL9Hcxgn` | code=WH-001 | UT5229N مخزن-حذف | 1789427900.601000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `KRiz8TgF3MTxUSjKuSNl` | code=WH-001 | UT7414N مخزن-حذف | 1789421134.914000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `LdjuCGxPZRBSFYzS0mvX` | code=WH-001 | UT1738N مخزن-حذف | 1789422578.808000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `OlRJfhLWTJxyZdAMATWk` | code=WH-001 | UT2549 مخزن | 1789430527.887000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `QRhfLrJDEkc1rijW2NYv` | code=WH-001 | UT2608N مخزن-حذف | 1789431234.939000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `SJCSkxQxm8biM9XVTcal` | code=WH-001 | UT8201 مخزن | 1789431812.289000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Th1PJt2FbKvSvw5paPrG` | code=WH-001 | IT0947 مستودع ثان | 1789240745.023000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `Uz5NN3F6FznBORzWObge` | code=WH-001 | UT1738 مخزن | 1789422525.836000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `X4ovQSX1WB55DtVD9D4g` | code=WH-001 | UT1099 مخزن | 1789434397.878000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `XlD7GAhz1KQ7Lvcx1MyJ` | code=WH-001 | UT8854N مخزن-حذف | 1789420829.974000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `a8VqOU47knI3gmOzbZL0` | code=WH-001 | UT1099N مخزن-حذف | 1789434441.967000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `aDJ8R0qjw0k3l8vImnd4` | code=WH-001 | IT0946 مستودع ثان | 1789240253.325000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `c0bTcbgryRwbDZPSGtxw` | code=WH-001 | UT7463N مخزن-حذف | 1789432484.365000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `cHGCAEC0vE1yDIZ66pko` | code=WH-001 | UT5755N مخزن-حذف | 1789423904.645000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `cWOs3GL1cyz8NwiI6jfB` | code=WH-001 | UT5229 مخزن | 1789427862.342000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `flqnEIg3p3ene7tYL0UC` | code=WH-001 | UT7463 مخزن | 1789432431.388000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `gJXURjam55n1VfiIszXC` | code=WH-001 | UT1500 مخزن | 1789429156.457000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `i2IyCAps7CfoBjCoyXDh` | code=WH-001 | UT6233N مخزن-حذف | 1789424591.064000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `imM9mupHvHjCmnDoOma8` | code=WH-001 | IT0946N مخزن-حذف | 1789240217.442000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `ml9vQRFiuZFiP5iAOqeS` | code=WH-001 | UT8364 مخزن | 1789433062.789000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `oPatMxv8CkSMdx7nAon6` | code=WH-001 | UT9337N مخزن-حذف | 1789433699.737000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `ofIxYbecy9gpJV0pn8Ic` | code=WH-001 | IT0947N مخزن-حذف | 1789240709.293000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `qg0gK5FiNweGs8ovasO2` | code=WH-001 | IT0945 مستودع ثان | 1789239489.022000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `r9eP0tGUcV8jVWFhI2G0` | code=WH-001 | UT1753 مخزن | 1789423165.767000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `rGEQ5nDikgjISapDjxPC` | code=WH-001 | UT8364N مخزن-حذف | 1789433109.792000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `rQZz2242B06kiXKLaHgx` | code=WH-001 | UT0235 مخزن | 1789426683.675000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `sPW2T2Lgp6AXF7p2kx09` | code=WH-001 | UT8854 مخزن | 1789420789.207000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `tAX2Bw0wlkco6TjSKwL8` | code=WH-001 | IT0945 مخزن | 1789239402.009000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `tqjetKfGmR3kpdE0RsJl` | code=WH-001 | UT0235N مخزن-حذف | 1789426736.059000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `uBUxCG2mm608FeKNc2Ai` | code=WH-001 | UT5755 مخزن | 1789423850.150000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `uhQNW9YgmdRJLZdd7EOQ` | code=WH-001 | UT2549N مخزن-حذف | 1789430574.063000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `vAWNdWBIHOuUzGOjHYgw` | code=WH-001 | UT0748N مخزن-حذف | 1789429855.800000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `wVaQU7mh9RG3mJajSSVO` | code=WH-001 | UT2608 مخزن | 1789431197.277000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `y0MO203ocMD2WatVSw8Y` | code=WH-001 | IT0947 مخزن | 1789240657.859000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `yWbNbjintQDCKSMSL9Gf` | code=WH-001 | UT9308N مخزن-حذف | 1789435804.516000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `zgAVzjDMV9ffhGPtkbBr` | code=WH-001 | UT7414 مخزن | 1789421089.859000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |
| `zwyR7M6XUE6eUZ8aHs3P` | code=WH-001 | UT6233 مخزن | 1789424550.023000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

### `work_centers` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `capacity` | Integer | 1/1 |
| `capacityUnit` | string | 1/1 |
| `code` | string | 1/1 |
| `costCurrency` | string | 1/1 |
| `costPerHour` | Integer | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `efficiency` | Integer | 1/1 |
| `name` | string | 1/1 |
| `setupTimeMinutes` | Integer | 1/1 |
| `status` | string | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `5rqxpit1EFz0l8BIBNyb` | code=WC-001 | IT0945 مركز | 1789239665.256000000 | CRfdtRcyikTOpC9hYPjT37qjejj1 | FIXTURE |

## 3. What this backup cannot provide

- **No `roles` and no `users` collection.** Role recovery is impossible from this file.
- **No real business data after 2026-09-15.** Everything marked REAL was authored in a
  single ~8-minute window on 2026-09-15 by the owner account.
- **632 of the 1031 documents are test-fixture activity**, not business records.

## 4. Note on the 13 `journal_entries` — none is a real posting

These are the only documents in the backup that look like genuine accounting
records at a glance, and they are worth recording explicitly because an automated
pass initially misclassified them as REAL.

| entryNumber | source | status | Amount | Fixture marker |
|---|---|---|---:|---|
| `JE-000008` | `material_issue` | posted | 30 | **yes** |
| `JE-000010` | `sales_delivery` | posted | 20 | **yes** |
| `JE-000006` | `purchase_receipt` | posted | 50 | **yes** |
| `JE-000005` | `supplier_invoice` | posted | 50 | **yes** |
| `JE-000004` | `purchase_receipt` | reversed | 50 | **yes** |
| `JE-000009` | `finished_goods_receipt` | posted | 30 | **yes** |
| `JE-000014` | `depreciation` | posted | 16.67 | no |
| `JE-000007` | `payment_payable` | posted | 50 | **yes** |
| `JE-000013` | `depreciation` | reversed | 16.67 | no |
| `JE-000011` | `payment_receivable` | posted | 20 | **yes** |
| `JE-000015` | `purchase_receipt` | posted | 5 | **yes** |
| `JE-000016` | `purchase_receipt` | posted | 5 | **yes** |
| `JE-000012` | `purchase_receipt` | posted | 5 | **yes** |

**11 of 13** carry fixture markers inside `description` or `lines`, with round test
amounts of 5, 20, 30 and 50. The 2 unmarked entries (`JE-000013`, `JE-000014`) are a
matched depreciation pair of exactly **16.67** — one `reversed`, one `posted` — which
is the signature of a reversal-flow test rather than genuine depreciation.

**Conclusion: no journal entry in this backup represents real business activity, and
none should be restored.** They are excluded from the recovery set.

> An earlier revision of this report counted these 13 as REAL, giving a headline of 19.
> That rule keyed on the mere presence of an `entryNumber`, which is not evidence of
> authenticity. The rule was removed and this figure corrected to 6.
