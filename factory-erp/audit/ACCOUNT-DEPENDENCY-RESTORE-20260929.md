# ACCOUNT DEPENDENCY RESTORE — 2026-09-29

**Project:** `elhamd-erp-b755a`  
**Generated:** 2026-09-29T03:02:59.433Z  
**Mode:** ABORTED_ZERO_WRITES

> # ⛔ ACCOUNT DEPENDENCY RESTORE ABORTED — 0 WRITES
>
> The CRITICAL FK GATE failed. Two of the eight target accounts reference a parent
> account that exists neither in current production nor in the 8-account restore
> set. Per the instruction *"If a required parent/reference is missing and is NOT
> one of the 8: ABORT — 0 WRITES"* and *"Do NOT silently restore additional
> accounts"*, nothing was written.

## EXECUTION GATE

| Gate | Result |
|---|---|
| `freshSafetyBackup` | **PASS** |
| `allTargetsAbsent` | **PASS** |
| `noIdUnderAnotherPath` | **PASS** |
| `allHashesMatch` | **PASS** |
| `allRequiredFkResolve` | **FAIL** |
| `noCodeCollision` | **PASS** |
| `writeSetExactlyEight` | **PASS** |

**Documents restored: 0**  •  **Documents deleted: 0**  •  **Decision: ABORT**

## PRECONDITIONS

| # | Precondition | Result |
|---|---|---|
| 1 | Fresh read-only production safety backup | PASS — local files only, no production write |
| 2 | Current `accounting_settings/default` read | PASS |
| 3 | All 8 target IDs currently absent | PASS |
| 4 | No target ID exists under another path | PASS |
| 5 | Decoded payload SHA-256 matches evidence file | PASS |
| 6 | **All required account FKs resolve** | **FAIL — ABORT TRIGGER** |

### Precondition 5 — payload hash verification

| Code | Document ID | In snapshot | SHA-256 | Matches evidence | Code match |
|---|---|---|---|---|---|
| `1110` | `YUOvA3l80OYR1ArEGStH` | true | `5396d56893e857a224a41fcb…` | true | true |
| `1120` | `rqpvvWgJ1Yomx9FefAMq` | true | `b8e40d00ddeb11a07f8addd7…` | true | true |
| `1141` | `nBMrm9Uxq9dBgIghg6uq` | true | `9e1dccc8d0dc020f1aaf61dd…` | true | true |
| `1150` | `aVQjFgk5DdgVFid0n331` | true | `63759fb6c93e1bcac978cf08…` | true | true |
| `3200` | `hesd3YwJ2wtBmpo4d1ej` | true | `1c8538e5ab92864a61e9fe26…` | true | true |
| `4100` | `ktKAnOYOuoEzxIkVXRZP` | true | `5e61fcba3196bcc1fe0e3c53…` | true | true |
| `5100` | `bseoSi9aAwSX1rCcnuf1` | true | `c872c8789d9ba8e1168cb636…` | true | true |
| `2130` | `wABKimc8m5M2RMO9XWua` | true | `8ee4bc9db26ff59349fb5dcd…` | true | true |

**All 8 payload SHA-256 values match** `audit/.account-recovery-evidence.json`, and all 8 codes match.

> **Note — name drift (6 of 8).** The names in the restore request do not match the snapshot payloads. The payload hash is authoritative and is unaffected; the requested names appear to be informal labels.

| Code | Name in restore request | Name in snapshot payload |
|---|---|---|
| `1110` | الصندوق | النقدية |
| `1120` | البنك | البنوك |
| `1150` | البضاعة التامة | البضائع التامة الصنع |
| `3200` | الأرباح المُرحّلة | الأرباح المحتجزة |
| `5100` | تكلفة تكلفة المبيعات | تكلفة البضاعة المباعة |
| `2130` | ضريبة القيمة المضافة المستحقة | ضريبة القيمة المضافة الدائنة |

## ⛔ CRITICAL FK GATE — THE ABORT REASON

Every account reference field in all 8 payloads was resolved against (a) current production and (b) the 8-account restore set.

