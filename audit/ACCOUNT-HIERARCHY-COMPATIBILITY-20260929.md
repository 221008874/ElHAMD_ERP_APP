# ACCOUNT HIERARCHY COMPATIBILITY — 2026-09-29

**Project:** `elhamd-erp-b755a`  
**Mode:** READ_ONLY_INVESTIGATION  
**Generated:** 2026-09-29T03:20:12.371Z

> Read-only investigation. No code was changed, no account restored, no setting modified.

## VERDICT

The prefix rule is an **implementation assumption**, not a business invariant, and it is already violated by shipped data in three independent places:

1. **Live production chart:** 10 of 19 resolvable parent/child pairs violate it.
2. **The canonical seed chart** (`DEFAULT_CHART`) itself contains 35 pair(s) the validator would reject.
3. **Firestore rules do not enforce it at all** — `match /accounts/{accountId}` only checks permissions.

## STEP 1 — STATIC CODE TRACE

### Where the prefix constraint is enforced

| Method | Line | Source | Rejection message |
|---|---|---|---|
| `AccountingService.createAccount` | 153 | `if (!code.startsWith(parent.code)) {` | throw new Error( `رقم الحساب "${code}" يجب أن يبدأ بـ "${parent.code}" (رمز الحساب الأب)` ); } |
| `AccountingService.updateAccount` | 207 | `if (parent && !code.startsWith(parent.code)) {` | throw new Error( `رقم الحساب "${code}" يجب أن يبدأ بـ "${parent.code}" (رمز الحساب الأب)` ); } |

Enforcement sites: **2** — both in application code, both unreachable from a direct Firestore write.

### Related hierarchy validations in the same methods

| Rule | Message | Source line |
|---|---|---|
| Parent must exist | `الحساب الأب غير موجود` | AccountingService.ts:149 (create), :225 (update) |
| No self-parenting | `لا يمكن أن يكون الحساب أباً لنفسه` | AccountingService.ts:223 |
| No cycle | `لا يمكن نقل الحساب تحت أحد فروعه` | AccountingService.ts:232 |
| Child accountType must match parent | `نوع الحساب يجب أن يطابق نوع الحساب الأب` | AccountingService.ts:163, :240 |
| Groups cannot post | `لا يمكن ترحيل القيود على حساب مجموعة` | AccountingService.ts:166 |
| Top-level must be a group | `الحسابات الرئيسية (المستوى الأول) يجب أن تكون حسابات مجموعة` | AccountingService.ts:245 |
| **Child code prefixes parent code** | `رقم الحساب "X" يجب أن يبدأ بـ "Y"` | **AccountingService.ts:153 (create), :207 (update)** |

### Does `firestore.rules` enforce the hierarchy?

```
allow read: if hasPerm('accounting:read');
      allow create: if hasPerm('accounting:write');
      allow update: if hasPerm('accounting:write');
      // No hard delete. Posted journal entries reference account ids, and
      // AccountingReportService.getReportAccounts() synthesises a placeholder
      // with an empty accountType for any account id missing from the chart;
      // every report section filter requires a real accountType, so a deleted
      // account's balance silently vanishes from the balance sheet and income
      // statement while remaining in the trial balance. AccountingService only
      // ever soft-deletes, and it refuses first when the account has journal
      // references or a non-zero balance.
      allow delete: if false;
```

Rules constrain the accounts hierarchy: **false**. The only write gate is `hasPerm('accounting:write')`. A direct Firestore write can create any code/parent combination; the prefix rule exists only inside the service.

### Does the canonical seed chart satisfy its own rule?

DEFAULT_CHART itself contains 35 pair(s) the validator would reject

| Child | Parent | `startsWith` |
|---|---|---|
| `1100` | `1000` | **false** |
| `1110` | `1100` | **false** |
| `1120` | `1100` | **false** |
| `1130` | `1100` | **false** |
| `1140` | `1100` | **false** |
| `1160` | `1100` | **false** |
| `1141` | `1140` | **false** |
| `1145` | `1140` | **false** |
| `1150` | `1140` | **false** |
| `1200` | `1000` | **false** |
| `1210` | `1200` | **false** |
| `1220` | `1200` | **false** |
| `1230` | `1200` | **false** |
| `1290` | `1000` | **false** |
| `1291` | `1290` | **false** |
| `1292` | `1290` | **false** |
| `1293` | `1290` | **false** |
| `2100` | `2000` | **false** |
| `2110` | `2100` | **false** |
| `2120` | `2100` | **false** |
| `2130` | `2100` | **false** |
| `2200` | `2000` | **false** |
| `2210` | `2200` | **false** |
| `3100` | `3000` | **false** |
| `3200` | `3000` | **false** |
| `4100` | `4000` | **false** |
| `5100` | `5000` | **false** |
| `5200` | `5000` | **false** |
| `5300` | `5000` | **false** |
| `5400` | `5000` | **false** |
| `5500` | `5000` | **false** |
| `5600` | `5000` | **false** |
| `5700` | `5000` | **false** |
| `5800` | `5000` | **false** |
| `5900` | `5000` | **false** |

