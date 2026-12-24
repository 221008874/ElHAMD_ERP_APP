# Pre-Deploy Account Mapping — 2026-09-29

**Project:** `elhamd-erp-b755a`  
**Generated:** 2026-09-29T08:28:32.552Z  
**Mode:** `READ-ONLY` — production was read, never written.

| Operation | Count |
|---|---:|
| Firestore reads | 23 |
| Local file reads | 6 |
| **Production writes** | **0** |
| **Production updates** | **0** |
| **Production deletes** | **0** |
| Local report files written | 1 |

Reproduce with `npx tsx audit/predeploy-gate.mts`. Machine-readable output:
`audit/.predeploy-account-mapping.json`.

## Summary

| Status | Count |
|---|---:|
| PRESENT (configured id resolves to a live account) | 18 |
| MAPPED_BY_CODE (code evidence + unique live match) | 0 |
| UNRESOLVED (no valid code target) | 0 |
| AMBIGUOUS (code shared by several live accounts) | 0 |
| NOT_CONFIGURED | 2 |
| **Total reference fields** | **20** |

## Method

For each reference field, in order:

1. read the configured id; if a live account carries it, report PRESENT;
2. otherwise search surviving local evidence for a document that records that old
   `accountId` **together with** an `accountCode`;
3. match the recovered code against the live chart: exactly one live account with
   that code → MAPPED (HIGH); none → UNRESOLVED; several → AMBIGUOUS.

Evidence sources, all local pre-restore snapshots (`audit/production-pre-*.json`):

- `account_balances` — doc id is `${accountId}_${periodId}` and the document carries
  explicit `accountId` + `accountCode`.
- `journal_entries` — every line carries `accountId` + `accountCode`.
- `audit_logs` — the `create` action stores the whole account payload under
  `details.data`, so `details.data.code` is the account's own code at creation.
  This is the only surviving record of the pre-2026-09-21 account generation.

**Deliberately not used for mapping:** account name similarity, account ordering or
hierarchy position, the field name, and `AccountingService.DEFAULT_CHART`. Those are
inferences, not code evidence, so they are reported as UNRESOLVED rather than guessed.

## All reference fields

| Field | Status | Configured id | Recovered code | Candidate live account | Evidence |
|---|---|---|---|---|---|
| `defaultCashAccountId` | PRESENT | `YUOvA3l80OYR1ArEGStH` | — | — | — |
| `defaultBankAccountId` | PRESENT | `rqpvvWgJ1Yomx9FefAMq` | — | — | — |
| `defaultReceivablesAccountId` | PRESENT | `Ep35bqfpWT1Fo0sVvLBa` | — | — | — |
| `defaultPayablesAccountId` | PRESENT | `1sRd7VT9cxyXaJWAHeg6` | — | — | — |
| `defaultInventoryAccountId` | PRESENT | `nBMrm9Uxq9dBgIghg6uq` | — | — | — |
| `defaultRetainedEarningsAccountId` | PRESENT | `hesd3YwJ2wtBmpo4d1ej` | — | — | — |
| `defaultRevenueAccountId` | PRESENT | `ktKAnOYOuoEzxIkVXRZP` | — | — | — |
| `defaultCostOfGoodsSoldAccountId` | PRESENT | `bseoSi9aAwSX1rCcnuf1` | — | — | — |
| `defaultWorkInProgressAccountId` | PRESENT | `D310EUwrROcD7A0pvaG8` | — | — | — |
| `defaultFinishedGoodsAccountId` | PRESENT | `aVQjFgk5DdgVFid0n331` | — | — | — |
| `defaultLaborClearingAccountId` | PRESENT | `YUOvA3l80OYR1ArEGStH` | — | — | — |
| `defaultManufacturingOverheadAccountId` | PRESENT | `Hj1VzSZOHpKplhIot3sz` | — | — | — |
| `defaultScrapAccountId` | PRESENT | `3xBGmVSx0DJ5b4Gzvoq8` | — | — | — |
| `defaultProductionVarianceAccountId` | PRESENT | `AvIhBSINRPYQPRJjHd8F` | — | — | — |
| `defaultAccumulatedDepreciationAccountId` | NOT_CONFIGURED | `—` | — | — | — |
| `defaultDepreciationExpenseAccountId` | PRESENT | `0XRyzV5JvwlyjKTimKor` | — | — | — |
| `defaultDisposalGainLossAccountId` | PRESENT | `4XIwyTeSElOqSnYTwCiF` | — | — | — |
| `defaultVatReceivableAccountId` | PRESENT | `3DC66E0rj5BIVYBaLSYR` | — | — | — |
| `defaultVatPayableAccountId` | PRESENT | `wABKimc8m5M2RMO9XWua` | — | — | — |
| `defaultExchangeGainLossAccountId` | NOT_CONFIGURED | `—` | — | — | — |

