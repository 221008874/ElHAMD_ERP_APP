# Fiscal Period Recovery Audit

**Project:** `elhamd-erp-b755a`  ·  **Date:** 2026-09-28
**Status:** **FISCAL RECOVERY BLOCKED — NO PRODUCTION WRITES**

**Production writes: 0.** Reads: 6. No updates, deletes, merges, upserts or workflow execution.

## 0. The brief's premise is incorrect

**The 2026-09-26 snapshot does not contain `fiscal_periods/2026` or `fiscal_periods/2027`.**
Document-id overlap with the 2026-09-17 backup is **zero**:

| Snapshot | Period ids |
|---|---|
| 2026-09-26 | `2TMGjxb935zMEhGdjGpi`, `JLztfzHulPylaI6dCgX9`, `PfJMASMaHNDY5lsgg2Uz` |
| 2026-09-17 | `2026`, `2027` |
| shared | **none** |

The three periods in the authorized source are different, auto-generated documents created on
**2026-09-24 and 2026-09-26** — *after* the 2026-09-17 backup was taken. They are not the
yearly calendar periods the brief assumed.

## 1. Exact payloads

### `fiscal_periods/2TMGjxb935zMEhGdjGpi`

| Field | Value |
|---|---|
| `closedAt` | `2026-09-26T07:48:20.960Z` |
| `closedBy` | `"CRfdtRcyikTOpC9hYPjT37qjejj1"` |
| `createdAt` | `2026-09-26T07:48:12.701Z` |
| `createdBy` | `"CRfdtRcyikTOpC9hYPjT37qjejj1"` |
| `endDate` | `2027-12-30T22:00:00Z` |
| `granularity` | `"quarterly"` |
| `lockedAt` | `2026-09-26T07:56:22.764Z` |
| `lockedBy` | `"CRfdtRcyikTOpC9hYPjT37qjejj1"` |
| `name` | `"FP01 2027"` |
| `periodNumber` | `"FP-000002"` |
| `startDate` | `2026-12-31T22:00:00Z` |
| `status` | `"locked"` |
| `updatedAt` | `2026-09-26T07:56:22.764Z` |

| | |
|---|---|
| `createTime` | 2026-09-26T07:48:12.751805Z |
| `updateTime` | 2026-09-26T07:56:23.489406Z |
| period span | 364.00 days (declared granularity: **quarterly**) |
| payload SHA-256 | `fa1e5028614acff19b93fa6449ae449f3dec7aa6aaf894ac13a0e6d4ca8a82bd` |
| dependents | 4 — `audit_logs/71klCitjk0xiKBq6JH8h`, `audit_logs/Q8FHBbYYGktmlr7EBtex`, `audit_logs/cmzCfKgmieubrI4ApFkF`, `audit_logs/sRG07Em7r8tTtGFcWFUg` |
| permanent-lock fields | `closedAt=2026-09-26T07:48:20.960Z`, `closedBy=CRfdtRcyikTOpC9hYPjT37qjejj1`, `lockedAt=2026-09-26T07:56:22.764Z`, `lockedBy=CRfdtRcyikTOpC9hYPjT37qjejj1` |

### `fiscal_periods/JLztfzHulPylaI6dCgX9`

| Field | Value |
|---|---|
| `createdAt` | `2026-09-26T07:55:58.302Z` |
| `createdBy` | `"CRfdtRcyikTOpC9hYPjT37qjejj1"` |
| `endDate` | `2026-09-29T21:00:00Z` |
| `granularity` | `"monthly"` |
| `name` | `"FP02 2026-09"` |
| `periodNumber` | `"FP-000003"` |
| `startDate` | `2026-09-24T21:00:00Z` |
| `status` | `"open"` |
| `updatedAt` | `2026-09-26T07:55:58.302Z` |

| | |
|---|---|
| `createTime` | 2026-09-26T07:55:58.361880Z |
| `updateTime` | 2026-09-26T07:55:58.361880Z |
| period span | 5.00 days (declared granularity: **monthly**) |
| payload SHA-256 | `41075efd8552d70f861fcda56cc04a5dce5491a62edd459776d30ad66dd261e6` |
| dependents | 6 — `account_balances/1sRd7VT9cxyXaJWAHeg6_JLztfzHulPylaI6dCgX9`, `account_balances/nBMrm9Uxq9dBgIghg6uq_JLztfzHulPylaI6dCgX9`, `journal_entries/925QR84Yw63vmdLvcy9I`, `journal_entries/ACsFjOQajDuD0oWJ2Oyx` … |
| permanent-lock fields | none |

