# Report B — Current Firestore State (`audit/production-pre-restore-backup-20260928T082419Z.json`)

**Generated:** 2026-09-28T08:37:45.911Z
**Captured:** 20260928T082419Z — post-incident, via the Firestore REST read API
**Reads used:** 23 (1 collection enumeration + 22 bounded collection snapshots, `pageSize=1000`). **0 writes.**
**Size:** 217,057 bytes · **22 collections · 183 documents**

> This is the **safety rollback point**, captured read-only. It is the authoritative
> picture of production as it stands now, after the incident.

## 1. Collection inventory

| Collection | Documents | Note |
|---|---:|---|
| `account_balances` | 2 |  |
| `accounting_settings` | 1 | **NEVER RESTORE** — live singleton |
| `accounts` | 30 |  |
| `audit_logs` | 79 | 79 of the original 632 |
| `bom_revisions` | 1 |  |
| `boms` | 1 |  |
| `categories` | 2 |  |
| `cost_centers` | 1 |  |
| `customers` | 5 |  |
| `document_counters` | 12 | **NEVER RESTORE** — monotonic |
| `documents` | 7 |  |
| `goods_receipts` | 3 |  |
| `journal_entries` | 1 | 1 — my test fixture, 2 dangling references |
| `locations` | 3 |  |
| `mrp_runs` | 1 |  |
| `notifications` | 5 |  |
| `products` | 18 |  |
| `purchase_orders` | 2 |  |
| `roles` | 1 | **1 orphan** — referenced by no account |
| `stock_movements` | 1 |  |
| `users` | 4 | 4 surviving profiles (65 Auth accounts still exist) |
| `warehouses` | 3 | **3 fixtures only, 0 real** |

## 2. Per-collection detail

### `account_balances` — 2 documents

Authenticity: **2** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `accountCode` | string | 2/2 |
| `accountId` | string | 2/2 |
| `accountName` | string | 2/2 |
| `balanceSide` | string | 2/2 |
| `closingCredit` | Integer | 2/2 |
| `closingDebit` | Integer | 2/2 |
| `createdAt` | Timestamp | 2/2 |
| `createdBy` | string | 2/2 |
| `netBalance` | Integer | 2/2 |
| `openingCredit` | Integer | 2/2 |
| `openingDebit` | Integer | 2/2 |
| `periodCredit` | Integer | 2/2 |
| `periodDebit` | Integer | 2/2 |
| `periodId` | string | 2/2 |
| `updatedAt` | Timestamp | 2/2 |

#### `account_balances/1sRd7VT9cxyXaJWAHeg6_PRODWF2-20260928-v9cwd-fp`  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `closingCredit` | Integer | 200 |
| `closingDebit` | Integer | 0 |
| `createdAt` | Timestamp | 1790579124.347000000 |
| `periodDebit` | Integer | 0 |
| `accountName` | string | حسابات الدفع |
| `periodId` | string | PRODWF2-20260928-v9cwd-fp |
| `accountCode` | string | 2110 |
| `netBalance` | Integer | -200 |
| `openingCredit` | Integer | 0 |
| `createdBy` | string | PRODWF2-20260928-v9cwd-uid-a |
| `accountId` | string | 1sRd7VT9cxyXaJWAHeg6 |
| `balanceSide` | string | credit |
| `updatedAt` | Timestamp | 1790579124.347000000 |
| `periodCredit` | Integer | 200 |
| `openingDebit` | Integer | 0 |

#### `account_balances/nBMrm9Uxq9dBgIghg6uq_PRODWF2-20260928-v9cwd-fp`  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `updatedAt` | Timestamp | 1790579124.347000000 |
| `periodId` | string | PRODWF2-20260928-v9cwd-fp |
| `closingCredit` | Integer | 0 |
| `periodCredit` | Integer | 0 |
| `periodDebit` | Integer | 200 |
| `createdBy` | string | PRODWF2-20260928-v9cwd-uid-a |
| `accountId` | string | nBMrm9Uxq9dBgIghg6uq |
| `openingDebit` | Integer | 0 |
| `accountName` | string | المواد الخام |
| `accountCode` | string | 1141 |
| `closingDebit` | Integer | 200 |
| `netBalance` | Integer | 200 |
| `openingCredit` | Integer | 0 |
| `balanceSide` | string | debit |
| `createdAt` | Timestamp | 1790579124.347000000 |

### `accounting_settings` — 1 document

Authenticity: **1** SYSTEM

| Field | Type | Filled |
|---|---|---:|
| `autoPostEnabled` | boolean | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `currency` | string | 1/1 |
| `defaultAccumulatedDepreciationAccountId` | null | 0/1 |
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
| `defaultVatPayableAccountId` | string | 1/1 |
| `defaultVatReceivableAccountId` | string | 1/1 |
| `defaultWorkInProgressAccountId` | string | 1/1 |
| `fiscalYearStartMonth` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `updatedBy` | string | 1/1 |

#### `accounting_settings/default`  ·  *SYSTEM*

| Field | Type | Value |
|---|---|---|
| `createdAt` | Timestamp | 1790072370.447000000 |
| `autoPostEnabled` | boolean | true |
| `updatedBy` | string | mahmoudhassan@gmail.com |
| `updatedAt` | Timestamp | 1790353364.176000000 |
| `currency` | string | EGP |
| `defaultInventoryAccountId` | string | nBMrm9Uxq9dBgIghg6uq |
| `defaultRevenueAccountId` | string | ktKAnOYOuoEzxIkVXRZP |
| `defaultScrapAccountId` | string | 3xBGmVSx0DJ5b4Gzvoq8 |
| `defaultWorkInProgressAccountId` | string | D310EUwrROcD7A0pvaG8 |
| `defaultBankAccountId` | string | rqpvvWgJ1Yomx9FefAMq |
| `defaultFinishedGoodsAccountId` | string | aVQjFgk5DdgVFid0n331 |
| `createdBy` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |
| `defaultVatReceivableAccountId` | string | 3DC66E0rj5BIVYBaLSYR |
| `defaultRetainedEarningsAccountId` | string | hesd3YwJ2wtBmpo4d1ej |
| `defaultAccumulatedDepreciationAccountId` | null | — |
| `defaultVatPayableAccountId` | string | wABKimc8m5M2RMO9XWua |
| `defaultManufacturingOverheadAccountId` | string | Hj1VzSZOHpKplhIot3sz |
| `defaultProductionVarianceAccountId` | string | AvIhBSINRPYQPRJjHd8F |
| `defaultDisposalGainLossAccountId` | string | 4XIwyTeSElOqSnYTwCiF |
| `defaultDepreciationExpenseAccountId` | string | 0XRyzV5JvwlyjKTimKor |
| `defaultCostOfGoodsSoldAccountId` | string | bseoSi9aAwSX1rCcnuf1 |
| `defaultPayablesAccountId` | string | 1sRd7VT9cxyXaJWAHeg6 |
| `defaultReceivablesAccountId` | string | Ep35bqfpWT1Fo0sVvLBa |
| `defaultCashAccountId` | string | YUOvA3l80OYR1ArEGStH |
| `defaultLaborClearingAccountId` | string | YUOvA3l80OYR1ArEGStH |
| `fiscalYearStartMonth` | Integer | 1 |

### `accounts` — 30 documents

Authenticity: **30** SYSTEM

