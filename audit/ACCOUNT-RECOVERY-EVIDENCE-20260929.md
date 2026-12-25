# ACCOUNT RECOVERY EVIDENCE — 2026-09-29

**Project:** `elhamd-erp-b755a`  
**Mode:** READ_ONLY  
**Snapshot:** `backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json` (generated 2026-09-26T18:34:03.671Z, 62 accounts)  
**Live at run time:** 30 accounts, 112 audit logs  
**Generated:** 2026-09-29T02:09:56.613Z

> This phase is evidence only. Nothing was restored, created, or deployed.

## VERDICT

- Account-reference fields examined: **20**
- **PRESENT** (resolves to a live account): **9**
- **MISSING** (reference is dangling): **9**
- NOT CONFIGURED (field unset): **2**
- Missing refs recoverable with exact id **and** full payload: **9**
- Missing refs with exact id but partial payload only: **0**
- Code only: **0**  •  No evidence: **0**

## STEP 1 + 2 + 3 — ALL 20 SETTINGS FIELDS

| # | Field | Referenced ID | Status | Live code / name | Snapshot exact-ID match | Evidence class |
|---|---|---|---|---|---|---|
| 1 | `defaultCashAccountId` | `YUOvA3l80OYR1ArEGStH` | **MISSING** | — | **FOUND** `1110` النقدية | EXACT_ID_AND_PAYLOAD_RECOVERABLE |
| 2 | `defaultBankAccountId` | `rqpvvWgJ1Yomx9FefAMq` | **MISSING** | — | **FOUND** `1120` البنوك | EXACT_ID_AND_PAYLOAD_RECOVERABLE |
| 3 | `defaultReceivablesAccountId` | `Ep35bqfpWT1Fo0sVvLBa` | **PRESENT** | `1130` حسابات القبض | not found | — |
| 4 | `defaultPayablesAccountId` | `1sRd7VT9cxyXaJWAHeg6` | **PRESENT** | `2110` حسابات الدفع | not found | — |
| 5 | `defaultInventoryAccountId` | `nBMrm9Uxq9dBgIghg6uq` | **MISSING** | — | **FOUND** `1141` المواد الخام | EXACT_ID_AND_PAYLOAD_RECOVERABLE |
| 6 | `defaultRetainedEarningsAccountId` | `hesd3YwJ2wtBmpo4d1ej` | **MISSING** | — | **FOUND** `3200` الأرباح المحتجزة | EXACT_ID_AND_PAYLOAD_RECOVERABLE |
| 7 | `defaultRevenueAccountId` | `ktKAnOYOuoEzxIkVXRZP` | **MISSING** | — | **FOUND** `4100` إيرادات المبيعات | EXACT_ID_AND_PAYLOAD_RECOVERABLE |
| 8 | `defaultCostOfGoodsSoldAccountId` | `bseoSi9aAwSX1rCcnuf1` | **MISSING** | — | **FOUND** `5100` تكلفة البضاعة المباعة | EXACT_ID_AND_PAYLOAD_RECOVERABLE |
| 9 | `defaultWorkInProgressAccountId` | `D310EUwrROcD7A0pvaG8` | **PRESENT** | `1145` المخزون تحت التشغيل (WIP) | not found | — |
| 10 | `defaultFinishedGoodsAccountId` | `aVQjFgk5DdgVFid0n331` | **MISSING** | — | **FOUND** `1150` البضائع التامة الصنع | EXACT_ID_AND_PAYLOAD_RECOVERABLE |
| 11 | `defaultManufacturingOverheadAccountId` | `Hj1VzSZOHpKplhIot3sz` | **PRESENT** | `5500` مصروفات التصنيع | not found | — |
| 12 | `defaultLaborClearingAccountId` | `YUOvA3l80OYR1ArEGStH` | **MISSING** | — | **FOUND** `1110` النقدية | EXACT_ID_AND_PAYLOAD_RECOVERABLE |
| 13 | `defaultScrapAccountId` | `3xBGmVSx0DJ5b4Gzvoq8` | **PRESENT** | `5600` البواقي الإنتاجية | not found | — |
| 14 | `defaultProductionVarianceAccountId` | `AvIhBSINRPYQPRJjHd8F` | **PRESENT** | `5700` فروقات التكلفة الإنتاجية | not found | — |
| 15 | `defaultAccumulatedDepreciationAccountId` | _(unset)_ | **NOT_CONFIGURED** | — | not found | — |
| 16 | `defaultDepreciationExpenseAccountId` | `0XRyzV5JvwlyjKTimKor` | **PRESENT** | `5800` مصروف الإهلاك | not found | — |
| 17 | `defaultDisposalGainLossAccountId` | `4XIwyTeSElOqSnYTwCiF` | **PRESENT** | `5900` خسارة التخلص من الأصول | not found | — |
| 18 | `defaultVatReceivableAccountId` | `3DC66E0rj5BIVYBaLSYR` | **PRESENT** | `1160` ضريبة القيمة المضافة المدينة | not found | — |
| 19 | `defaultVatPayableAccountId` | `wABKimc8m5M2RMO9XWua` | **MISSING** | — | **FOUND** `2130` ضريبة القيمة المضافة الدائنة | EXACT_ID_AND_PAYLOAD_RECOVERABLE |
| 20 | `defaultExchangeGainLossAccountId` | _(unset)_ | **NOT_CONFIGURED** | — | not found | — |