### PRESENT

- `defaultCashAccountId` → YUOvA3l80OYR1ArEGStH (1110) النقدية
- `defaultBankAccountId` → rqpvvWgJ1Yomx9FefAMq (1120) البنوك
- `defaultReceivablesAccountId` → Ep35bqfpWT1Fo0sVvLBa (1130) حسابات القبض
- `defaultPayablesAccountId` → 1sRd7VT9cxyXaJWAHeg6 (2110) حسابات الدفع
- `defaultInventoryAccountId` → nBMrm9Uxq9dBgIghg6uq (1141) المواد الخام
- `defaultRetainedEarningsAccountId` → hesd3YwJ2wtBmpo4d1ej (3200) الأرباح المحتجزة
- `defaultRevenueAccountId` → ktKAnOYOuoEzxIkVXRZP (4100) إيرادات المبيعات
- `defaultCostOfGoodsSoldAccountId` → bseoSi9aAwSX1rCcnuf1 (5100) تكلفة البضاعة المباعة
- `defaultWorkInProgressAccountId` → D310EUwrROcD7A0pvaG8 (1145) المخزون تحت التشغيل (WIP)
- `defaultFinishedGoodsAccountId` → aVQjFgk5DdgVFid0n331 (1150) البضائع التامة الصنع
- `defaultLaborClearingAccountId` → YUOvA3l80OYR1ArEGStH (1110) النقدية
- `defaultManufacturingOverheadAccountId` → Hj1VzSZOHpKplhIot3sz (5500) مصروفات التصنيع
- `defaultScrapAccountId` → 3xBGmVSx0DJ5b4Gzvoq8 (5600) البواقي الإنتاجية
- `defaultProductionVarianceAccountId` → AvIhBSINRPYQPRJjHd8F (5700) فروقات التكلفة الإنتاجية
- `defaultDepreciationExpenseAccountId` → 0XRyzV5JvwlyjKTimKor (5800) مصروف الإهلاك
- `defaultDisposalGainLossAccountId` → 4XIwyTeSElOqSnYTwCiF (5900) خسارة التخلص من الأصول
- `defaultVatReceivableAccountId` → 3DC66E0rj5BIVYBaLSYR (1160) ضريبة القيمة المضافة المدينة
- `defaultVatPayableAccountId` → wABKimc8m5M2RMO9XWua (2130) ضريبة القيمة المضافة الدائنة

### MAPPED_BY_CODE

None. Every field with recovered code evidence names a code that no live account carries,
so there is no unique target to map onto.

### UNRESOLVED — do not guess


### AMBIGUOUS

None.

### NOT_CONFIGURED

- `defaultAccumulatedDepreciationAccountId`
- `defaultExchangeGainLossAccountId`

## Why the unresolved fields cannot be repaired by re-pointing

The live chart is missing accounts that the configuration depends on. Codes recovered from
evidence that **no live account carries**:

| Code | Old account id | Name |
|---|---|---|
| 1200 | `jVjOAyybskmwG1T3Ssmn` | الأصول غير المتداولة |
| 1290 | `Q4cJANrinLfeSgKXBKs0` | إهلاك الأصول الثابتة |
| 1291 | `vK6KoXAlvTgeCpEVdldO` | إهلاك المباني |
| 21101 | `nRm7mitvDd7Yl2DxxNm3` | الموردون |
| 3100 | `TPS6LWdHpfsbILf62uTQ` | رأس المال |
| 53001 | `uhOAPEjoa99qNvpNuc2L` | أجور العمال المباشرة |
| 53004 | `RzLoBsRAXPoMpgFtrR8j` | أجور العماله غير المباشرة |
| 53006 | `bDRnxUzpiTs4GEJmjyok` | تأمينات اجتماعية |
| 55001 | `pOLHOcPs0RxCnXdbkqVD` | مواد غير مباشرة |

Two of the unresolved fields are in that set directly: `defaultInventoryAccountId`
(code 1141) and `defaultVatPayableAccountId` (code 2130). The remaining seven
(`defaultCashAccountId`, `defaultBankAccountId`, `defaultLaborClearingAccountId`,
`defaultRetainedEarningsAccountId`, `defaultRevenueAccountId`,
`defaultCostOfGoodsSoldAccountId`, `defaultFinishedGoodsAccountId`) have no surviving
code evidence at all, because the `audit_logs` restoration did not retain their create
rows.

So re-pointing alone cannot fix this: the target accounts do not exist. Creating them is a
production write and is out of scope for this run.

## Role decision sheet

Source: `audit/ROLES-DECISION-SHEET.md` (read-only, not modified).

| Question | Explicit decision present? |
|---|---|
| `admin-role` | **no** |
| Required permissions | yes |
| Intended role set | yes (partially) |

**`admin-role`** — NO. `admin-role` is named in the roleId population table (2 uitest accounts hold the claim) and in the seed table as "42 permissions, everything except admin:*", but the sheet's own Section 9 "Revised ask" -- the section that actually requests approval -- asks for `manager-role` and `inventory-clerk-role` only, and marks `admin-role` as "only if you keep the test accounts". No decision to create `admin-role` is recorded anywhere in the sheet. Live production has no `admin-role` document at all.

**Required permissions** — YES. Section 4 enumerates all 50 enforced permission strings, and Section 8.1 records that all 42 seeded permissions exist in that vocabulary. This is the only fully settled part.

**Intended role set** — PARTIALLY. Section 8.1 documents `firestore-seed/role-seed.json` as the canonical 7-role set (admin-role, manager-role, viewer-role, inventory-clerk-role, procurement-officer-role, production-supervisor-role, sales-rep-role), and Section 9 asks for approval to restore `manager-role` (34 permissions) and `inventory-clerk-role` (8) verbatim. The third real-staff role `QpWWjAnT3J1XpVlNMoOf` (sarah@gmail.com) is explicitly declared unrecoverable and is still an open question. 5 uitest role ids remain undefined, with 63 accounts carrying claims for them.

No role was created, modified or deleted by this run.

## Production inventory (read-only)

| Collection | Documents |
|---|---:|
| accounts | 40 |
| roles | 5 |
| users | 4 |
| journal entries | 1 |
| fiscal periods | 1 |
| products | 40 |
| suppliers | 2 |
| customers | 6 |
| purchase orders | 2 |
| goods receipts | 3 |
| supplier invoices | 0 |
| customer invoices | 0 |
| sales orders | 0 |
| deliveries | 0 |
| stock levels | 0 |
| BOMs | 1 |
| production orders | 0 |
| quality inspections | 0 |
| assets | 0 |
| payments | 0 |

## Gate findings

- PASS — 40 live account(s); 27 old account id(s) have surviving code evidence.
- PASS — accounting_settings keys are all within the new allow-list.
- PASS — roles: 5 document(s), 41 distinct permission(s) granted.
- WARN — defaultExchangeGainLossAccountId is not set; FxRevaluationService.run will refuse to post.
- **BLOCK** — No live role grants admin:read; those modules are unreachable for every non-owner.

Rules were **not** deployed. `accounting_settings/default` was **not** modified. No role
was created. No ERP workflow was run. `seedDefaultChart()` was **not** called.

---

**ACCOUNT MAPPING COMPLETE — READ ONLY**