| Field | Type | Filled |
|---|---|---:|
| `accountType` | string | 30/30 |
| `allowPosting` | boolean | 30/30 |
| `cashFlowCategory` | null|string|null|null|null|null|null|null|null|null|null|null|string|null|string|null|null|string|null|string|string|null|string | 7/30 |
| `category` | string|null|null|null|string|null|string|string|string|string|null|null|string|null|null|null|null|null|null|string|null|string|string|string|string|null|string|string|null|string | 15/30 |
| `code` | string | 30/30 |
| `createdAt` | Timestamp | 30/30 |
| `createdBy` | string | 30/30 |
| `deletedAt` | null | 0/30 |
| `description` | string|null|null|null|string|null|null|string|string|string|null|null|null|null|null|null|null|null|null|string|null|null|string|string|string|null|null|string|null|null | 10/30 |
| `isActive` | boolean | 30/30 |
| `isGroup` | boolean | 30/30 |
| `isInventory` | null|boolean|null|null|null|null|null|null|null | 1/30 |
| `level` | Integer | 30/30 |
| `name` | string | 30/30 |
| `parentCode` | string|null|string|string|string|string|string|string|string|string|null|string|string|string|string|string|string|string|null|string | 27/30 |
| `parentId` | string|null|string|string|string|string|string|string|string|string|null|string|string|string|string|string|string|string|null|string | 27/30 |
| `parentName` | string|null|string|string|string|string|string|string|string|string|null|string|string|string|string|string|string|string|null|string | 27/30 |
| `updatedAt` | Timestamp | 30/30 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `0XRyzV5JvwlyjKTimKor` | code=5800 | مصروف الإهلاك | 1789983864.657000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `0fpuyZrrNamSZyQzi6aj` | code=53003 | رواتب المشرفين | 1790076885.085000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `1PvQN7CQ2jFbFl7QFqja` | code=2200 | الخصوم غير المتداولة | 1789983854.724000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `1jAwOIxJMhP8z1JMDu3S` | code=55004 | صيانة المصنع | 1790076328.138000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `1sRd7VT9cxyXaJWAHeg6` | code=2110 | حسابات الدفع | 1789983877.254000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `1wZ3qeitaTKvEuOsp9ND` | code=2100 | الخصوم المتداولة | 1789983853.892000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `2qNunSgHxQF7JKySEWq5` | code=2120 | الاستحقاقات | 1789983878.205000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `3DC66E0rj5BIVYBaLSYR` | code=1160 | ضريبة القيمة المضافة المدينة | 1789983870.501000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `3xBGmVSx0DJ5b4Gzvoq8` | code=5600 | البواقي الإنتاجية | 1789983862.724000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `4XIwyTeSElOqSnYTwCiF` | code=5900 | خسارة التخلص من الأصول | 1789983865.564000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `5322kktRsNan9NhY7UrK` | code=54002 | كهرباء ومياه | 1790077111.432000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `5Le42VrEiHoEKAfX0oPd` | code=5000 | المصروفات | 1789983849.760000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `5YQ9SC1lw2X36TS3yh2o` | code=1140 | المخزون | 1789983869.557000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `7VY2DLpQmJ7KcshdEC7S` | code=55003 | كهرباء ومياه للمصنع | 1790076280.197000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `80eQsiiyq0JChNlZLA5m` | code=11401 | مواد التعبئة والتغليف | 1790074615.014000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `8w8Tm9ZTes6K3aF8FQuF` | code=55006 | مصروفات صناعية اخري | 1790076460.886000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `9FqQ83T27wHgsSxMfoJX` | code=54004 | انترنت واتصالات | 1790077179.263000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `9y5X6uB09NkLdZEVg7J9` | code=54001 | ايجار المصنع | 1790077073.778000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `AidaAyueFt5rquED8whR` | code=55002 | أجور صناعية غير مباشرة | 1790076206.573000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `AvIhBSINRPYQPRJjHd8F` | code=5700 | فروقات التكلفة الإنتاجية | 1789983863.721000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `BQyHJ9khRlCtMepJSOm3` | code=4000 | الإيرادات | 1789983848.625000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `BTaXkUhXxSIVM0OQFIz8` | code=5400 | الإيجار والمرافق | 1789983860.975000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `D310EUwrROcD7A0pvaG8` | code=1145 | المخزون تحت التشغيل (WIP) | 1789983881.783000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `EHc8HIKSlUrJwzL29LZE` | code=1292 | إهلاك الآلات والمعدات | 1789983875.281000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `Ep35bqfpWT1Fo0sVvLBa` | code=1130 | حسابات القبض | 1789983868.188000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `FsXzTPvDHbuU0TTeUcTZ` | code=54005 | خدمات ومرافق اخري | 1790077253.445000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `H3nMYedoiDqgMptGq4XF` | code=2210 | القروض طويلة الأجل | 1789983880.017000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `Hj1VzSZOHpKplhIot3sz` | code=5500 | مصروفات التصنيع | 1789983861.869000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `JCb2AxJvB5UKi6gjLWF1` | code=3000 | حقوق الملكية | 1789983847.230000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |
| `KTkT31unw7iuqeT7AWXK` | code=1220 | الآلات والمعدات | 1789983872.504000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | SYSTEM |

### `audit_logs` — 79 documents

Authenticity: **78** UNCLASSIFIED · **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `action` | string | 79/79 |
| `details` | Map | 79/79 |
| `resource` | string | 79/79 |
| `resourceId` | string | 79/79 |
| `timestamp` | Timestamp | 79/79 |
| `userEmail` | string | 79/79 |
| `userId` | string | 79/79 |

| Document ID | Identifier | Name / label | Created |
|---|---|---|---|
| `0EWskpyY3aSTSxjR5kqN` | action=create | create | — |
| `0cRbJsCT88FYT4gSLEIs` | action=update | update | — |
| `0cnRyYZQEKjCzl0VKG89` | action=update | update | — |
| `0f1Q8N1PZq005JgPlJgl` | action=create | create | — |
| `2E1v7ueVZfoKXMJ4zwiR` | action=create | create | — |
| `2QgsSSY01pBwyzitbPja` | action=create | create | — |
| `2rTD4jrteHi0AdvxDxd3` | action=create | create | — |
| `2wfpq8lS4lzoJA3TYhza` | action=update | update | — |
| `30AkArFjvnumHJ88ZBKO` | action=update | update | — |
| `3Jhq4o2GID5or0KhKjef` | action=create | create | — |
| `3KFwUptHkfaEGty2IYvd` | action=create | create | — |
| `3lAQMErifmHeYtoPcbIs` | action=update | update | — |
| `42Qh4dQ6xAiHb4ZP5kfy` | action=create | create | — |
| `4gVyqKLfjHAyofNY00nF` | action=create | create | — |
| `4yj8ZNzfoOuMDtckgOjS` | action=create | create | — |
| `5tYfVJAvCrMOiWdNMqgV` | action=create | create | — |
| `6w07xEdRDHy58rt0GqwS` | action=REQUISITION_APPROVED | REQUISITION_APPROVED | — |
| `7ZNbF0d4UhK5ES3JanXX` | action=create | create | — |
| `966Z7lqAPUHlVCE98phU` | action=create | create | — |
| `9OMawV83eZmAVbHmdgE9` | action=create | create | — |
| `9V3UrPSYijNS4S20g7Hb` | action=create | create | — |
| `9dUKxWGkAJ0OI13kHTEX` | action=create | create | — |
| `A1jwe9fxgEBIdcr4btC9` | action=update | update | — |
| `AjxQaY3Lam6jnX30KkUY` | action=create | create | — |
| `C6lvSoUfkWJAPozPKyuX` | action=create | create | — |
| `CJyMVUkMFqvtyoI2OG6m` | action=create | create | — |
| `CXOexcBEKyRSJHnRI4zE` | action=create | create | — |
| `DsR4Z61NviwHz4lLgQhj` | action=GOODS_RECEIPT_CREATED | GOODS_RECEIPT_CREATED | — |
| `EGNigrOaXbtIiO7HajwX` | action=GOODS_RECEIPT_CREATED | GOODS_RECEIPT_CREATED | — |
| `EINI2XkZ2DPlB9pi5Xnv` | action=create | create | — |
| `ETMIeEvnbKIMqTDBHxc6` | action=create | create | — |
| `EcVkMheTobjH8CVYAAqf` | action=REQUISITION_CREATED | REQUISITION_CREATED | — |
| `EyWjDIxorZrAvddBEF6v` | action=create | create | — |
| `F3BehI8yhLb0gaAXY9oZ` | action=create | create | — |
| `F8Q0GU9Q9Y6DyVKeHKKX` | action=create | create | — |
| `FrzUULr9MVeiIYen7WLJ` | action=create | create | — |
| `GFEse10qqd9aMTzqKRkm` | action=create | create | — |
| `GXNVsxmOgQFHmBRgQOOY` | action=PO_SENT | PO_SENT | — |
| `I0hQzBp8IwID11kERLKn` | action=REQUISITION_CREATED | REQUISITION_CREATED | — |
| `Idrdr3gCKgmg4pS3Z1V9` | action=download | download | — |
| `IeD0K7fIqSLSVEb7Os2t` | action=export | export | — |
| `IjNsSx0CAfJbCddxJhT1` | action=PO_APPROVED | PO_APPROVED | — |
| `ImHQB1f4I3aVz1yLwOg2` | action=create | create | — |
| `IshYFzDHAM6ujM3SFZmH` | action=create | create | — |
| `Iy4TNaKqSwnG6AECLgPI` | action=create | create | — |
| `JAg39pvHEGXmD3EkYkds` | action=create | create | — |
| `JM99xHVAYpr4BuW9v5JA` | action=create | create | — |
| `JnjCBpWYZsLRZKMJV1z8` | action=create | create | — |
| `JuZddvAWQLxkDllco8ta` | action=REQUISITION_SUBMITTED | REQUISITION_SUBMITTED | — |
| `KMJ0aV2rjSCUPXwsRFFl` | action=create | create | — |
| `KhK5T4OveD7vYd22SK13` | action=create | create | — |
| `KrsEsmS9fxcqmX1HqR2i` | action=create | create | — |
| `LI5JIvJcNu10UATAeMH7` | action=create | create | — |
| `LNJjBZ2lIMpWjQrOOu91` | action=create | create | — |
| `LSRDjdqwGkKiHGivTUKF` | action=update | update | — |
| `LaW1ufNg1rpTMLXHwSgx` | action=download | download | — |
| `LpFH5kogwfOGE2VsLJDC` | action=create | create | — |
| `LyJpaxPHPaDRWqtsgDrH` | action=soft-delete | soft-delete | — |
| `McT6bjziDadNaTLS60tO` | action=create | create | — |
| `MjXndMy51SC9jSUme2Vo` | action=create | create | — |
| `Mw9i1WzlJPTxQPsUXmD7` | action=create | create | — |
| `O81op5EpfnrOQF9cYTDn` | action=create | create | — |
| `OMZRQR4T8gJD2lMs50LL` | action=create | create | — |
| `ORb0V6T1B8uXaeSQrpwv` | action=REQUISITION_APPROVED | REQUISITION_APPROVED | — |
| `OWX8qNM9GKbSCd9oCzI4` | action=GOODS_RECEIPT_POSTED | GOODS_RECEIPT_POSTED | — |
| `Ot8oSjOu2Cm9bzKIWZeC` | action=download | download | — |
| `PN3KUp7Hoe2h8GEIqMBa` | action=create | create | — |
| `xrJSdEjbFANWktyvalsN` | action=create | create | — |
| `y2qWxHEhBBbviV46WuPd` | action=create | create | — |
| `yER7R7xaTrohUMgNcl4g` | action=create | create | — |
| `yIx74sRnemDDxdh5vNGA` | action=create | create | — |
| `yMdyvdnkcvJDudV8xSZ7` | action=export | export | — |
| `yfMNfMpS006FDkBWl3zR` | action=REQUISITION_CREATED | REQUISITION_CREATED | — |
| `yozSLmBGe0Lxz8GkxAfe` | action=update | update | — |
| `yxF6NXQYBLdKoDLuDkbR` | action=create | create | — |
| `yyt9DElxcaaMcB1RKFse` | action=create | create | — |
| `zbQab37vO9IhGDpDGVWh` | action=create | create | — |
| `zfbGl56Zuq5gG02LKDF5` | action=create | create | — |
| `znL6mecdyNmK17P82pZi` | action=download | download | — |