## STEP 2 — EXACT-DOCUMENT-ID EVIDENCE (09-26 snapshot)

### `defaultCashAccountId` → `YUOvA3l80OYR1ArEGStH`

- Document path: `projects/elhamd-erp-b755a/databases/(default)/documents/accounts/YUOvA3l80OYR1ArEGStH`
- Code / name: `1110` النقدية
- Type / category: asset / current_asset
- Parent: الأصول المتداولة (`j4FHgRyxMKdYMgyPGKhC`, code 1100), level 3
- Source: backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json -> collections.accounts[_path ends "YUOvA3l80OYR1ArEGStH"]
- Payload SHA-256: `5396d56893e857a224a41fcbc870bd17f87deaeb33884277d8bde4469bc6a72f` (18 fields)
- **Proves exact original Firestore id:** true
  - The Firestore dump records the document resource name "projects/elhamd-erp-b755a/databases/(default)/documents/accounts/YUOvA3l80OYR1ArEGStH", whose final path segment is the original Firestore document id. The id is therefore proven, not inferred.

Full payload:

```json
{
  "accountType": "asset",
  "allowPosting": true,
  "cashFlowCategory": null,
  "category": "current_asset",
  "code": "1110",
  "createdAt": {
    "$timestamp": "2026-09-21T09:44:26.425Z"
  },
  "createdBy": "5QpUZn3OL2UrnKYB4eJZ8tYEuMA3",
  "deletedAt": null,
  "description": null,
  "isActive": true,
  "isGroup": false,
  "isInventory": null,
  "level": 3,
  "name": "النقدية",
  "parentCode": "1100",
  "parentId": "j4FHgRyxMKdYMgyPGKhC",
  "parentName": "الأصول المتداولة",
  "updatedAt": {
    "$timestamp": "2026-09-21T09:44:26.425Z"
  }
}
```

### `defaultBankAccountId` → `rqpvvWgJ1Yomx9FefAMq`

- Document path: `projects/elhamd-erp-b755a/databases/(default)/documents/accounts/rqpvvWgJ1Yomx9FefAMq`
- Code / name: `1120` البنوك
- Type / category: asset / current_asset
- Parent: الأصول المتداولة (`j4FHgRyxMKdYMgyPGKhC`, code 1100), level 3
- Source: backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json -> collections.accounts[_path ends "rqpvvWgJ1Yomx9FefAMq"]
- Payload SHA-256: `b8e40d00ddeb11a07f8addd7e4171675a8dffeecb02ab9c0e466df7c22b1b84c` (18 fields)
- **Proves exact original Firestore id:** true
  - The Firestore dump records the document resource name "projects/elhamd-erp-b755a/databases/(default)/documents/accounts/rqpvvWgJ1Yomx9FefAMq", whose final path segment is the original Firestore document id. The id is therefore proven, not inferred.

Full payload:

```json
{
  "accountType": "asset",
  "allowPosting": true,
  "cashFlowCategory": null,
  "category": "current_asset",
  "code": "1120",
  "createdAt": {
    "$timestamp": "2026-09-21T09:44:27.311Z"
  },
  "createdBy": "5QpUZn3OL2UrnKYB4eJZ8tYEuMA3",
  "deletedAt": null,
  "description": null,
  "isActive": true,
  "isGroup": false,
  "isInventory": null,
  "level": 3,
  "name": "البنوك",
  "parentCode": "1100",
  "parentId": "j4FHgRyxMKdYMgyPGKhC",
  "parentName": "الأصول المتداولة",
  "updatedAt": {
    "$timestamp": "2026-09-21T09:44:27.311Z"
  }
}
```

### `defaultInventoryAccountId` → `nBMrm9Uxq9dBgIghg6uq`

- Document path: `projects/elhamd-erp-b755a/databases/(default)/documents/accounts/nBMrm9Uxq9dBgIghg6uq`
- Code / name: `1141` المواد الخام
- Type / category: asset / current_asset
- Parent: المخزون (`5YQ9SC1lw2X36TS3yh2o`, code 1140), level 4
- Source: backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json -> collections.accounts[_path ends "nBMrm9Uxq9dBgIghg6uq"]
- Payload SHA-256: `9e1dccc8d0dc020f1aaf61dd0064404f1832ba3d0a05de02798584ea6a543777` (18 fields)
- **Proves exact original Firestore id:** true
  - The Firestore dump records the document resource name "projects/elhamd-erp-b755a/databases/(default)/documents/accounts/nBMrm9Uxq9dBgIghg6uq", whose final path segment is the original Firestore document id. The id is therefore proven, not inferred.

Full payload:

```json
{
  "accountType": "asset",
  "allowPosting": true,
  "cashFlowCategory": null,
  "category": "current_asset",
  "code": "1141",
  "createdAt": {
    "$timestamp": "2026-09-21T09:44:40.928Z"
  },
  "createdBy": "5QpUZn3OL2UrnKYB4eJZ8tYEuMA3",
  "deletedAt": null,
  "description": "المخزون من المواد الخام المستخدمة في الإنتاج",
  "isActive": true,
  "isGroup": false,
  "isInventory": true,
  "level": 4,
  "name": "المواد الخام",
  "parentCode": "1140",
  "parentId": "5YQ9SC1lw2X36TS3yh2o",
  "parentName": "المخزون",
  "updatedAt": {
    "$timestamp": "2026-09-21T09:44:40.928Z"
  }
}
```

### `defaultRetainedEarningsAccountId` → `hesd3YwJ2wtBmpo4d1ej`

- Document path: `projects/elhamd-erp-b755a/databases/(default)/documents/accounts/hesd3YwJ2wtBmpo4d1ej`
- Code / name: `3200` الأرباح المحتجزة
- Type / category: equity / equity
- Parent: حقوق الملكية (`JCb2AxJvB5UKi6gjLWF1`, code 3000), level 2
- Source: backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json -> collections.accounts[_path ends "hesd3YwJ2wtBmpo4d1ej"]
- Payload SHA-256: `1c8538e5ab92864a61e9fe26008cc0f6441e6c3fcb3cc89db42bc60f7ff81cff` (18 fields)
- **Proves exact original Firestore id:** true
  - The Firestore dump records the document resource name "projects/elhamd-erp-b755a/databases/(default)/documents/accounts/hesd3YwJ2wtBmpo4d1ej", whose final path segment is the original Firestore document id. The id is therefore proven, not inferred.

Full payload:

```json
{
  "accountType": "equity",
  "allowPosting": true,
  "cashFlowCategory": null,
  "category": "equity",
  "code": "3200",
  "createdAt": {
    "$timestamp": "2026-09-21T09:44:16.468Z"
  },
  "createdBy": "5QpUZn3OL2UrnKYB4eJZ8tYEuMA3",
  "deletedAt": null,
  "description": null,
  "isActive": true,
  "isGroup": false,
  "isInventory": null,
  "level": 2,
  "name": "الأرباح المحتجزة",
  "parentCode": "3000",
  "parentId": "JCb2AxJvB5UKi6gjLWF1",
  "parentName": "حقوق الملكية",
  "updatedAt": {
    "$timestamp": "2026-09-21T09:44:16.468Z"
  }
}
```

### `defaultRevenueAccountId` → `ktKAnOYOuoEzxIkVXRZP`

- Document path: `projects/elhamd-erp-b755a/databases/(default)/documents/accounts/ktKAnOYOuoEzxIkVXRZP`
- Code / name: `4100` إيرادات المبيعات
- Type / category: revenue / revenue
- Parent: الإيرادات (`BQyHJ9khRlCtMepJSOm3`, code 4000), level 2
- Source: backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json -> collections.accounts[_path ends "ktKAnOYOuoEzxIkVXRZP"]
- Payload SHA-256: `5e61fcba3196bcc1fe0e3c5314b31dbd3042d3ebf3e04685015d74e2e617148b` (18 fields)
- **Proves exact original Firestore id:** true
  - The Firestore dump records the document resource name "projects/elhamd-erp-b755a/databases/(default)/documents/accounts/ktKAnOYOuoEzxIkVXRZP", whose final path segment is the original Firestore document id. The id is therefore proven, not inferred.

Full payload:

```json
{
  "accountType": "revenue",
  "allowPosting": true,
  "cashFlowCategory": "operating",
  "category": "revenue",
  "code": "4100",
  "createdAt": {
    "$timestamp": "2026-09-21T09:44:17.392Z"
  },
  "createdBy": "5QpUZn3OL2UrnKYB4eJZ8tYEuMA3",
  "deletedAt": null,
  "description": null,
  "isActive": true,
  "isGroup": false,
  "isInventory": null,
  "level": 2,
  "name": "إيرادات المبيعات",
  "parentCode": "4000",
  "parentId": "BQyHJ9khRlCtMepJSOm3",
  "parentName": "الإيرادات",
  "updatedAt": {
    "$timestamp": "2026-09-21T09:44:17.392Z"
  }
}
```

### `defaultCostOfGoodsSoldAccountId` → `bseoSi9aAwSX1rCcnuf1`

- Document path: `projects/elhamd-erp-b755a/databases/(default)/documents/accounts/bseoSi9aAwSX1rCcnuf1`
- Code / name: `5100` تكلفة البضاعة المباعة
- Type / category: expense / cogs
- Parent: المصروفات (`5Le42VrEiHoEKAfX0oPd`, code 5000), level 2
- Source: backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json -> collections.accounts[_path ends "bseoSi9aAwSX1rCcnuf1"]
- Payload SHA-256: `c872c8789d9ba8e1168cb636f295cb7d76c02e094c8fd1856f0e76f85fb52fa3` (18 fields)
- **Proves exact original Firestore id:** true
  - The Firestore dump records the document resource name "projects/elhamd-erp-b755a/databases/(default)/documents/accounts/bseoSi9aAwSX1rCcnuf1", whose final path segment is the original Firestore document id. The id is therefore proven, not inferred.