### `fiscal_periods/PfJMASMaHNDY5lsgg2Uz`

| Field | Value |
|---|---|
| `closedAt` | `2026-09-24T23:17:53.809Z` |
| `closedBy` | `"CRfdtRcyikTOpC9hYPjT37qjejj1"` |
| `createdAt` | `2026-09-24T23:17:22.646Z` |
| `createdBy` | `"CRfdtRcyikTOpC9hYPjT37qjejj1"` |
| `endDate` | `2026-09-23T21:00:00Z` |
| `granularity` | `"monthly"` |
| `name` | `"24/9/2026"` |
| `periodNumber` | `"FP-000001"` |
| `startDate` | `2026-09-23T21:00:00Z` |
| `status` | `"locked"` |
| `updatedAt` | `2026-09-24T23:18:05.669Z` |

| | |
|---|---|
| `createTime` | 2026-09-24T23:17:22.709428Z |
| `updateTime` | 2026-09-24T23:18:05.786014Z |
| period span | 0.00 days (declared granularity: **monthly**) |
| payload SHA-256 | `d092b30453b35f58b36a23fa85a7cc29ad30ccd634ca471c07ca339bd81f75e0` |
| dependents | 0 |
| permanent-lock fields | `closedAt=2026-09-24T23:17:53.809Z`, `closedBy=CRfdtRcyikTOpC9hYPjT37qjejj1` |

## 2. What the application code requires

| Behaviour | Source | Consequence |
|---|---|---|
| Resolution | `FiscalPeriodService.getOpenPeriodForDate` — `status == "open"` AND `startDate <= ts`, then `endDate >= ts` client-side | only an **open** period can serve a posting |
| `granularity` | persisted at `FiscalPeriodService.ts:138` and read by **no** resolution path | **not load-bearing** — a granularity/date contradiction cannot block posting |
| Status transitions | `open → [closed]`, `closed → [locked, open]`, `locked → []` | a **locked** period is permanently unusable |
| `periodNumber` convention | `fiscal_periods.ts:18` — e.g. `2026-01`, `2026-Q1`, `2026` | all three snapshot periods use `FP-00000n` instead |

## 3. The open period's dependents are all test data

**RecommendedRestoreSet = empty.** One conclusion drives it:

| Dependent | Created by | Amount | Description | Fixture marker |
|---|---|---:|---|---|
| `account_balances/1sRd7VT9cxyXaJWAHeg6_JLztfzHulPylaI6dCgX9` | owner | -30 | حسابات الدفع | **false** |
| `account_balances/nBMrm9Uxq9dBgIghg6uq_JLztfzHulPylaI6dCgX9` | owner | 30 | المواد الخام | **false** |
| `journal_entries/925QR84Yw63vmdLvcy9I` | owner | 10 | Goods Receipt GR-000008 - PR03 مورد-معدلة | **true** |
| `journal_entries/ACsFjOQajDuD0oWJ2Oyx` | owner | 10 | Goods Receipt GR-000010 - FINAL1 مورد-معدلة | **true** |
| `journal_entries/cT0JWu6knWHAfktJNgrX` | owner | 5 | Goods Receipt GR-000009 - FINAL1 مورد-معدلة | **true** |
| `journal_entries/cgKZsHJWexGFLlcYZw6r` | owner | 5 | Goods Receipt GR-000012 - FIXU1 مورد-معدلة | **true** |

All 4 journal entries are `purchase_receipt` postings for suppliers named **PR03**, **FINAL1** and
**FIXU1**, carry the Arabic fixture suffix **-معدلة** ("modified"), and post round test amounts of
**5 and 10**. **100% of the financial history in this period is fixture activity.**

The 2 account balances reference account `nBMrm9Uxq9dBgIghg6uq` (code 1141, المواد الخام), which
**does not exist in the current chart** — so restoring those balances would point at a missing account.

## 4. Classification