### `bom_revisions` — 1 document

Authenticity: **1** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `bomId` | string | 1/1 |
| `changedBy` | string | 1/1 |
| `changedByName` | string | 1/1 |
| `changeReason` | string | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `items` | Array<1> | 1/1 |
| `revisionNumber` | Integer | 1/1 |
| `status` | string | 1/1 |
| `totalCost` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `version` | string | 1/1 |

#### `bom_revisions/m6abme3MB5RAflm3TQlh`  ·  *UNCLASSIFIED*

| Field | Type | Value |
|---|---|---|
| `version` | string | 1.0 |
| `items` | Array<1> | [{"productName":"سكر ","unitCost":25,"unit":"كجم","productCode":"PRD-002","quantity":225,"productId":"6J8crl9xbW7PpXwRQj8t","wastePercentage":0}] |
| `bomId` | string | 0HcPX9tiAQnF2vrETAHL |
| `createdAt` | Timestamp | 1790003333.600000000 |
| `updatedAt` | Timestamp | 1790003364.991000000 |
| `status` | string | superseded |
| `changeReason` | string | اضافة عناصر |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `revisionNumber` | Integer | 1 |
| `changedBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `changedByName` | string | elhamdowner@gmail.com |
| `totalCost` | Integer | 5625 |

### `boms` — 1 document

Authenticity: **1** REAL

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `effectiveFrom` | Timestamp | 1/1 |
| `effectiveTo` | Timestamp | 1/1 |
| `items` | Array<1> | 1/1 |
| `name` | string | 1/1 |
| `notes` | string | 1/1 |
| `productId` | string | 1/1 |
| `status` | string | 1/1 |
| `totalCost` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `version` | string | 1/1 |

#### `boms/0HcPX9tiAQnF2vrETAHL` — تركيبة كريمة الشوكولاتة بالبندق عبوة 200 جرام   ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `effectiveFrom` | Timestamp | 1787616000.000000000 |
| `notes` | string |  |
| `effectiveTo` | Timestamp | 1819065600.000000000 |
| `createdBy` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |
| `status` | string | archived |
| `version` | string | LO25826200AM |
| `productId` | string | upXfAIS7tF6JLMSnUimQ |
| `totalCost` | Integer | 5625 |
| `items` | Array<1> | [{"productId":"6J8crl9xbW7PpXwRQj8t","unitCost":25,"productCode":"PRD-002","productName":"سكر ","wastePercentage":0,"unit":"كجم","quantity":225}] |
| `updatedAt` | Timestamp | 1790067981.738000000 |
| `name` | string | تركيبة كريمة الشوكولاتة بالبندق عبوة 200 جرام  |
| `createdAt` | Timestamp | 1789994020.065000000 |

### `categories` — 2 documents

Authenticity: **2** REAL

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 2/2 |
| `createdBy` | string | 2/2 |
| `deletedAt` | null | 0/2 |
| `description` | string | 2/2 |
| `isActive` | boolean | 2/2 |
| `name` | string | 2/2 |
| `updatedAt` | Timestamp | 2/2 |

#### `categories/7rWh32JhAmX7Ab829Hmd` — منتجات تامة الصنع   ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `createdBy` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |
| `deletedAt` | null | — |
| `updatedAt` | Timestamp | 1789985631.525000000 |
| `isActive` | boolean | true |
| `createdAt` | Timestamp | 1789985631.525000000 |
| `name` | string | منتجات تامة الصنع  |
| `description` | string | منتجات جاهزة للبيع  |

#### `categories/AJVYcBf8nyCl61H5Pfka` — مواد تعبئة وتغليف   ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `createdBy` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |
| `updatedAt` | Timestamp | 1789985462.793000000 |
| `deletedAt` | null | — |
| `isActive` | boolean | true |
| `createdAt` | Timestamp | 1789985462.793000000 |
| `name` | string | مواد تعبئة وتغليف  |
| `description` | string | العبوات والطبات والغطاء الملصقات والكرتون  |

### `cost_centers` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `code` | string | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `description` | string | 1/1 |
| `name` | string | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

#### `cost_centers/bWyYrQG3jtZyVt0maf88` — DEVUXC — DEV-UXCC  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `createdAt` | Timestamp | 1790387479.946000000 |
| `name` | string | DEV-UXCC |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `updatedAt` | Timestamp | 1790387479.946000000 |
| `code` | string | DEVUXC |
| `description` | string | UX sweep cost center |

### `customers` — 5 documents

Authenticity: **1** REAL · **4** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `address` | Map | 5/5 |
| `code` | string | 5/5 |
| `contactPerson` | string | 5/5 |
| `createdAt` | Timestamp | 5/5 |
| `createdBy` | string | 5/5 |
| `deletedAt` | null|Timestamp|Timestamp|Timestamp|Timestamp | 4/5 |
| `email` | string | 5/5 |
| `isActive` | boolean | 5/5 |
| `name` | string | 5/5 |
| `notes` | string | 5/5 |
| `paymentTerms` | string | 5/5 |
| `phone` | string | 5/5 |
| `taxId` | string | 5/5 |
| `updatedAt` | Timestamp | 5/5 |

#### `customers/5I7ClpJAVG7a36hruuvL` — CUS-001 — الاقصي للتجارة  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `taxId` | string |  |
| `contactPerson` | string | الاقصي للتجارة |
| `address` | Map | {"postalCode":"","city":"اسوان","state":"اسوان","line1":"اسوان","country":"مصر","line2":""} |
| `phone` | string | 01288204488 |
| `updatedAt` | Timestamp | 1790002970.096000000 |
| `name` | string | الاقصي للتجارة |
| `deletedAt` | null | — |
| `isActive` | boolean | true |
| `notes` | string |  |
| `email` | string |  |
| `code` | string | CUS-001 |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `paymentTerms` | string | نقدي |
| `createdAt` | Timestamp | 1790002970.096000000 |

#### `customers/EVD1CDEVD1N عميل-حذف` — EVD1CDEVD1N عميل-حذف — EVD1N عميل-حذف  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `notes` | string |  |
| `deletedAt` | Timestamp | 1790400368.476000000 |
| `email` | string | EVD1ndelc@uitest.local |
| `name` | string | EVD1N عميل-حذف |
| `paymentTerms` | string |  |
| `updatedAt` | Timestamp | 1790400368.476000000 |
| `contactPerson` | string | EVD1 جهة |
| `createdAt` | Timestamp | 1790400366.079000000 |
| `isActive` | boolean | true |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `code` | string | EVD1CDEVD1N عميل-حذف |
| `address` | Map | {"state":"","postalCode":"","city":"الاقصر","line2":"","line1":"شارع الاختبار","country":"مصر"} |
| `taxId` | string |  |
| `phone` | string | 0500000012 |

#### `customers/FIX2CDFIX2N عميل-حذف` — FIX2CDFIX2N عميل-حذف — FIX2N عميل-حذف  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `deletedAt` | Timestamp | 1790403395.679000000 |
| `updatedAt` | Timestamp | 1790403395.679000000 |
| `createdAt` | Timestamp | 1790403393.135000000 |
| `email` | string | FIX2ndelc@uitest.local |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `notes` | string |  |
| `isActive` | boolean | true |
| `address` | Map | {"city":"الاقصر","postalCode":"","state":"","country":"مصر","line1":"شارع الاختبار","line2":""} |
| `taxId` | string |  |
| `phone` | string | 0500000012 |
| `name` | string | FIX2N عميل-حذف |
| `paymentTerms` | string |  |
| `code` | string | FIX2CDFIX2N عميل-حذف |
| `contactPerson` | string | FIX2 جهة |

#### `customers/FIX8CDFIX8N عميل-حذف` — FIX8CDFIX8N عميل-حذف — FIX8N عميل-حذف  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `address` | Map | {"postalCode":"","city":"الاقصر","state":"","line1":"شارع الاختبار","country":"مصر","line2":""} |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `notes` | string |  |
| `name` | string | FIX8N عميل-حذف |
| `createdAt` | Timestamp | 1790406059.161000000 |
| `email` | string | FIX8ndelc@uitest.local |
| `paymentTerms` | string |  |
| `deletedAt` | Timestamp | 1790406061.698000000 |
| `updatedAt` | Timestamp | 1790406061.698000000 |
| `code` | string | FIX8CDFIX8N عميل-حذف |
| `isActive` | boolean | true |
| `taxId` | string |  |
| `phone` | string | 0500000012 |
| `contactPerson` | string | FIX8 جهة |

#### `customers/PR03CDPR03N عميل-حذف` — PR03CDPR03N عميل-حذف — PR03N عميل-حذف  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `isActive` | boolean | true |
| `notes` | string |  |
| `email` | string | PR03ndelc@uitest.local |
| `phone` | string | 0500000012 |
| `paymentTerms` | string |  |
| `contactPerson` | string | PR03 جهة |
| `updatedAt` | Timestamp | 1790410821.851000000 |
| `taxId` | string |  |
| `code` | string | PR03CDPR03N عميل-حذف |
| `address` | Map | {"country":"مصر","city":"الاقصر","postalCode":"","line1":"شارع الاختبار","line2":"","state":""} |
| `deletedAt` | Timestamp | 1790410821.851000000 |
| `name` | string | PR03N عميل-حذف |
| `createdAt` | Timestamp | 1790410819.515000000 |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |

### `document_counters` — 12 documents

Authenticity: **12** SYSTEM

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 12/12 |
| `createdBy` | string | 12/12 |
| `updatedAt` | Timestamp | 12/12 |
| `value` | Integer | 12/12 |

| Document ID | Identifier | Name / label | Created |
|---|---|---|---|
| `ADJ` | — | — | 1790415584.588000000 |
| `FP` | — | — | 1790409357.704000000 |
| `GR` | — | — | 1790579116.757000000 |
| `JE` | — | — | 1790579120.307000000 |
| `MRP` | — | — | 1789667787.535000000 |
| `PR` | — | — | 1790579105.241000000 |
| `QTE` | — | — | 1790422392.262000000 |
| `SI` | — | — | 1790424107.368000000 |
| `SO` | — | — | 1790422407.461000000 |
| `TRF` | — | — | 1790415589.703000000 |
| `production_orders` | — | — | 1790416123.967000000 |
| `purchase_orders` | — | — | 1790579111.488000000 |

### `documents` — 7 documents

Authenticity: **7** REAL

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 7/7 |
| `createdBy` | string | 7/7 |
| `deletedAt` | null | 0/7 |
| `mimeType` | string | 7/7 |
| `module` | string | 7/7 |
| `name` | string | 7/7 |
| `referenceId` | string | 7/7 |
| `referenceType` | string | 7/7 |
| `repositoryPath` | string | 7/7 |
| `size` | Integer | 7/7 |
| `type` | string | 7/7 |
| `updatedAt` | Timestamp | 7/7 |
| `uploadedBy` | string | 7/7 |
| `url` | string | 7/7 |

#### `documents/1KiAzpE5ns2a5eMW0T8m` — تقرير مفصل عن سير العمل داخل المصنع.pdf  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `url` | string |  |
| `updatedAt` | Timestamp | 1789850584.494000000 |
| `createdBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `size` | Integer | 194199 |
| `name` | string | تقرير مفصل عن سير العمل داخل المصنع.pdf |
| `referenceId` | string | general |
| `uploadedBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `repositoryPath` | string | production/general/general/1789850581345-___________________________________.pdf |
| `deletedAt` | null | — |
| `referenceType` | string | general |
| `createdAt` | Timestamp | 1789850584.494000000 |
| `mimeType` | string | application/pdf |
| `type` | string | application/pdf |
| `module` | string | production |

#### `documents/5BRTfmHlAj7TqgTdUGNa` — فاتورة انترنت و ارضي (1).pdf  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `deletedAt` | null | — |
| `referenceId` | string | general |
| `module` | string | procurement |
| `size` | Integer | 440230 |
| `uploadedBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `referenceType` | string | general |
| `createdAt` | Timestamp | 1789980749.186000000 |
| `repositoryPath` | string | procurement/general/general/1789980747028-______________________1_.pdf |
| `name` | string | فاتورة انترنت و ارضي (1).pdf |
| `updatedAt` | Timestamp | 1789980749.186000000 |
| `mimeType` | string | application/pdf |
| `type` | string | application/pdf |
| `url` | string |  |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |

#### `documents/7IqPfpS9htt73cIf8U7Y` — تقرير مفصل عن سير العمل داخل المصنع 6.pdf  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `deletedAt` | null | — |
| `repositoryPath` | string | production/general/general/1790347284463-____________________________________6.pdf |
| `referenceId` | string | general |
| `createdAt` | Timestamp | 1790347286.890000000 |
| `size` | Integer | 184168 |
| `mimeType` | string | application/pdf |
| `referenceType` | string | general |
| `updatedAt` | Timestamp | 1790347286.890000000 |
| `module` | string | production |
| `name` | string | تقرير مفصل عن سير العمل داخل المصنع 6.pdf |
| `type` | string | application/pdf |
| `createdBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `uploadedBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `url` | string |  |

#### `documents/Lv3i9XVTc0n1ahVAkj9C` — تقرير مفصل عن سير العمل داخل المصنع 5.pdf  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `type` | string | application/pdf |
| `updatedAt` | Timestamp | 1790197024.368000000 |
| `mimeType` | string | application/pdf |
| `name` | string | تقرير مفصل عن سير العمل داخل المصنع 5.pdf |
| `referenceId` | string | general |
| `createdBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `module` | string | production |
| `uploadedBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `deletedAt` | null | — |
| `referenceType` | string | general |
| `url` | string |  |
| `size` | Integer | 170726 |
| `repositoryPath` | string | production/general/general/1790197016711-____________________________________5.pdf |
| `createdAt` | Timestamp | 1790197024.368000000 |