Full payload:

```json
{
  "accountType": "expense",
  "allowPosting": true,
  "cashFlowCategory": "operating",
  "category": "cogs",
  "code": "5100",
  "createdAt": {
    "$timestamp": "2026-09-21T09:44:18.285Z"
  },
  "createdBy": "5QpUZn3OL2UrnKYB4eJZ8tYEuMA3",
  "deletedAt": null,
  "description": null,
  "isActive": true,
  "isGroup": false,
  "isInventory": null,
  "level": 2,
  "name": "تكلفة البضاعة المباعة",
  "parentCode": "5000",
  "parentId": "5Le42VrEiHoEKAfX0oPd",
  "parentName": "المصروفات",
  "updatedAt": {
    "$timestamp": "2026-09-21T09:44:18.285Z"
  }
}
```

### `defaultFinishedGoodsAccountId` → `aVQjFgk5DdgVFid0n331`

- Document path: `projects/elhamd-erp-b755a/databases/(default)/documents/accounts/aVQjFgk5DdgVFid0n331`
- Code / name: `1150` البضائع التامة الصنع
- Type / category: asset / current_asset
- Parent: المخزون (`5YQ9SC1lw2X36TS3yh2o`, code 1140), level 4
- Source: backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json -> collections.accounts[_path ends "aVQjFgk5DdgVFid0n331"]
- Payload SHA-256: `63759fb6c93e1bcac978cf08a72620a55e78833a31df4e5e2b071f78cb0c56f3` (18 fields)
- **Proves exact original Firestore id:** true
  - The Firestore dump records the document resource name "projects/elhamd-erp-b755a/databases/(default)/documents/accounts/aVQjFgk5DdgVFid0n331", whose final path segment is the original Firestore document id. The id is therefore proven, not inferred.

Full payload:

```json
{
  "accountType": "asset",
  "allowPosting": true,
  "cashFlowCategory": null,
  "category": "current_asset",
  "code": "1150",
  "createdAt": {
    "$timestamp": "2026-09-21T09:44:42.665Z"
  },
  "createdBy": "5QpUZn3OL2UrnKYB4eJZ8tYEuMA3",
  "deletedAt": null,
  "description": "تكلفة المنتجات المكتملة الإنتاج",
  "isActive": true,
  "isGroup": false,
  "isInventory": null,
  "level": 4,
  "name": "البضائع التامة الصنع",
  "parentCode": "1140",
  "parentId": "5YQ9SC1lw2X36TS3yh2o",
  "parentName": "المخزون",
  "updatedAt": {
    "$timestamp": "2026-09-21T09:44:42.665Z"
  }
}
```

### `defaultLaborClearingAccountId` → `YUOvA3l80OYR1ArEGStH`

- Document path: `projects/elhamd-erp-b755a/databases/(default)/documents/accounts/YUOvA3l80OYR1ArEGStH`
- Code / name: `1110` النقدية
- Type / category: asset / current_asset
- Parent: الأصول المتداولة (`j4FHgRyxMKdYMgyPGKhC`, code 1100), level 3
- Source: backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json -> collections.accounts[_path ends "YUOvA3l80OYR1ArEGStH"]
- Payload SHA-256: `5396d56893e857a224a41fcbc870bd17f87deaeb33884277d8bde4469bc6a72f` (18 fields)
- **Proves exact original Firestore id:** true
  - The Firestore dump records the document resource name "projects/elhamd-erp-b755a/databases/(default)/documents/accounts/YUOvA3l80OYR1ArEGStH", whose final path segment is the original Firestore document id. The id is therefore proven, not inferred.

Full payload:

```json
{
  "accountType": "asset",
  "allowPosting": true,
  "cashFlowCategory": null,
  "category": "current_asset",
  "code": "1110",
  "createdAt": {
    "$timestamp": "2026-09-21T09:44:26.425Z"
  },
  "createdBy": "5QpUZn3OL2UrnKYB4eJZ8tYEuMA3",
  "deletedAt": null,
  "description": null,
  "isActive": true,
  "isGroup": false,
  "isInventory": null,
  "level": 3,
  "name": "النقدية",
  "parentCode": "1100",
  "parentId": "j4FHgRyxMKdYMgyPGKhC",
  "parentName": "الأصول المتداولة",
  "updatedAt": {
    "$timestamp": "2026-09-21T09:44:26.425Z"
  }
}
```

### `defaultVatPayableAccountId` → `wABKimc8m5M2RMO9XWua`