| Account | Code | Reference field | Reference ID | Ref code | In production | In restore set | Resolved |
|---|---|---|---|---|---|---|---|
| `YUOvA3l80OYR1ArEGStH` | 1110 | `parentId` | `j4FHgRyxMKdYMgyPGKhC` | 1100 | false | false | **NO** |
| `rqpvvWgJ1Yomx9FefAMq` | 1120 | `parentId` | `j4FHgRyxMKdYMgyPGKhC` | 1100 | false | false | **NO** |
| `nBMrm9Uxq9dBgIghg6uq` | 1141 | `parentId` | `5YQ9SC1lw2X36TS3yh2o` | 1140 | true | false | OK |
| `aVQjFgk5DdgVFid0n331` | 1150 | `parentId` | `5YQ9SC1lw2X36TS3yh2o` | 1140 | true | false | OK |
| `hesd3YwJ2wtBmpo4d1ej` | 3200 | `parentId` | `JCb2AxJvB5UKi6gjLWF1` | 3000 | true | false | OK |
| `ktKAnOYOuoEzxIkVXRZP` | 4100 | `parentId` | `BQyHJ9khRlCtMepJSOm3` | 4000 | true | false | OK |
| `bseoSi9aAwSX1rCcnuf1` | 5100 | `parentId` | `5Le42VrEiHoEKAfX0oPd` | 5000 | true | false | OK |
| `wABKimc8m5M2RMO9XWua` | 2130 | `parentId` | `1wZ3qeitaTKvEuOsp9ND` | 2100 | true | false | OK |

### Unresolved dependencies

| Reference field | Reference ID | Code | Name | Referenced by |
|---|---|---|---|---|
| `parentId` | `j4FHgRyxMKdYMgyPGKhC` | 1100 | الأصول المتداولة | `YUOvA3l80OYR1ArEGStH` (code 1110) |
| `parentId` | `j4FHgRyxMKdYMgyPGKhC` | 1100 | الأصول المتداولة | `rqpvvWgJ1Yomx9FefAMq` (code 1120) |

**Required next step (not taken):** the parent `accounts/j4FHgRyxMKdYMgyPGKhC` (code `1100`, name الأصول المتداولة, `isGroup=true`) must be restored **first**, or its absence accepted explicitly. It is a group account, so it is not itself referenced by `accounting_settings/default` and was not in the approved 8.

Restoring it would exceed the authorized write set of 8, so it was not done.

## APP-VALIDATION COMPATIBILITY

`src/services/AccountingService.ts` enforces two rules that bear on these payloads:

- line 225 — `if (!parent) throw new Error('الحساب الأب غير موجود')` → a dangling `parentId` is **rejected outright**.
- lines 203–212 — a child code must `startsWith` its parent code, else the update/create is **rejected**.

| Child code | Parent code | `startsWith` satisfied |
|---|---|---|
| `1110` | `1100` | **no** |
| `1120` | `1100` | **no** |
| `1141` | `1140` | **no** |
| `1150` | `1140` | **no** |
| `3200` | `3000` | **no** |
| `4100` | `4000` | **no** |
| `5100` | `5000` | **no** |
| `2130` | `2100` | **no** |

**Violations: 8 of 8.** The chart groups these accounts under a *sibling* code (1140 → 1141, 3000 → 3200, 4000 → 4100, 5000 → 5100, 2100 → 2130) rather than a numeric prefix, so the application's own code-prefix rule would reject them. This is an independent reason to pause before restoring, and it applies to all 8 documents, not just the 2 with the missing parent.

## CODE COLLISION

| Code | Live accounts with same code | Status |
|---|---|---|
| `1110` | — | NO_CODE_COLLISION |
| `1120` | — | NO_CODE_COLLISION |
| `1141` | — | NO_CODE_COLLISION |
| `1150` | — | NO_CODE_COLLISION |
| `3200` | — | NO_CODE_COLLISION |
| `4100` | — | NO_CODE_COLLISION |
| `5100` | — | NO_CODE_COLLISION |
| `2130` | — | NO_CODE_COLLISION |

No code collision: **true**. Restoring would not overwrite or merge with any existing account.

## SAFETY VERIFICATION

- `accounts/*` unchanged: **true** (30 → 30)
  - before `1b8fe66ab3c0d7c24f09649975ba992020195b4f9714561f8d823955189cb7a1`
  - after  `1b8fe66ab3c0d7c24f09649975ba992020195b4f9714561f8d823955189cb7a1`
- `accounting_settings/default` unchanged: **true**
  - before `0a3ec82faf1d3b141eb082137208f7c7bd34068d8ac80b4fc420ad56f758b86c`
  - after  `0a3ec82faf1d3b141eb082137208f7c7bd34068d8ac80b4fc420ad56f758b86c`

## OPERATION COUNTERS

| Operation | Count |
|---|---|
| Firestore reads | 4 |
| Local evidence file reads | 3 |
| **Production writes** | **0** |
| **Production updates** | **0** |
| **Production deletes** | **0** |
| Local report files written | 4 |

## NOT DONE (per instruction)

- `accounting_settings/default` not modified
- current 30 accounts not modified
- `account_balances`, `fiscal_periods/2026`, business documents, PO-000002 not modified
- `defaultExchangeGainLossAccountId` not configured; no FX account created
- no accounting workflow run; no Firestore rules deployed; no test debris cleaned; no commit/push/reset