#### `documents/cM8ICx3MyI0TfEn54xEw` — تقرير مفصل عن سير العمل داخل المصنع 3.pdf  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `createdBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `repositoryPath` | string | production/general/general/1790098880797-____________________________________3.pdf |
| `type` | string | application/pdf |
| `updatedAt` | Timestamp | 1790098883.198000000 |
| `name` | string | تقرير مفصل عن سير العمل داخل المصنع 3.pdf |
| `createdAt` | Timestamp | 1790098883.198000000 |
| `url` | string |  |
| `size` | Integer | 169939 |
| `referenceId` | string | general |
| `module` | string | production |
| `mimeType` | string | application/pdf |
| `referenceType` | string | general |
| `uploadedBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `deletedAt` | null | — |

#### `documents/iCpxdPh4xQzjkxdUEk4N` — تقرير مفصل عن سير العمل داخل المصنع 2.pdf  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `url` | string |  |
| `createdBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `type` | string | application/pdf |
| `name` | string | تقرير مفصل عن سير العمل داخل المصنع 2.pdf |
| `updatedAt` | Timestamp | 1789939552.226000000 |
| `uploadedBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `module` | string | production |
| `mimeType` | string | application/pdf |
| `createdAt` | Timestamp | 1789939552.226000000 |
| `repositoryPath` | string | production/general/general/1789939550081-____________________________________2.pdf |
| `size` | Integer | 276577 |
| `referenceId` | string | general |
| `deletedAt` | null | — |
| `referenceType` | string | general |

#### `documents/jurxweus2e3bnf5xN6ar` — تقرير مفصل عن سير العمل داخل المصنع 4.pdf  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `name` | string | تقرير مفصل عن سير العمل داخل المصنع 4.pdf |
| `url` | string |  |
| `createdAt` | Timestamp | 1790182490.347000000 |
| `module` | string | production |
| `referenceType` | string | general |
| `deletedAt` | null | — |
| `referenceId` | string | general |
| `uploadedBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `type` | string | application/pdf |
| `createdBy` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `mimeType` | string | application/pdf |
| `repositoryPath` | string | production/general/general/1790182487886-____________________________________4.pdf |
| `updatedAt` | Timestamp | 1790182490.347000000 |
| `size` | Integer | 532529 |

### `goods_receipts` — 3 documents

Authenticity: **2** UNCLASSIFIED · **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 3/3 |
| `createdBy` | string | 3/3 |
| `grNumber` | string | 3/3 |
| `items` | Array<36>|Array<1>|Array<36> | 3/3 |
| `landedAllocation` | Array<1> | 1/3 |
| `landedCosts` | Array<0> | 3/3 |
| `notes` | string | 3/3 |
| `postedAt` | Timestamp | 1/3 |
| `postedBy` | string | 1/3 |
| `purchaseOrderId` | string | 3/3 |
| `receivedBy` | string | 3/3 |
| `status` | string | 3/3 |
| `updatedAt` | Timestamp | 3/3 |
| `warehouseId` | string | 3/3 |

#### `goods_receipts/6utnAn9niNHnrFb8El1H`  ·  *UNCLASSIFIED*