- Document path: `projects/elhamd-erp-b755a/databases/(default)/documents/accounts/wABKimc8m5M2RMO9XWua`
- Code / name: `2130` ضريبة القيمة المضافة الدائنة
- Type / category: liability / current_liability
- Parent: الخصوم المتداولة (`1wZ3qeitaTKvEuOsp9ND`, code 2100), level 3
- Source: backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json -> collections.accounts[_path ends "wABKimc8m5M2RMO9XWua"]
- Payload SHA-256: `8ee4bc9db26ff59349fb5dcdba9a10deb6033f142b8836619f1e02fa2dc52381` (18 fields)
- **Proves exact original Firestore id:** true
  - The Firestore dump records the document resource name "projects/elhamd-erp-b755a/databases/(default)/documents/accounts/wABKimc8m5M2RMO9XWua", whose final path segment is the original Firestore document id. The id is therefore proven, not inferred.

Full payload:

```json
{
  "accountType": "liability",
  "allowPosting": true,
  "cashFlowCategory": null,
  "category": "current_liability",
  "code": "2130",
  "createdAt": {
    "$timestamp": "2026-09-21T09:44:39.107Z"
  },
  "createdBy": "5QpUZn3OL2UrnKYB4eJZ8tYEuMA3",
  "deletedAt": null,
  "description": "ضريبة المخرجات المستحقة على المبيعات",
  "isActive": true,
  "isGroup": false,
  "isInventory": null,
  "level": 3,
  "name": "ضريبة القيمة المضافة الدائنة",
  "parentCode": "2100",
  "parentId": "1wZ3qeitaTKvEuOsp9ND",
  "parentName": "الخصوم المتداولة",
  "updatedAt": {
    "$timestamp": "2026-09-21T09:44:39.107Z"
  }
}
```


## STEP 3 — SECONDARY EVIDENCE FOR MISSING IDS

### `defaultCashAccountId` → `YUOvA3l80OYR1ArEGStH`

- Classification: **EXACT_ID_AND_PAYLOAD_RECOVERABLE**
- Proven code: `1110` 
- Collision vs live: **NO_CODE_COLLISION**

| Source | Locator | Code | Name | Detail |
|---|---|---|---|---|
| audit artifact | `audit\production-pre-fiscal-reconstruct-20260928T102826Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-full-restore-20260928T094323Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-restore-backup-20260928T082419Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |

### `defaultBankAccountId` → `rqpvvWgJ1Yomx9FefAMq`

- Classification: **EXACT_ID_AND_PAYLOAD_RECOVERABLE**
- Proven code: `1120` 
- Collision vs live: **NO_CODE_COLLISION**

| Source | Locator | Code | Name | Detail |
|---|---|---|---|---|
| audit artifact | `audit\production-pre-fiscal-reconstruct-20260928T102826Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-full-restore-20260928T094323Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-restore-backup-20260928T082419Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |

### `defaultInventoryAccountId` → `nBMrm9Uxq9dBgIghg6uq`

- Classification: **EXACT_ID_AND_PAYLOAD_RECOVERABLE**
- Proven code: `1141` 
- Collision vs live: **NO_CODE_COLLISION**

| Source | Locator | Code | Name | Detail |
|---|---|---|---|---|
| 09-26 snapshot account_balances | `projects/elhamd-erp-b755a/databases/(default)/documents/account_balances/nBMrm9Uxq9dBgIghg6uq_JLztfzHulPylaI6dCgX9` | `1141` | المواد الخام | balance record carries accountId + accountCode (balance-only, not the account document) |
| 09-26 snapshot journal_entries.lines | `projects/elhamd-erp-b755a/databases/(default)/documents/journal_entries/925QR84Yw63vmdLvcy9I :: lines` | `1141` | المواد الخام | posted line carries accountId + accountCode |
| 09-26 snapshot journal_entries.lines | `projects/elhamd-erp-b755a/databases/(default)/documents/journal_entries/ACsFjOQajDuD0oWJ2Oyx :: lines` | `1141` | المواد الخام | posted line carries accountId + accountCode |
| 09-26 snapshot journal_entries.lines | `projects/elhamd-erp-b755a/databases/(default)/documents/journal_entries/cT0JWu6knWHAfktJNgrX :: lines` | `1141` | المواد الخام | posted line carries accountId + accountCode |
| 09-26 snapshot journal_entries.lines | `projects/elhamd-erp-b755a/databases/(default)/documents/journal_entries/cgKZsHJWexGFLlcYZw6r :: lines` | `1141` | المواد الخام | posted line carries accountId + accountCode |
| audit artifact | `audit\production-pre-fiscal-reconstruct-20260928T102826Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-full-restore-20260928T094323Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-restore-backup-20260928T082419Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |

### `defaultRetainedEarningsAccountId` → `hesd3YwJ2wtBmpo4d1ej`

- Classification: **EXACT_ID_AND_PAYLOAD_RECOVERABLE**
- Proven code: `3200` 
- Collision vs live: **NO_CODE_COLLISION**

| Source | Locator | Code | Name | Detail |
|---|---|---|---|---|
| audit artifact | `audit\production-pre-fiscal-reconstruct-20260928T102826Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-full-restore-20260928T094323Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-restore-backup-20260928T082419Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |

### `defaultRevenueAccountId` → `ktKAnOYOuoEzxIkVXRZP`

- Classification: **EXACT_ID_AND_PAYLOAD_RECOVERABLE**
- Proven code: `4100` 
- Collision vs live: **NO_CODE_COLLISION**