## STEP 2 — LIVE CHART ANALYSIS

Current production accounts: **30**

| Category | Count |
|---|---|
| Accounts with a `parentId` | 27 |
| Conforming (`child.startsWith(parent)`) | 9 |
| **Prefix violations (parent resolves, prefix fails)** | **10** |
| Dangling `parentId` (parent absent from production) | 8 |
| Accounts with no `parentId` (top level) | 3 |

### Live prefix violations

| Child | Name | Level | Parent | Parent name | `startsWith` |
|---|---|---|---|---|---|
| `5800` | مصروف الإهلاك | 2 | `5000` | المصروفات | **false** |
| `2110` | حسابات الدفع | 3 | `2100` | الخصوم المتداولة | **false** |
| `2120` | الاستحقاقات | 3 | `2100` | الخصوم المتداولة | **false** |
| `5600` | البواقي الإنتاجية | 2 | `5000` | المصروفات | **false** |
| `5900` | خسارة التخلص من الأصول | 2 | `5000` | المصروفات | **false** |
| `5700` | فروقات التكلفة الإنتاجية | 2 | `5000` | المصروفات | **false** |
| `5400` | الإيجار والمرافق | 2 | `5000` | المصروفات | **false** |
| `1145` | المخزون تحت التشغيل (WIP) | 4 | `1140` | المخزون | **false** |
| `2210` | القروض طويلة الأجل | 3 | `2200` | الخصوم غير المتداولة | **false** |
| `5500` | مصروفات التصنيع | 2 | `5000` | المصروفات | **false** |

### Live dangling parent references

| Child | Name | Missing parentId |
|---|---|---|
| `53003` | رواتب المشرفين | `Rq0Js5Ze7jYgRQqCVTeN` |
| `2200` | الخصوم غير المتداولة | `cobJEhshVEB4NDG2bFot` |
| `2100` | الخصوم المتداولة | `cobJEhshVEB4NDG2bFot` |
| `1160` | ضريبة القيمة المضافة المدينة | `j4FHgRyxMKdYMgyPGKhC` |
| `1140` | المخزون | `j4FHgRyxMKdYMgyPGKhC` |
| `1292` | إهلاك الآلات والمعدات | `Q4cJANrinLfeSgKXBKs0` |
| `1130` | حسابات القبض | `j4FHgRyxMKdYMgyPGKhC` |
| `1220` | الآلات والمعدات | `jVjOAyybskmwG1T3Ssmn` |

### Live conforming pairs (operator-created sub-accounts)

| Child | Parent |
|---|---|
| `55004` | `5500` |
| `54002` | `5400` |
| `55003` | `5500` |
| `11401` | `1140` |
| `55006` | `5500` |
| `54004` | `5400` |
| `54001` | `5400` |
| `55002` | `5500` |
| `54005` | `5400` |

## STEP 3 — RECOVERED CHART (2026-09-26 snapshot)

| Code | Name | Type | Level | Group | allowPosting | Active | Parent code | Parent resolves (live / snapshot) | type matches parent | `startsWith` |
|---|---|---|---|---|---|---|---|---|---|---|
| `1100` | الأصول المتداولة | asset | 2 | true | false | true | `1000` | false / true | true | **false** |
| `1110` | النقدية | asset | 3 | false | true | true | `1100` | false / true | true | **false** |
| `1120` | البنوك | asset | 3 | false | true | true | `1100` | false / true | true | **false** |
| `1141` | المواد الخام | asset | 4 | false | true | true | `1140` | true / true | true | **false** |
| `1150` | البضائع التامة الصنع | asset | 4 | false | true | true | `1140` | true / true | true | **false** |
| `3200` | الأرباح المحتجزة | equity | 2 | false | true | true | `3000` | true / true | true | **false** |
| `4100` | إيرادات المبيعات | revenue | 2 | false | true | true | `4000` | true / true | true | **false** |
| `5100` | تكلفة البضاعة المباعة | expense | 2 | false | true | true | `5000` | true / true | true | **false** |
| `2130` | ضريبة القيمة المضافة الدائنة | liability | 3 | false | true | true | `2100` | true / true | true | **false** |