| Field | Type | Value |
|---|---|---|
| `updatedAt` | Timestamp | 1790416671.521000000 |
| `items` | Array<36> | [{"unitPrice":25,"unit":"كجم","quantity":425,"productId":"6J8crl9xbW7PpXwRQj8t","productName":"سكر ","totalPrice":10625,"productCode":"PRD-002"},{"productName":"لبن بودر","unitPrice":248,"quantity":45,"unit":"كجم","produ |
| `createdBy` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |
| `purchaseOrderId` | string | 3yJmzzmjoumfDthTtBG9 |
| `warehouseId` | string | sDDanco3cRNVJ3nvfVED |
| `status` | string | draft |
| `receivedBy` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |
| `grNumber` | string | GR-000011 |
| `landedCosts` | Array<0> | [] |
| `notes` | string |  |
| `createdAt` | Timestamp | 1790416671.521000000 |

#### `goods_receipts/D8g38vvo8FUfcbT7daZF`  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `postedAt` | Timestamp | 1790579124.286000000 |
| `landedAllocation` | Array<1> | [{"productId":"PRODWF2-20260928-v9cwd-prod","amount":0}] |
| `purchaseOrderId` | string | W7lqehj6yh6SRXbx6i5X |
| `landedCosts` | Array<0> | [] |
| `items` | Array<1> | [{"id":"line-1","totalPrice":200,"productName":"Probe Widget","unit":"pcs","quantity":10,"productId":"PRODWF2-20260928-v9cwd-prod","unitPrice":20}] |
| `notes` | string | prod service workflow |
| `createdAt` | Timestamp | 1790579116.968000000 |
| `warehouseId` | string | PRODWF2-20260928-v9cwd-wh |
| `status` | string | posted |
| `createdBy` | string | PRODWF2-20260928-v9cwd-uid-a |
| `receivedBy` | string | PRODWF2-20260928-v9cwd-uid-a |
| `grNumber` | string | GR-000013 |
| `updatedAt` | Timestamp | 1790579124.347000000 |
| `postedBy` | string | PRODWF2-20260928-v9cwd-uid-a |

#### `goods_receipts/Mozb3e4vuPoUVb1vYoC7`  ·  *UNCLASSIFIED*

| Field | Type | Value |
|---|---|---|
| `warehouseId` | string | sDDanco3cRNVJ3nvfVED |
| `items` | Array<36> | [{"quantity":425,"totalPrice":10625,"unitPrice":25,"productCode":"PRD-002","productId":"6J8crl9xbW7PpXwRQj8t","productName":"سكر ","unit":"كجم"},{"totalPrice":11160,"quantity":45,"productCode":"PRD-004","productId":"zNDl |
| `createdAt` | Timestamp | 1790071578.944000000 |
| `grNumber` | string | GR-000001 |
| `status` | string | draft |
| `updatedAt` | Timestamp | 1790071578.944000000 |
| `receivedBy` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |
| `landedCosts` | Array<0> | [] |
| `purchaseOrderId` | string | 3yJmzzmjoumfDthTtBG9 |
| `notes` | string |  |
| `createdBy` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |

### `journal_entries` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `currency` | string | 1/1 |
| `description` | string | 1/1 |
| `entryDate` | Timestamp | 1/1 |
| `entryNumber` | string | 1/1 |
| `lines` | Array<2> | 1/1 |
| `periodId` | string | 1/1 |
| `postedAt` | Timestamp | 1/1 |
| `postedBy` | string | 1/1 |
| `sourceDocumentId` | string | 1/1 |
| `sourceDocumentType` | string | 1/1 |
| `sourceModule` | string | 1/1 |
| `status` | string | 1/1 |
| `totalCredit` | Integer | 1/1 |
| `totalDebit` | Integer | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

#### `journal_entries/29q9k0EnWGnFZToBaHSE`  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `entryNumber` | string | JE-000024 |
| `sourceDocumentType` | string | purchase_receipt |
| `sourceModule` | string | procurement |
| `createdAt` | Timestamp | 1790579124.285000000 |
| `currency` | string | EGP |
| `postedAt` | Timestamp | 1790579124.285000000 |
| `createdBy` | string | PRODWF2-20260928-v9cwd-uid-a |
| `totalDebit` | Integer | 200 |
| `postedBy` | string | PRODWF2-20260928-v9cwd-uid-a |
| `entryDate` | Timestamp | 1790579119.691000000 |
| `status` | string | posted |
| `description` | string | Goods Receipt GR-000013 - Probe Supplier |
| `periodId` | string | PRODWF2-20260928-v9cwd-fp |
| `totalCredit` | Integer | 200 |
| `sourceDocumentId` | string | D8g38vvo8FUfcbT7daZF |
| `updatedAt` | Timestamp | 1790579124.285000000 |
| `lines` | Array<2> | [{"id":"line-1","accountName":"المواد الخام","accountCode":"1141","accountId":"nBMrm9Uxq9dBgIghg6uq","credit":0,"description":"GR-000013 - Probe Widget (10 × 20)","debit":200},{"accountName":"حسابات الدفع","accountId":"1 |

### `locations` — 3 documents

Authenticity: **3** REAL

| Field | Type | Filled |
|---|---|---:|
| `code` | string | 3/3 |
| `createdAt` | Timestamp | 3/3 |
| `createdBy` | string | 3/3 |
| `deletedAt` | null | 0/3 |
| `isActive` | boolean | 3/3 |
| `name` | string | 3/3 |
| `notes` | string | 3/3 |
| `updatedAt` | Timestamp | 3/3 |
| `warehouseId` | string | 3/3 |

#### `locations/2Te3XiKDGAaXdJpuHZwa` — LOC-001 — المواد الخام  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `createdAt` | Timestamp | 1790003140.051000000 |
| `warehouseId` | string | sDDanco3cRNVJ3nvfVED |
| `updatedAt` | Timestamp | 1790003140.051000000 |
| `code` | string | LOC-001 |
| `deletedAt` | null | — |
| `notes` | string |  |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `isActive` | boolean | true |
| `name` | string | المواد الخام |

#### `locations/WkFI1G0NWIHCJMOKHGjG` — LOC-002 — مواد التعبئة و التغليف  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `notes` | string |  |
| `name` | string | مواد التعبئة و التغليف |
| `createdAt` | Timestamp | 1790003167.261000000 |
| `deletedAt` | null | — |
| `warehouseId` | string | sDDanco3cRNVJ3nvfVED |
| `updatedAt` | Timestamp | 1790003167.261000000 |
| `code` | string | LOC-002 |
| `isActive` | boolean | true |

#### `locations/hGBroPdxhDIkaFpypm79` — LOC-003 — المنتج التام  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `updatedAt` | Timestamp | 1790003199.906000000 |
| `deletedAt` | null | — |
| `notes` | string |  |
| `isActive` | boolean | true |
| `code` | string | LOC-003 |
| `createdAt` | Timestamp | 1790003199.906000000 |
| `name` | string | المنتج التام |
| `warehouseId` | string | sDDanco3cRNVJ3nvfVED |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |

### `mrp_runs` — 1 document

Authenticity: **1** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `completedAt` | Timestamp | 1/1 |
| `componentsAnalyzed` | Integer | 1/1 |
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `forecastsProcessed` | Integer | 1/1 |
| `lowStockItems` | Integer | 1/1 |
| `plannedOrdersGenerated` | Integer | 1/1 |
| `productionOrdersProcessed` | Integer | 1/1 |
| `runNumber` | string | 1/1 |
| `salesOrdersProcessed` | Integer | 1/1 |
| `shortagesFound` | Integer | 1/1 |
| `startedAt` | Timestamp | 1/1 |
| `status` | string | 1/1 |
| `summary` | Map | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

#### `mrp_runs/QBacJ1KJgqZHd25b5vS4`  ·  *UNCLASSIFIED*

| Field | Type | Value |
|---|---|---|
| `lowStockItems` | Integer | 0 |
| `salesOrdersProcessed` | Integer | 0 |
| `forecastsProcessed` | Integer | 0 |
| `runNumber` | string | MRP-000001 |
| `componentsAnalyzed` | Integer | 0 |
| `plannedOrdersGenerated` | Integer | 0 |
| `completedAt` | Timestamp | 1789667788.519000000 |
| `startedAt` | Timestamp | 1789667787.339000000 |
| `status` | string | completed |
| `productionOrdersProcessed` | Integer | 0 |
| `shortagesFound` | Integer | 0 |
| `createdAt` | Timestamp | 1789667788.238000000 |
| `summary` | Map | {"totalGrossRequirements":0,"totalNetRequirements":0,"totalPlannedOrderReleases":0,"totalShortageCost":0} |
| `updatedAt` | Timestamp | 1789667789.180000000 |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |

### `notifications` — 5 documents

Authenticity: **3** FIXTURE · **2** UNCLASSIFIED

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 5/5 |
| `createdBy` | string | 5/5 |
| `isRead` | boolean | 5/5 |
| `link` | string | 5/5 |
| `message` | string | 5/5 |
| `title` | string | 5/5 |
| `type` | string | 5/5 |
| `updatedAt` | Timestamp | 5/5 |
| `userId` | string | 5/5 |

#### `notifications/7epdDiBaUXGRER0aqJoP`  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `updatedAt` | Timestamp | 1790579040.716000000 |
| `link` | string | /procurement/requisitions |
| `message` | string | تم اعتماد طلب الشراء PR-000017. |
| `userId` | string | PRODWF2-20260928-cut3g-uid-a |
| `createdAt` | Timestamp | 1790579040.716000000 |
| `createdBy` | string | PRODWF2-20260928-cut3g-uid-b |
| `title` | string | تم اعتماد طلب شراء |
| `isRead` | boolean | false |
| `type` | string | success |

#### `notifications/8ZMcBsU6cDYw2sCREjct`  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `isRead` | boolean | false |
| `createdAt` | Timestamp | 1790579109.395000000 |
| `createdBy` | string | PRODWF2-20260928-v9cwd-uid-b |
| `updatedAt` | Timestamp | 1790579109.395000000 |
| `title` | string | تم اعتماد طلب شراء |
| `link` | string | /procurement/requisitions |
| `type` | string | success |
| `userId` | string | PRODWF2-20260928-v9cwd-uid-a |
| `message` | string | تم اعتماد طلب الشراء PR-000018. |

#### `notifications/b732uanZsukSllZ2DgMb`  ·  *UNCLASSIFIED*

| Field | Type | Value |
|---|---|---|
| `title` | string | تم اعتماد طلب شراء |
| `isRead` | boolean | false |
| `type` | string | success |
| `link` | string | /procurement/requisitions |
| `userId` | string | محمود عبد الحميد |
| `updatedAt` | Timestamp | 1789848135.987000000 |
| `message` | string | تم اعتماد طلب الشراء PR-000001. |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `createdAt` | Timestamp | 1789848135.987000000 |

#### `notifications/nIQX4XWndzbDb5ucug4K`  ·  *UNCLASSIFIED*

| Field | Type | Value |
|---|---|---|
| `type` | string | success |
| `message` | string | تم اعتماد طلب الشراء PR-000002. |
| `isRead` | boolean | false |
| `title` | string | تم اعتماد طلب شراء |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `createdAt` | Timestamp | 1790066554.565000000 |
| `link` | string | /procurement/requisitions |
| `userId` | string | سارة عبدالرحيم  |
| `updatedAt` | Timestamp | 1790066554.565000000 |

#### `notifications/zS6YnkGMhO9svATuk4BD`  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `createdBy` | string | PRODWF2-20260928-f1bts-uid-b |
| `link` | string | /procurement/requisitions |
| `createdAt` | Timestamp | 1790578922.628000000 |
| `isRead` | boolean | false |
| `updatedAt` | Timestamp | 1790578922.628000000 |
| `title` | string | تم اعتماد طلب شراء |
| `userId` | string | PRODWF2-20260928-f1bts-uid-a |
| `type` | string | success |
| `message` | string | تم اعتماد طلب الشراء PR-000016. |

### `products` — 18 documents

Authenticity: **18** REAL

| Field | Type | Filled |
|---|---|---:|
| `abcClass` | string | 8/18 |
| `barcode` | string | 18/18 |
| `categoryId` | string | 18/18 |
| `code` | string | 18/18 |
| `costPrice` | Integer | 18/18 |
| `createdAt` | Timestamp | 18/18 |
| `createdBy` | string | 18/18 |
| `deletedAt` | null | 0/18 |
| `description` | string | 18/18 |
| `isActive` | boolean | 18/18 |
| `name` | string | 18/18 |
| `notes` | string | 18/18 |
| `packageUnit` | string | 18/18 |
| `unit` | string | 18/18 |
| `unitPrice` | Integer | 18/18 |
| `updatedAt` | Timestamp | 18/18 |

| Document ID | Identifier | Name / label | Created | By | Class |
|---|---|---|---|---|---|
| `2C3QDonQcsPkRQJAoPmB` | code=PRD-036 | جيلاتينا غذائي كيس *750 جرام | 1790064359.604000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `2Xt1vRc3rCu8IE9ieidt` | code=PRD-019 | عبوه زجاج 200 جرام  | 1789992327.676000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `2yuVnxAQZwfxkWStoCCc` | code=PRD-015 | ديمودان GMS  مواد حافظة | 1789990865.417000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `3XI1meHcoSQqnl40jYGr` | code=PRD-011 | PGPR بلسجارد 4120 | 1789988299.710000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `4S22QOmLfinxhPqQugl3` | code=PRD-026 | جوز هند ناعم  | 1790062169.117000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `5PAtItZJZ4O3v006KWsG` | code=PRD-003 | زيت اسبريد | 1789986939.039000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `6J8crl9xbW7PpXwRQj8t` | code=PRD-002 | سكر  | 1789986740.098000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `87nShuHxwg71ldq5mc6Y` | code=PRD-005 | ليسيثن | 1789987102.447000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `9y2quRcOWEaRJuGX6Iu5` | code=PRD-012 | ملح طعام  | 1789988563.066000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `A9A1O7007B2kSrZeZKwX` | code=PRD-033 | لون اخضر (زيت )  | 1790064069.160000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `DNsQs02LsuwTC18PWoQa` | code=PRD-017 | طعم الحليب المكثف ( سائل ) كود AS07536 | 1789991334.899000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `DrXe8m6kuvQfyWWOzaHi` | code=PRD-032 | طعم البستاشيو  (سائل ) كود  AS07533  | 1790063894.148000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `EUrSUoj3HZyXD2Fik8rX` | code=PRD-034 | طعم فراولة (بودر ) | 1790064181.496000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `EgVcxyl5DsxyxB7tcBwJ` | code=PRD-020 | عبوه زجاج 350 جرام  | 1789992379.107000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `GYbFha5VfEDHyp8YxeB5` | code=PRD-016 | طعم البندق (سائل ) كود  AS07529  | 1789991136.099000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `HbkL9A7O5Ap6uzzj6BJ7` | code=PRD-033 | لون ابيض بودر  | 1790063974.745000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `LoV3In4CsJL3whCVbe3b` | code=PRD-025 | عجينة كاكاو  | 1790062110.747000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |
| `MqWhYlZOxVmTE1tGEAxN` | code=PRD-018 | فانيليا (بودر)  | 1789991827.848000000 | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 | REAL |

### `purchase_orders` — 2 documents

Authenticity: **1** UNCLASSIFIED · **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `approvedAt` | Timestamp | 1/2 |
| `approvedBy` | string | 1/2 |
| `createdAt` | Timestamp | 2/2 |
| `createdBy` | string | 2/2 |
| `items` | Array<36>|Array<1> | 2/2 |
| `notes` | string | 1/2 |
| `orderedBy` | string | 2/2 |
| `poNumber` | string | 2/2 |
| `requisitionId` | string | 1/2 |
| `sentAt` | Timestamp | 1/2 |
| `status` | string | 2/2 |
| `subtotal` | Integer | 2/2 |
| `supplierId` | string | 2/2 |
| `tax` | Integer | 2/2 |
| `total` | Integer | 2/2 |
| `updatedAt` | Timestamp | 2/2 |

#### `purchase_orders/3yJmzzmjoumfDthTtBG9`  ·  *UNCLASSIFIED*

| Field | Type | Value |
|---|---|---|
| `items` | Array<36> | [{"unitPrice":25,"quantity":425,"unit":"كجم","productId":"6J8crl9xbW7PpXwRQj8t","totalPrice":10625,"productName":"سكر ","productCode":"PRD-002"},{"quantity":45,"unit":"كجم","totalPrice":11160,"productCode":"PRD-004","pro |
| `createdAt` | Timestamp | 1790068124.824000000 |
| `approvedBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `createdBy` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |
| `approvedAt` | Timestamp | 1790068261.124000000 |
| `supplierId` | string | ruN2tz3LAc9aBTL1rAvh |
| `requisitionId` | string | Tj4W9cZaKkKCJOZOdTdJ |
| `status` | string | sent |
| `subtotal` | Integer | 158571 |
| `total` | Integer | 158571 |
| `sentAt` | Timestamp | 1790068289.125000000 |
| `tax` | Integer | 0 |
| `orderedBy` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |
| `poNumber` | string | PO-000002 |
| `updatedAt` | Timestamp | 1790068289.570000000 |

#### `purchase_orders/FSUjhoOybTDemLYhiV39`  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `orderedBy` | string | PRODWF2-20260928-cut3g-uid-a |
| `total` | Integer | 200 |
| `items` | Array<1> | [{"productName":"Probe Widget","totalPrice":200,"unit":"pcs","unitPrice":20,"productId":"PRODWF2-20260928-cut3g-prod","id":"line-1","quantity":10}] |
| `updatedAt` | Timestamp | 1790579043.118000000 |
| `notes` | string | prod service workflow |
| `status` | string | draft |
| `poNumber` | string | PO-000014 |
| `createdBy` | string | PRODWF2-20260928-cut3g-uid-a |
| `createdAt` | Timestamp | 1790579043.118000000 |
| `tax` | Integer | 0 |
| `supplierId` | string | PRODWF2-20260928-cut3g-sup |
| `subtotal` | Integer | 200 |

### `roles` — 1 document

Authenticity: **1** REAL

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `description` | string | 1/1 |
| `isSystem` | boolean | 1/1 |
| `name` | string | 1/1 |
| `permissions` | Array<8> | 1/1 |
| `updatedAt` | Timestamp | 1/1 |

#### `roles/EazDf0GJXA8uWUNc36uj` — المحاسب  ·  *REAL*

| Field | Type | Value |
|---|---|---|
| `name` | string | المحاسب |
| `isSystem` | boolean | false |
| `createdAt` | Timestamp | 1789846072.560000000 |
| `description` | string | كل ما يخص المحاسبة |
| `updatedAt` | Timestamp | 1789846072.560000000 |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `permissions` | Array<8> | [assets:write, accounting:read, accounting:write, sales:approve, accounting:post, reports:read, reports:export, assets:read] |

### `stock_movements` — 1 document

Authenticity: **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 1/1 |
| `createdBy` | string | 1/1 |
| `movementType` | string | 1/1 |
| `notes` | string | 1/1 |
| `productId` | string | 1/1 |
| `quantity` | Integer | 1/1 |
| `referenceId` | string | 1/1 |
| `referenceType` | string | 1/1 |
| `updatedAt` | Timestamp | 1/1 |
| `warehouseId` | string | 1/1 |

#### `stock_movements/TB6CzK3DW6eH799C90YU`  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `referenceId` | string | D8g38vvo8FUfcbT7daZF |
| `notes` | string | Goods receipt GR-000013 for PO PO-000015 |
| `quantity` | Integer | 10 |
| `movementType` | string | in |
| `createdBy` | string | PRODWF2-20260928-v9cwd-uid-a |
| `createdAt` | Timestamp | 1790579124.347000000 |
| `referenceType` | string | goods_receipt |
| `warehouseId` | string | PRODWF2-20260928-v9cwd-wh |
| `updatedAt` | Timestamp | 1790579124.347000000 |
| `productId` | string | PRODWF2-20260928-v9cwd-prod |

### `users` — 4 documents

Authenticity: **3** UNCLASSIFIED · **1** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `createdAt` | Timestamp | 4/4 |
| `deletedAt` | null | 0/4 |
| `displayName` | string | 4/4 |
| `email` | string | 4/4 |
| `firebaseUid` | string | 3/4 |
| `isActive` | boolean | 4/4 |
| `phone` | string | 3/4 |
| `roleId` | string | 4/4 |
| `updatedAt` | Timestamp | 4/4 |

#### `users/1TjVxSFStKMnCVu8w8OZlj21azD2`  ·  *UNCLASSIFIED*

| Field | Type | Value |
|---|---|---|
| `updatedAt` | Timestamp | 1789847331.518000000 |
| `phone` | string | +20 11 47925507 |
| `createdAt` | Timestamp | 1789846851.354000000 |
| `deletedAt` | null | — |
| `isActive` | boolean | true |
| `firebaseUid` | string | 1TjVxSFStKMnCVu8w8OZlj21azD2 |
| `roleId` | string | QpWWjAnT3J1XpVlNMoOf |
| `email` | string | sarah@gmail.com |
| `displayName` | string | sarah |

#### `users/5QpUZn3OL2UrnKYB4eJZ8tYEuMA3`  ·  *UNCLASSIFIED*

| Field | Type | Value |
|---|---|---|
| `phone` | string | +20 10 70242104 |
| `createdAt` | Timestamp | 1789846507.898000000 |
| `deletedAt` | null | — |
| `updatedAt` | Timestamp | 1789846629.425000000 |
| `isActive` | boolean | true |
| `roleId` | string | manager-role |
| `firebaseUid` | string | 5QpUZn3OL2UrnKYB4eJZ8tYEuMA3 |
| `displayName` | string | Mahmoud hassan |
| `email` | string | mahmoudhassan@gmail.com |

#### `users/CRfdtRcyikTOpC9hYPjT37qjejj1`  ·  *UNCLASSIFIED*

| Field | Type | Value |
|---|---|---|
| `roleId` | string | owner |
| `firebaseUid` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `displayName` | string | Elhamd Owner |
| `email` | string | ElhamdOwner@gmail.com |
| `updatedAt` | Timestamp | 1789038674.732000000 |
| `deletedAt` | null | — |
| `isActive` | boolean | true |
| `createdAt` | Timestamp | 1789038674.732000000 |

#### `users/WETCryBprOdcKUdrV6kr58pACbQ2`  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `updatedAt` | Timestamp | 1789238285.369000000 |
| `phone` | string |  |
| `createdAt` | Timestamp | 1789238285.369000000 |
| `isActive` | boolean | true |
| `displayName` | string | Approver |
| `email` | string | approver@uitest.local |
| `deletedAt` | null | — |
| `roleId` | string | admin-role |

### `warehouses` — 3 documents

Authenticity: **3** FIXTURE

| Field | Type | Filled |
|---|---|---:|
| `address` | Map | 3/3 |
| `code` | string | 3/3 |
| `createdAt` | Timestamp | 3/3 |
| `createdBy` | string | 3/3 |
| `deletedAt` | Timestamp|null|null | 1/3 |
| `isActive` | boolean | 3/3 |
| `name` | string | 3/3 |
| `negativeStockPolicy` | string | 3/3 |
| `notes` | string | 3/3 |
| `updatedAt` | Timestamp | 3/3 |

#### `warehouses/FIX2WDFIX2N مخزن-حذف` — FIX2WDFIX2N مخزن-حذف — FIX2N مخزن-حذف  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `negativeStockPolicy` | string | inherit |
| `code` | string | FIX2WDFIX2N مخزن-حذف |
| `deletedAt` | Timestamp | 1790403402.434000000 |
| `name` | string | FIX2N مخزن-حذف |
| `address` | Map | {"line1":"شارع الحذف","country":"مصر","state":"","city":"الاقصر","postalCode":"","line2":""} |
| `createdAt` | Timestamp | 1790403400.229000000 |
| `notes` | string |  |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `isActive` | boolean | true |
| `updatedAt` | Timestamp | 1790403402.434000000 |

#### `warehouses/FIX4WFIX4 مخزن` — FIX4WFIX4 مخزن — FIX4 مخزن  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `name` | string | FIX4 مخزن |
| `negativeStockPolicy` | string | inherit |
| `deletedAt` | null | — |
| `isActive` | boolean | true |
| `code` | string | FIX4WFIX4 مخزن |
| `createdAt` | Timestamp | 1790404475.507000000 |
| `notes` | string |  |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `address` | Map | {"line1":"شارع المخزن","postalCode":"","state":"","country":"مصر","city":"الاقصر","line2":""} |
| `updatedAt` | Timestamp | 1790404475.507000000 |

#### `warehouses/FIX5WFIX5 مخزن` — FIX5WFIX5 مخزن — FIX5 مخزن  ·  *FIXTURE*

| Field | Type | Value |
|---|---|---|
| `address` | Map | {"line1":"شارع المخزن","city":"الاقصر","postalCode":"","state":"","line2":"","country":"مصر"} |
| `createdAt` | Timestamp | 1790404908.986000000 |
| `deletedAt` | null | — |
| `name` | string | FIX5 مخزن |
| `code` | string | FIX5WFIX5 مخزن |
| `isActive` | boolean | true |
| `notes` | string |  |
| `createdBy` | string | CRfdtRcyikTOpC9hYPjT37qjejj1 |
| `updatedAt` | Timestamp | 1790404908.986000000 |
| `negativeStockPolicy` | string | inherit |

## 3. Current state vs the 2026-09-17 backup

| Collection | Now | 2026-09-17 | Delta |
|---|---:|---:|---|
| `account_balances` | 2 | 0 | +2 |
| `accounting_settings` | 1 | 1 | — |
| `accounts` | 30 | 38 | **−8** |
| `assets` | 0 | 1 | **−1** |
| `audit_logs` | 79 | 632 | **−553** |
| `bom_revisions` | 1 | 0 | +1 |
| `boms` | 1 | 1 | — |
| `capas` | 0 | 1 | **−1** |
| `categories` | 2 | 28 | **−26** |
| `cost_centers` | 1 | 1 | — |
| `customer_invoices` | 0 | 1 | **−1** |
| `customers` | 5 | 49 | **−44** |
| `deliveries` | 0 | 1 | **−1** |
| `depreciation_runs` | 0 | 2 | **−2** |
| `document_counters` | 12 | 17 | **−5** |
| `documents` | 7 | 2 | +5 |
| `fiscal_periods` | 0 | 2 | **−2** |
| `goods_receipts` | 3 | 6 | **−3** |
| `journal_entries` | 1 | 13 | **−12** |
| `locations` | 3 | 25 | **−22** |
| `maintenance_work_orders` | 0 | 1 | **−1** |
| `mrp_planned_orders` | 0 | 1 | **−1** |
| `mrp_results` | 0 | 1 | **−1** |
| `mrp_runs` | 1 | 1 | — |
| `ncrs` | 0 | 2 | **−2** |
| `notifications` | 5 | 0 | +5 |
| `payments` | 0 | 2 | **−2** |
| `production_orders` | 0 | 2 | **−2** |
| `production_routings` | 0 | 1 | **−1** |
| `products` | 18 | 55 | **−37** |
| `purchase_orders` | 2 | 14 | **−12** |
| `purchase_requisitions` | 0 | 6 | **−6** |
| `quality_inspections` | 0 | 2 | **−2** |
| `quotations` | 0 | 1 | **−1** |
| `roles` | 1 | 0 | +1 |
| `sales_orders` | 0 | 1 | **−1** |
| `spare_part_usage` | 0 | 1 | **−1** |
| `spare_parts` | 0 | 1 | **−1** |
| `stock_levels` | 0 | 4 | **−4** |
| `stock_lots` | 0 | 4 | **−4** |
| `stock_movements` | 1 | 7 | **−6** |
| `supplier_invoices` | 0 | 1 | **−1** |
| `suppliers` | 0 | 49 | **−49** |
| `users` | 4 | 0 | +4 |
| `warehouses` | 3 | 52 | **−49** |
| `work_centers` | 0 | 1 | **−1** |

## 4. Blockers visible in the current state

1. **Authorization.** `roles` holds 1 orphan referenced by nobody. `manager-role`,
   `inventory-clerk-role` and `QpWWjAnT3J1XpVlNMoOf` are all missing, so 4 real staff
   cannot be authorized. `owner` is unaffected — the code bypasses the collection.
2. **Warehouses.** All 3 present are `FIX*` test fixtures; the one real warehouse
   `WH-003 مقـر المصنع` is gone. Inventory cannot be located.
3. **Suppliers.** Empty. Procurement cannot function.
4. **Fiscal periods.** Empty. **No journal entry can be posted** without an open period.
5. **Stock levels.** Empty.
6. **Broken journal entry.** The single entry `29q9k0EnWGnFZToBaHSE` (`JE-000024`) is
   my test fixture and references a non-existent account and a non-existent period.
7. **63 of 65 Auth accounts are `uitest` fixtures**, holding claims for 5 role ids that
   have no role document.