| Source | Locator | Code | Name | Detail |
|---|---|---|---|---|
| audit artifact | `audit\production-pre-fiscal-reconstruct-20260928T102826Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-full-restore-20260928T094323Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-restore-backup-20260928T082419Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |

### `defaultCostOfGoodsSoldAccountId` → `bseoSi9aAwSX1rCcnuf1`

- Classification: **EXACT_ID_AND_PAYLOAD_RECOVERABLE**
- Proven code: `5100` 
- Collision vs live: **NO_CODE_COLLISION**

| Source | Locator | Code | Name | Detail |
|---|---|---|---|---|
| audit artifact | `audit\production-pre-fiscal-reconstruct-20260928T102826Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-full-restore-20260928T094323Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-restore-backup-20260928T082419Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |

### `defaultFinishedGoodsAccountId` → `aVQjFgk5DdgVFid0n331`

- Classification: **EXACT_ID_AND_PAYLOAD_RECOVERABLE**
- Proven code: `1150` 
- Collision vs live: **NO_CODE_COLLISION**

| Source | Locator | Code | Name | Detail |
|---|---|---|---|---|
| audit artifact | `audit\production-pre-fiscal-reconstruct-20260928T102826Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-full-restore-20260928T094323Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-restore-backup-20260928T082419Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |

### `defaultLaborClearingAccountId` → `YUOvA3l80OYR1ArEGStH`

- Classification: **EXACT_ID_AND_PAYLOAD_RECOVERABLE**
- Proven code: `1110` 
- Collision vs live: **NO_CODE_COLLISION**

| Source | Locator | Code | Name | Detail |
|---|---|---|---|---|
| audit artifact | `audit\production-pre-fiscal-reconstruct-20260928T102826Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-full-restore-20260928T094323Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-restore-backup-20260928T082419Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |

### `defaultVatPayableAccountId` → `wABKimc8m5M2RMO9XWua`

- Classification: **EXACT_ID_AND_PAYLOAD_RECOVERABLE**
- Proven code: `2130` 
- Collision vs live: **NO_CODE_COLLISION**