| Document | Verdict | Key reasons |
|---|---|---|
| `PfJMASMaHNDY5lsgg2Uz` | **AMBIGUOUS** | owner-authored, no fixture marker in the document itself; status "locked" and locked has NO allowed targets — permanently unusable for posting; startDate == endDate (zero-length period) |
| `2TMGjxb935zMEhGdjGpi` | **AMBIGUOUS** | owner-authored, no fixture marker in the document itself; status "locked" — permanently unusable for posting; granularity "quarterly" but the range spans ~1 year (2026-12-31T22:00Z -> 2027-12-30T22:00Z) |
| `JLztfzHulPylaI6dCgX9` | **AMBIGUOUS** | owner-authored, no fixture marker in the document itself; the ONLY candidate that could unblock posting: status "open" and it covers 2026-09-28; but 100% of its 6 financial dependents are fixture-driven: descriptions reference PR03 / FINAL1 / FIXU1 suppliers and the -معدلة marker, amounts are round test values 5 and 10 |

No document qualifies as `EXACT_PREINCIDENT_BUSINESS` or clean `EXACT_PREINCIDENT_SYSTEM`.
None is `TEST` either — all three were authored by the owner account, not a test user.

## 5. Dependency graph and current state

```
fiscal_periods/PfJMASMaHNDY5lsgg2Uz (locked)      <- 0 references
fiscal_periods/2TMGjxb935zMEhGdjGpi (locked)      <- 4 audit_logs
fiscal_periods/JLztfzHulPylaI6dCgX9 (open)        <- 4 journal_entries + 2 account_balances
                                                          |
                                    (all 6 are fixture-driven postings)
```

**Current production:** `fiscal_periods` holds **0** documents. The only live references point at
`PRODWF2-20260928-v9cwd-fp` — **my own test-fixture period id**, which does not exist:

| Document | Dangling reference |
|---|---|
| `journal_entries/29q9k0EnWGnFZToBaHSE.periodId` | `->` |
| `account_balances/1sRd7VT9cxyXaJWAHeg6_PRODWF2-20260928-v9cwd-fp` | `undefined` |
| `account_balances/nBMrm9Uxq9dBgIghg6uq_PRODWF2-20260928-v9cwd-fp` | `undefined` |

Restoring any of the three snapshot periods would **not** repair these, because they point at a
different id.

## 6. A well-formed alternative exists in the older backup

| Document | Start | End | Status | Granularity | periodNumber | SHA-256 |
|---|---|---|---|---|---|---|
| `2026` | 2026-01-01T00:00:00Z | 2026-12-31T23:59:59Z | open | yearly | `undefined` | `24d05b5661fd7cc0…` |
| `2027` | 2027-01-01T00:00:00Z | 2027-12-31T23:59:59Z | open | yearly | `undefined` | `8cab98cf2e22e215…` |

These conform to the documented convention and their spans match their granularity. But they come from
`scripts/backup-before-wipe.json` (2026-09-17) — **9 days older and not the source authorized for this
audit**. I am surfacing it as an option, not recommending it.

## 7. Recommended restore set

**Empty. Restore none of the three.**

- Two are `locked` and can never serve a posting (`locked → []`).
- The third is the only one usable today, but its entire financial history is test activity, its
  declared granularity contradicts a 5-day span, and its `periodNumber` departs from the documented convention.
- Restoring it would not repair the 3 dangling references, which point at a different test-only id.

## 8. Decisions required

1. Is FP-000003 (open, covers today) restored despite its 6 dependents being test postings, or should a properly-formed period be created instead?
2. If a new period is created, what granularity and periodNumber convention should it follow ("2026-01" / "2026-Q1" / "2026")?
3. The 2026-09-17 backup contains a well-formed yearly pair (2026, 2027 — status open, granularity yearly, matching spans, conforming periodNumber) that the 2026-09-26 snapshot does not. Is that source acceptable, given it is 9 days older?
4. Should the 3 dangling references to PRODWF2-20260928-v9cwd-fp (my test debris) be cleaned up in the separate cleanup phase?

## 9. Not done, as instructed

No production write. No replacement period created with a different ID. `account_balances`,
`accounts`, `accounting_settings/default` and `journal_entries` all untouched.

> **FISCAL RECOVERY BLOCKED — NO PRODUCTION WRITES**