## STEP 4 — RULE SEMANTICS

| Candidate meaning | Evidence | Classification |
|---|---|---|
| **A) code-prefix hierarchy** | Enforced at `AccountingService.ts:153` / `:207`; no test coverage; `DEFAULT_CHART` violates it; live chart violates it in 10 places; `scripts/restore-seed.cjs` and `seedDefaultChart` both bypass it; no UI derives child codes; the Zod form schema validates `code` as arbitrary non-empty text with no format rule. | **Implementation assumption** |
| **B) explicit `parentId` hierarchy** | `parentId` is the field every report and tree view joins on; it is populated on every parented account in production and in the snapshot; the Zod schema accepts an optional `parentId` with no code constraint. | **Observed production data / effectively the real model** |
| **C) both** | Would require the prefix rule, which the shipped data refutes. | **Refuted by data** |
| **D) a rule already in the schema** | The documented invariant that *is* enforced consistently is the **group/leaf + allowPosting** model (`accounts.ts:39-41`): groups may not post, leaves are the only accounts that may carry balances, and `firestore.rules` `isPostingAccountDoc` independently enforces `allowPosting == true && isGroup != true && isActive != false`. Hierarchy is expressed by `parentId` + `level`, not by code arithmetic. | **Documented invariant** |

**The intended hierarchy semantics is (B) + (D): an explicit `parentId` graph, with the group/leaf posting model as the real invariant. Account codes are labels, and the reporting layer was deliberately refactored to classify by metadata (`category`, `cashFlowCategory`, `isInventory`) precisely so it does not depend on code prefixes.**

### Semantics evidence, classified

| Statement | Where | Class |
|---|---|---|
| "The chart is a hierarchy (parent -> children). Group accounts sit at the top… posting (leaf) accounts are the only accounts that can carry balances." | `src/types/firebase/accounts.ts:39-41` | **Documented invariant** |
| "Account codes follow the hierarchical convention, e.g. 1000 Assets ├ 1100 Current Assets │ ├ 1110 Cash…" | `src/types/firebase/accounts.ts:43-50` | **Convention** (illustrative, "e.g."; not normative) |
| "Validate child code must start with parent code (hierarchy prefix rule)" | `src/services/AccountingService.ts:152` | **Implementation assumption** (the only normative statement, no rationale) |
| `code: z.string().trim().min(1)` — no format, no length, no prefix rule | `src/modules/accounting/schemas/accountSchema.ts:4` | **Implementation (client) — contradicts the server rule** |
| No test exercises `createAccount`/`updateAccount`/`seedDefaultChart`; the only `AccountingService` test covers `findAccountUsages`/`deleteAccount` | `src/services/__tests__/AccountingService.accountUsages.test.ts:1-6` | **Absence of evidence — the rule is untested** |
| `seedDefaultChart` writes via `createWithAudit` (`:374`), bypassing `createAccount` | `src/services/AccountingService.ts:374` | **Implementation bypass** |
| `scripts/restore-seed.cjs` writes via the REST `batchWrite` API, never `createAccount`; also writes no `parentId` at all | `scripts/restore-seed.cjs:87-108` | **Implementation bypass** |

> **Correction to a prior report.** `audit/ACCOUNT-DEPENDENCY-RESTORE-20260929.md` states the violation count is 8/8. That is correct — `'1141'.startsWith('1140')` is `false`, since the 4th character is `1` vs `0`. A review pass asserted this row was wrong; it was verified directly and the report stands.

## STEP 5 — OFFLINE SIMULATION AGAINST THE REAL VALIDATOR

The `createAccount` method text was extracted from `AccountingService.ts`, type-stripped with esbuild, and executed verbatim. The service was never imported (importing it constructs a Firestore client at module load, which `src/tests/firestore-io-gate.globalSetup.ts` fails closed against). No document reached Firestore: the simulated chart is a plain array built only by the validator accepting a payload.

> `parentAvailable = false` means the prefix check **never executed** because the parent was not in the chart, so `ACCEPTED` there is an environment artefact, not a validation pass. Scenario C is the definitive one: every account has its real parent, so the check always runs.

### Scenario A — parent-first into an empty chart

| Code | Outcome | Reason |
|---|---|---|
| `1100` | **ACCEPTED** | — |
| `1110` | **REJECTED** | رقم الحساب "1110" يجب أن يبدأ بـ "1100" (رمز الحساب الأب) |
| `1120` | **REJECTED** | رقم الحساب "1120" يجب أن يبدأ بـ "1100" (رمز الحساب الأب) |
| `1141` | **ACCEPTED** | — |
| `1150` | **ACCEPTED** | — |
| `3200` | **ACCEPTED** | — |
| `4100` | **ACCEPTED** | — |
| `5100` | **ACCEPTED** | — |
| `2130` | **ACCEPTED** | — |