| Source | Locator | Code | Name | Detail |
|---|---|---|---|---|
| audit artifact | `audit\production-pre-fiscal-reconstruct-20260928T102826Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-full-restore-20260928T094323Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |
| audit artifact | `audit\production-pre-restore-backup-20260928T082419Z.json` | — | — | this id appears somewhere in the artifact (may be a reference, not a definition) |

## STEP 4 — SNAPSHOT ACCOUNTS ABSENT FROM LIVE (recovery candidates)

The 09-26 snapshot holds **62** accounts while live holds **30**. 32 accounts exist in the snapshot with an exact id and full payload but no longer exist live.

| Snapshot document ID | Code | Name | Type | Live collision | Payload SHA-256 |
|---|---|---|---|---|---|
| `4cdlmL0ROCARyXmM4uf9` | `901` | FP01 حساب | asset | **NO_CODE_COLLISION** | `dc9ec57d4043b933…` |
| `Q4cJANrinLfeSgKXBKs0` | `1290` | إهلاك الأصول الثابتة | asset | **NO_CODE_COLLISION** | `4cfbf8be411dc85f…` |
| `Rq0Js5Ze7jYgRQqCVTeN` | `5300` | الرواتب والأجور | expense | **NO_CODE_COLLISION** | `4bfbf4ab3d203a70…` |
| `RzLoBsRAXPoMpgFtrR8j` | `53004` | أجور العماله غير المباشرة | expense | **NO_CODE_COLLISION** | `b5dbfefe54042ebf…` |
| `TPS6LWdHpfsbILf62uTQ` | `3100` | رأس المال | equity | **NO_CODE_COLLISION** | `3c38b6ac1c3e2b4e…` |
| `UlKRTP657IPkCC4FHP9c` | `1293` | إهلاك المركبات | asset | **NO_CODE_COLLISION** | `3979e6239069d5ce…` |
| `VzS4uh650l2q62vmjHRj` | `903` | FP03 حساب | asset | **NO_CODE_COLLISION** | `6fbc84d322126f0c…` |
| `Y34nkfoypHUlr365quH9` | `1210` | المباني | asset | **NO_CODE_COLLISION** | `be703533afe01fa9…` |
| `YUOvA3l80OYR1ArEGStH` | `1110` | النقدية | asset | **NO_CODE_COLLISION** | `5396d56893e857a2…` |
| `YeIKdfs3WwGYY62vh7rT` | `55005` | مستلزمات وأدوات الإنتاج | expense | **NO_CODE_COLLISION** | `0b1a1de48dd73e72…` |
| `aVQjFgk5DdgVFid0n331` | `1150` | البضائع التامة الصنع | asset | **NO_CODE_COLLISION** | `63759fb6c93e1bca…` |
| `aaLYoiL8OorTjHLXq03B` | `53005` | إضافي وحوافز ومكافئات | expense | **NO_CODE_COLLISION** | `e88c489a6c1062b0…` |
| `bDRnxUzpiTs4GEJmjyok` | `53006` | تأمينات اجتماعية | expense | **NO_CODE_COLLISION** | `1a52779c36978947…` |
| `bseoSi9aAwSX1rCcnuf1` | `5100` | تكلفة البضاعة المباعة | expense | **NO_CODE_COLLISION** | `c872c8789d9ba8e1…` |
| `cobJEhshVEB4NDG2bFot` | `2000` | الخصوم | liability | **NO_CODE_COLLISION** | `c82db31be2d8b5bd…` |
| `hesd3YwJ2wtBmpo4d1ej` | `3200` | الأرباح المحتجزة | equity | **NO_CODE_COLLISION** | `1c8538e5ab92864a…` |
| `ikjFCnKT6cYBV9tejNc6` | `54003` | غاز | expense | **NO_CODE_COLLISION** | `da5e9de339f09bba…` |
| `j4FHgRyxMKdYMgyPGKhC` | `1100` | الأصول المتداولة | asset | **NO_CODE_COLLISION** | `079897ba5dad2b65…` |
| `jVjOAyybskmwG1T3Ssmn` | `1200` | الأصول غير المتداولة | asset | **NO_CODE_COLLISION** | `f80a38b80789cf67…` |
| `kiRqcLHJBbdb2y1Y61Rm` | `1000` | الأصول | asset | **NO_CODE_COLLISION** | `d702944062361131…` |
| `ktKAnOYOuoEzxIkVXRZP` | `4100` | إيرادات المبيعات | revenue | **NO_CODE_COLLISION** | `5e61fcba3196bcc1…` |
| `nBMrm9Uxq9dBgIghg6uq` | `1141` | المواد الخام | asset | **NO_CODE_COLLISION** | `9e1dccc8d0dc020f…` |
| `nRm7mitvDd7Yl2DxxNm3` | `21101` | الموردون | liability | **NO_CODE_COLLISION** | `6ea335e00d09d96a…` |
| `nhNzR78xy23cFJxeKF5a` | `1230` | المركبات | asset | **NO_CODE_COLLISION** | `2b8dd67a3b7c212a…` |
| `pOLHOcPs0RxCnXdbkqVD` | `55001` | مواد غير مباشرة | expense | **NO_CODE_COLLISION** | `382809b5d137c9ae…` |
| `rqpvvWgJ1Yomx9FefAMq` | `1120` | البنوك | asset | **NO_CODE_COLLISION** | `b8e40d00ddeb11a0…` |
| `uhOAPEjoa99qNvpNuc2L` | `53001` | أجور العمال المباشرة | expense | **NO_CODE_COLLISION** | `7ed4e1ee680f7207…` |
| `vK6KoXAlvTgeCpEVdldO` | `1291` | إهلاك المباني | asset | **NO_CODE_COLLISION** | `79ff233af90b5a4f…` |
| `wABKimc8m5M2RMO9XWua` | `2130` | ضريبة القيمة المضافة الدائنة | liability | **NO_CODE_COLLISION** | `8ee4bc9db26ff593…` |
| `xWWQ8Ql0Uex0ZPs87VSg` | `902` | FP02 حساب | asset | **NO_CODE_COLLISION** | `4ccf6f6aa8c2d8a2…` |
| `xue4zwWX6d1BiTkHlyos` | `53002` | رواتب موظفين الإدارة | expense | **NO_CODE_COLLISION** | `15c2645b5894807b…` |
| `yuaLYCQPSKLoiVnpwgoQ` | `5200` | مصروفات التشغيل | expense | **NO_CODE_COLLISION** | `b1092c63c26946e1…` |

> These are exact-id + exact-payload recoverable. They are **not** the ids the settings reference, and no automatic remap is proposed.

## STEP 5 — REPAIR PATH PER FIELD

| Field | Referenced ID | Path | Next action |
|---|---|---|---|
| `defaultCashAccountId` | `YUOvA3l80OYR1ArEGStH` | **A_EXACT_ID_IN_SNAPSHOT** | Exact original document (id + full payload + SHA-256) is proven in the 09-26 snapshot. Restoring that exact id would make this reference valid again. Requires explicit authorization. |
| `defaultBankAccountId` | `rqpvvWgJ1Yomx9FefAMq` | **A_EXACT_ID_IN_SNAPSHOT** | Exact original document (id + full payload + SHA-256) is proven in the 09-26 snapshot. Restoring that exact id would make this reference valid again. Requires explicit authorization. |
| `defaultReceivablesAccountId` | `Ep35bqfpWT1Fo0sVvLBa` | **NOT_APPLICABLE_ALREADY_VALID** | No action. Reference resolves to a live account. |
| `defaultPayablesAccountId` | `1sRd7VT9cxyXaJWAHeg6` | **NOT_APPLICABLE_ALREADY_VALID** | No action. Reference resolves to a live account. |
| `defaultInventoryAccountId` | `nBMrm9Uxq9dBgIghg6uq` | **A_EXACT_ID_IN_SNAPSHOT** | Exact original document (id + full payload + SHA-256) is proven in the 09-26 snapshot. Restoring that exact id would make this reference valid again. Requires explicit authorization. |
| `defaultRetainedEarningsAccountId` | `hesd3YwJ2wtBmpo4d1ej` | **A_EXACT_ID_IN_SNAPSHOT** | Exact original document (id + full payload + SHA-256) is proven in the 09-26 snapshot. Restoring that exact id would make this reference valid again. Requires explicit authorization. |
| `defaultRevenueAccountId` | `ktKAnOYOuoEzxIkVXRZP` | **A_EXACT_ID_IN_SNAPSHOT** | Exact original document (id + full payload + SHA-256) is proven in the 09-26 snapshot. Restoring that exact id would make this reference valid again. Requires explicit authorization. |
| `defaultCostOfGoodsSoldAccountId` | `bseoSi9aAwSX1rCcnuf1` | **A_EXACT_ID_IN_SNAPSHOT** | Exact original document (id + full payload + SHA-256) is proven in the 09-26 snapshot. Restoring that exact id would make this reference valid again. Requires explicit authorization. |
| `defaultWorkInProgressAccountId` | `D310EUwrROcD7A0pvaG8` | **NOT_APPLICABLE_ALREADY_VALID** | No action. Reference resolves to a live account. |
| `defaultFinishedGoodsAccountId` | `aVQjFgk5DdgVFid0n331` | **A_EXACT_ID_IN_SNAPSHOT** | Exact original document (id + full payload + SHA-256) is proven in the 09-26 snapshot. Restoring that exact id would make this reference valid again. Requires explicit authorization. |
| `defaultManufacturingOverheadAccountId` | `Hj1VzSZOHpKplhIot3sz` | **NOT_APPLICABLE_ALREADY_VALID** | No action. Reference resolves to a live account. |
| `defaultLaborClearingAccountId` | `YUOvA3l80OYR1ArEGStH` | **A_EXACT_ID_IN_SNAPSHOT** | Exact original document (id + full payload + SHA-256) is proven in the 09-26 snapshot. Restoring that exact id would make this reference valid again. Requires explicit authorization. |
| `defaultScrapAccountId` | `3xBGmVSx0DJ5b4Gzvoq8` | **NOT_APPLICABLE_ALREADY_VALID** | No action. Reference resolves to a live account. |
| `defaultProductionVarianceAccountId` | `AvIhBSINRPYQPRJjHd8F` | **NOT_APPLICABLE_ALREADY_VALID** | No action. Reference resolves to a live account. |
| `defaultAccumulatedDepreciationAccountId` | _(unset)_ | **NOT_CONFIGURED** | Field is unset. Decide whether the business needs it; if so choose an account explicitly. |
| `defaultDepreciationExpenseAccountId` | `0XRyzV5JvwlyjKTimKor` | **NOT_APPLICABLE_ALREADY_VALID** | No action. Reference resolves to a live account. |
| `defaultDisposalGainLossAccountId` | `4XIwyTeSElOqSnYTwCiF` | **NOT_APPLICABLE_ALREADY_VALID** | No action. Reference resolves to a live account. |
| `defaultVatReceivableAccountId` | `3DC66E0rj5BIVYBaLSYR` | **NOT_APPLICABLE_ALREADY_VALID** | No action. Reference resolves to a live account. |
| `defaultVatPayableAccountId` | `wABKimc8m5M2RMO9XWua` | **A_EXACT_ID_IN_SNAPSHOT** | Exact original document (id + full payload + SHA-256) is proven in the 09-26 snapshot. Restoring that exact id would make this reference valid again. Requires explicit authorization. |
| `defaultExchangeGainLossAccountId` | _(unset)_ | **NOT_CONFIGURED** | Field is unset. Decide whether the business needs it; if so choose an account explicitly. |

## STEP 6 — CRITICAL SAFETY CHECK

- `accounts/*` unchanged: **true** (30 → 30 docs)
  - before `4d28bf4ac5283837a3663143431dd56f4f8c043561b3045697963528c91c356b`
  - after  `4d28bf4ac5283837a3663143431dd56f4f8c043561b3045697963528c91c356b`
- `accounting_settings/default` unchanged: **true**
  - before `0a3ec82faf1d3b141eb082137208f7c7bd34068d8ac80b4fc420ad56f758b86c`
  - after  `0a3ec82faf1d3b141eb082137208f7c7bd34068d8ac80b4fc420ad56f758b86c`
- Verdict: **UNCHANGED_BY_THIS_RUN**

## OPERATION COUNTERS

| Operation | Count |
|---|---|
| Firestore reads | 5 |
| Local evidence file reads | 38 |
| **Production writes** | **0** |
| **Production updates** | **0** |
| **Production deletes** | **0** |
| Local report files written | 2 |

## METHOD — WHAT WAS DELIBERATELY NOT USED

No account was inferred from name similarity, document ordering, `DEFAULT_CHART` ordering, parent hierarchy, field-name semantics, or numeric proximity. Only a document id match or an explicit `accountId` + `accountCode` pair in surviving evidence was accepted.