### Scenario B — live parents pre-seeded, then the 8 referenced accounts

| Code | Parent provided | Outcome | Reason |
|---|---|---|---|
| `1110` | `—` | **ACCEPTED** | — |
| `1120` | `—` | **ACCEPTED** | — |
| `1141` | `live-5YQ9SC1lw2X36TS3yh2o` | **REJECTED** | رقم الحساب "1141" يجب أن يبدأ بـ "1140" (رمز الحساب الأب) |
| `1150` | `live-5YQ9SC1lw2X36TS3yh2o` | **REJECTED** | رقم الحساب "1150" يجب أن يبدأ بـ "1140" (رمز الحساب الأب) |
| `3200` | `live-JCb2AxJvB5UKi6gjLWF1` | **REJECTED** | رقم الحساب "3200" يجب أن يبدأ بـ "3000" (رمز الحساب الأب) |
| `4100` | `live-BQyHJ9khRlCtMepJSOm3` | **REJECTED** | رقم الحساب "4100" يجب أن يبدأ بـ "4000" (رمز الحساب الأب) |
| `5100` | `live-5Le42VrEiHoEKAfX0oPd` | **REJECTED** | رقم الحساب "5100" يجب أن يبدأ بـ "5000" (رمز الحساب الأب) |
| `2130` | `live-1wZ3qeitaTKvEuOsp9ND` | **REJECTED** | رقم الحساب "2130" يجب أن يبدأ بـ "2100" (رمز الحساب الأب) |

### Scenario C — full recovered 62-account chart pre-seeded (definitive)

| Code | Parent | Parent available | Outcome | Reason |
|---|---|---|---|---|
| `1100` | `1000` | true | **REJECTED** | رقم الحساب "1100" يجب أن يبدأ بـ "1000" (رمز الحساب الأب) |
| `1110` | `1100` | false | **ACCEPTED** | — |
| `1120` | `1100` | false | **ACCEPTED** | — |
| `1141` | `1140` | true | **REJECTED** | رقم الحساب "1141" يجب أن يبدأ بـ "1140" (رمز الحساب الأب) |
| `1150` | `1140` | true | **REJECTED** | رقم الحساب "1150" يجب أن يبدأ بـ "1140" (رمز الحساب الأب) |
| `3200` | `3000` | true | **REJECTED** | رقم الحساب "3200" يجب أن يبدأ بـ "3000" (رمز الحساب الأب) |
| `4100` | `4000` | true | **REJECTED** | رقم الحساب "4100" يجب أن يبدأ بـ "4000" (رمز الحساب الأب) |
| `5100` | `5000` | true | **REJECTED** | رقم الحساب "5100" يجب أن يبدأ بـ "5000" (رمز الحساب الأب) |
| `2130` | `2100` | true | **REJECTED** | رقم الحساب "2130" يجب أن يبدأ بـ "2100" (رمز الحساب الأب) |

### Definitive verdict — all 9 with their real parent available

| Code | Verdict | Evidence |
|---|---|---|
| `1100` | **REJECTED_BY_PREFIX_RULE** | scenario C (real parent present) |
| `1110` | **REJECTED_BY_PREFIX_RULE** | scenario A (parent 1100 created) |
| `1120` | **REJECTED_BY_PREFIX_RULE** | scenario A (parent 1100 created) |
| `1141` | **REJECTED_BY_PREFIX_RULE** | scenario C (real parent present) |
| `1150` | **REJECTED_BY_PREFIX_RULE** | scenario C (real parent present) |
| `3200` | **REJECTED_BY_PREFIX_RULE** | scenario C (real parent present) |
| `4100` | **REJECTED_BY_PREFIX_RULE** | scenario C (real parent present) |
| `5100` | **REJECTED_BY_PREFIX_RULE** | scenario C (real parent present) |
| `2130` | **REJECTED_BY_PREFIX_RULE** | scenario C (real parent present) |

**9 of 9 are rejected by the prefix rule when their real parent is present.** No member of the restore set can be created through `createAccount` under the current semantics.

## STEP 6 — MINIMAL FK-CLOSED RESTORE SET

Closure computed from the settings-referenced-but-missing ids, following `parentId` links until every parent resolves in live production or within the set itself.

| Code | Document ID | `parentId` | Parent in live? |
|---|---|---|---|
| `1141` | `nBMrm9Uxq9dBgIghg6uq` | `5YQ9SC1lw2X36TS3yh2o` | true |
| `5100` | `bseoSi9aAwSX1rCcnuf1` | `5Le42VrEiHoEKAfX0oPd` | true |
| `4100` | `ktKAnOYOuoEzxIkVXRZP` | `BQyHJ9khRlCtMepJSOm3` | true |
| `3200` | `hesd3YwJ2wtBmpo4d1ej` | `JCb2AxJvB5UKi6gjLWF1` | true |
| `1110` | `YUOvA3l80OYR1ArEGStH` | `j4FHgRyxMKdYMgyPGKhC` | false |
| `2130` | `wABKimc8m5M2RMO9XWua` | `1wZ3qeitaTKvEuOsp9ND` | true |
| `1120` | `rqpvvWgJ1Yomx9FefAMq` | `j4FHgRyxMKdYMgyPGKhC` | false |
| `1150` | `aVQjFgk5DdgVFid0n331` | `5YQ9SC1lw2X36TS3yh2o` | true |
| `1100` | `j4FHgRyxMKdYMgyPGKhC` | `kiRqcLHJBbdb2y1Y61Rm` | false |
| `1000` | `kiRqcLHJBbdb2y1Y61Rm` | `—` | false |

**Minimal FK-closed set size: 10.** Expected nine: **false**.

### ⚠️ The minimal FK-closed set is NOT nine documents

The task anticipated a 9-document set (the 8 referenced accounts plus `1100`). Following the `parentId` chain one level further shows that **`1100` is itself missing a parent**:

| Account | Code | `parentId` | Parent in live production? |
|---|---|---|---|
| `j4FHgRyxMKdYMgyPGKhC` | `1100` الأصول المتداولة | `kiRqcLHJBbdb2y1Y61Rm` | **no** |
| `kiRqcLHJBbdb2y1Y61Rm` | `1000` الأصول | *(none — top level)* | n/a |

So the closure is: the 8 referenced accounts, plus `1100`, plus `1000` — **10 documents**. `1000` terminates the chain because it is top-level.

This is also consistent with the live chart, where `1130`, `1140` and `1160` already carry `parentId = j4FHgRyxMKdYMgyPGKhC` (`1100`) as a **dangling reference** — restoring `1100` without `1000` would leave that dangling too.

> Note: `1000` is referenced by no `accounting_settings` field. Restoring it is required only for hierarchy integrity, not to make the settings valid.

## SAFETY VERIFICATION

- `accounts/*` unchanged: **true** (30 → 30)
- `accounting_settings/default` unchanged: **true**

## OPERATION COUNTERS

| Operation | Count |
|---|---|
| Firestore reads | 5 |
| Local file reads | 4 |
| **Production writes** | **0** |
| **Production updates** | **0** |
| **Production deletes** | **0** |
| Local report files written | 2 |

## PROPOSED NEXT ACTION (not taken)

1. **The canonical seed chart violates its own rule in 35 of 35 parented pairs**, and `seedDefaultChart` bypasses the validator to write them (`AccountingService.ts:374`). The rule is therefore not a description of the chart the application ships.
2. **The live chart violates it in 10 of 19 resolvable pairs**, and 8 further accounts have a `parentId` that resolves to nothing.
3. **Firestore rules do not enforce it.** `match /accounts/{accountId}` gates only on `hasPerm('accounting:write')`, so the rule is not a data-integrity control, it is a UI-service courtesy.
4. **Nothing tests it.** No test file exercises `createAccount`, `updateAccount`, or `seedDefaultChart`; the sole `AccountingService` test covers deletion guards.
5. **The client schema disagrees with the server.** `accountFormSchema` validates `code` as arbitrary non-empty text with no format or prefix rule.

**Recommended direction (not implemented):** drop the prefix constraint from `createAccount`/`updateAccount` and keep the `parentId` graph plus the group/leaf `allowPosting` invariant, which `firestore.rules` `isPostingAccountDoc` already enforces independently. Before any change, add tests that pin the intended semantics, because there is currently no test that would detect either choice.

**Restore sequencing, once semantics are decided:** the FK-closed set is **10 documents**, not 9. Restoring only the 8 leaves `1110`/`1120` unparentable and keeps 3 live accounts (`1130`, `1140`, `1160`) dangling.

**Not done in this phase, per instruction:** no validator fix, no account restoration, no settings change, no `seedDefaultChart()`, no rules deployment, no accounting workflow, no commit/push/reset.

