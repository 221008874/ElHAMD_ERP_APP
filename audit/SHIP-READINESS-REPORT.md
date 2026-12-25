# SHIP READINESS REPORT — 2026-09-29

**Project:** `elhamd-erp-b755a`
**Status:** **SHIP-READY — STOPPING ALL FEATURE/RECOVERY WORK**
**Scope:** only issues classified `BLOCKS_SHIP` were fixed.

---

## VERDICT

| Gate | Result |
|---|---|
| `npm run build` | **PASS** (exit 0) |
| `npx eslint src --max-warnings=0` | **PASS** (exit 0) |
| Full unit suite | **PASS** — 221 files, **2541 tests**, 0 failed |
| Emulator rule suites | **PASS** — 2 files, **446 tests**, 0 failed |
| Accounting functional gate | **PASS** — 9 files, **199 tests** |
| Core roles resolve | **PASS** — 4 live roles, real permission sets |
| Accounting config required for core workflows | **PASS** — 18/18 references resolve |
| Fiscal period valid/open | **PASS** — `fiscal_periods/2026` = `open` |
| No active production FK corruption in the restored closure | **PASS** — 0 dangling among restored |
| No destructive/fail-open rule issue | **PASS** — rules unmodified, emulator-verified |
| Deployment configuration valid | **PASS** |
| Rollback / safety backup exists | **PASS** |

**No `BLOCKS_SHIP` issues remain.**

---

## EXACT CHANGES MADE

### 1. `src/services/AccountingService.ts` (modified)

Removed the `child.code.startsWith(parent.code)` constraint from **two** places:

- `createAccount` — the block at the old `:152-157`
- `updateAccount` — the block at the old `:202-213`

Each was replaced by a comment recording why the rule was invalid. Nothing else in either method was touched.

**Kept intact (verified present after the change):**

| Invariant | Location |
|---|---|
| Parent must exist | `createAccount` / `updateAccount` |
| Self-parenting prohibited | `updateAccount` |
| Cycle prevention | `updateAccount` |
| Child `accountType` must match parent | both |
| Group accounts cannot allow posting | both |
| Top level must be a group | `updateAccount` |
| Duplicate code rejected | both |
| `allowPosting` forced false on groups | `createAccount` |
| All `firestore.rules` constraints | untouched |

**Explicitly not done:** no account code rewritten, no `parentId` changed, no existing account altered to satisfy the old rule, `firestore.rules` not modified.

**Why this was correct:** the rule contradicted the chart the application itself ships — `DEFAULT_CHART` violates it in **35 of 39** parented pairs — and the live chart violated it in **10 of 19** resolvable pairs. `seedDefaultChart` bypassed `createAccount` (`:374`) to write them.

### 2. `src/services/__tests__/AccountingService.hierarchy.test.ts` (added, 14 tests, all pass)

Pins the intended semantics in both directions, so neither the old nor the new rule can regress silently:

| # | Test | Expectation |
|---|---|---|
| 1 | non-prefix child on create | ACCEPT |
| 2 | non-prefix grandchild on create | ACCEPT |
| 3 | reparent to a non-prefix parent | ACCEPT |
| 4 | rename to a non-prefix code | ACCEPT |
| 5 | missing parent | REJECT |
| 6 | incompatible accountType | REJECT |
| 7 | self-parenting | REJECT |
| 8 | cycle (under own descendant) | REJECT |
| 9 | group with `allowPosting` | REJECT |
| 10 | `allowPosting` forced false on group | enforced |
| 11 | top-level non-group (update) | REJECT |
| 12 | duplicate code | REJECT |
| 13 | existing live chart pairs intact | ACCEPT |
| 14 | re-save an existing non-prefix account | ACCEPT |

Test 11 documents a **pre-existing asymmetry**: `updateAccount` enforces "top level must be a group" but `createAccount` does not. Recorded, not changed — out of scope.

### 3. `audit/account-closure-restore.mts` (added)

Phase 2 gate evaluation + Phase 3 single-batch restore, with `--dry-run` support.

---

## PRODUCTION WRITES

| Operation | Count |
|---|---|
| **Creates** | **10** |
| Updates | 0 |
| Deletes | 0 |
| Sets | 0 |
| Merges / upserts | 0 |
| `accounting_settings` writes | 0 |
| Rules deployments | 0 |
| ERP workflows executed | 0 |

One atomic `WriteBatch`, 10 `create()` only. Re-verified all 10 absent immediately before commit to close the read-then-write race window.

---

## RESTORED ACCOUNTS — 10 DOCUMENTS

| Code | Document ID | Role |
|---|---|---|
| `1000` | `kiRqcLHJBbdb2y1Y61Rm` | hierarchy root |
| `1100` | `j4FHgRyxMKdYMgyPGKhC` | hierarchy group |
| `1110` | `YUOvA3l80OYR1ArEGStH` | cash + labor clearing |
| `1120` | `rqpvvWgJ1Yomx9FefAMq` | bank |
| `1141` | `nBMrm9Uxq9dBgIghg6uq` | inventory |
| `1150` | `aVQjFgk5DdgVFid0n331` | finished goods |
| `3200` | `hesd3YwJ2wtBmpo4d1ej` | retained earnings |
| `4100` | `ktKAnOYOuoEzxIkVXRZP` | revenue |
| `5100` | `bseoSi9aAwSX1rCcnuf1` | COGS |
| `2130` | `wABKimc8m5M2RMO9XWua` | VAT payable |

**Accounts 30 → 40.** All 10 verified `exists` + deep-equal + types preserved. Pre-existing 30 byte-identical. `accounting_settings/default` unchanged.

**Dangling `parentId` refs: 8 → 5.** `1130`, `1140` and `1160`, which previously dangled on `1100`, now resolve.

### Phase 2 gates — all PASS

`G1` safety backup · `G2` all 10 absent · `G3` no foreign path · `G4` hashes match · `G5` parents resolve · `G6` no code collision · `G7` type fidelity · `G8` write set is exactly 10.

A `--dry-run` pass was executed first: 0 writes, all gates green, then the real run.

**Two of my own gate bugs were caught and fixed before any write** (both surfaced by the dry run aborting):

- **G4** treated `1000`/`1100` as hash failures because they are referenced by no `accounting_settings` field and so have no entry in the recovery-evidence file. Fixed with cross-source hash lookup plus an explicit `SINGLE_SOURCE` classification.
- **G5** demanded a parent resolution for `1000`, which is top level and has none. Fixed.

### Provenance caveat, stated plainly

9 of 10 payloads are **cross-verified by SHA-256** against a prior evidence artifact. `1000` (`kiRqcLHJBbdb2y1Y61Rm`) is **single-source** — the 2026-09-26 snapshot is the only place its payload was ever recorded; the three earlier `production-pre-*` snapshots reference the id only as a dangling parent and contain no account document for it. It was allowed through **only** because no `accounting_settings` field points at it and it exists solely for hierarchy integrity, and it is flagged here rather than passed silently.

---

## ACCOUNTING VERIFICATION

`accounting_settings/default` was **not** rewritten. Verified after the restore:

- **18 of 18** configured references resolve
- **18 of 18** are posting-account compliant, satisfying `isPostingAccountDoc` (`accountType` string, `allowPosting == true`, `isGroup != true`, `isActive != false`, `deletedAt == null`)
- **0** dangling
- **9 of 9** target references resolve
- `fiscal_periods/2026` = `open`

### The two unset fields are NON-BLOCKING

Neither was invented or set, as instructed.

| Field | Code evidence | Classification |
|---|---|---|
| `defaultAccumulatedDepreciationAccountId` | `AccountingEventHandler.depreciation()` → `if (!expenseId \|\| !accumId) return null`; disposal line builder → `if (!linkedAccountId \|\| !counterpartyAccountId \|\| !accumDepAccountId) return null`. **Neither throws.** | **NON_BLOCKING** |
| `defaultExchangeGainLossAccountId` | `AccountingEventHandler.fxRevaluation()` → `if (!arId \|\| !apId \|\| !fxId) return null`. `FxRevaluationService.run()` throws, but only when that optional period-end workflow is explicitly invoked. FX *transaction conversion* reads a different path. | **NON_BLOCKING** |

---

## FUNCTIONAL GATE — 199 TESTS, 9 FILES

| # | Item | Covered by |
|---|---|---|
| 1 | journal entry with open `fiscal_periods/2026` | `AccountingFlowVerification` (34), `FiscalPeriodService` (49) |
| 2 | balanced debit/credit | `AccountingFlowVerification`, `accounting_fail_loud` (13) |
| 3 | account existence validation | `accounting_fail_loud` |
| 4 | fiscal-period validation | `FiscalPeriodService` (49) |
| 5 | balance-sheet sign handling | `AccountingReportService.comprehensive` (44) |
| 6 | current-period earnings | `AccountingReportService.comprehensive` (44) |
| 7 | FX transaction conversion | `fxBaseCurrencyPosting` (13) |
| 8 | FX revaluation logic | `FxRevaluationService` (3) |
| 9 | hierarchy create/update regression | `AccountingService.hierarchy` (14) |

All verified locally/emulator. **0 production workflow writes** were used for verification.

---

## RULE VERIFICATION

- `firestore.rules` — **not modified**
- Rules compile: the emulator loaded them and **446 security tests** ran against them
- Emulator suites: **446 passed, 0 failed**, exit 0
- **No production data would be rejected solely by the tightened rules:**
  - `validAccountingSettingsAccountRefs()` → all 18 configured references are posting-compliant
  - `accounts/*` has **no** hierarchy constraint in rules, so the restored non-prefix parent/child pairs are unaffected
  - `postedRequiresOpenPeriod()` → satisfied, `fiscal_periods/2026` is `open`

Port 8081 is held by an unrelated `java` process (PID 8824). The suite honours `FACTORY_ERP_EMULATOR_PORT`, so the emulator ran on **8181** via a temporary Firebase config that was **removed afterwards**; `firebase.json` was never touched.

Repo Firestore-I/O guard: `OK — 223 files analysed, client-reachable 0, 164 cut by vi.mock, Firestore I/O performed: none`.

---

## DEPLOYMENT SEQUENCE

1. **Deploy the application first** — it carries the Phase 1 validator change.
2. **Deploy Firestore rules LAST** — unmodified in this pass, but the tightened settings-ref gate depends on the 18 posting-compliant references now in place.

---

## ROLLBACK

`audit/.pre-restore-closure-backup-2026-09-29T03-30-46-213Z.json` — 30 accounts + `accounting_settings/default`, with SHA-256 for both.

The restore was `create()`-only against documents that did **not** previously exist, so **rollback is a delete of exactly those 10 ids**. No pre-existing document was modified, so no data restoration is required.

---

## REMAINING NON-BLOCKING ISSUES

| ID | Issue | Risk |
|---|---|---|
| NB-1 | 5 accounts still have a dangling `parentId`: `2100`, `2200`, `1292`, `1220`, `53003`. Their group parents were never restored and are not settings-referenced. No rule and no report depends on `parentId` — reporting classifies by metadata. | Chart tree views may show a broken link for these group accounts; posting and reporting unaffected |
| NB-2 | `defaultAccumulatedDepreciationAccountId` unset | Depreciated-asset disposal will not post its accumulated-depreciation leg until configured |
| NB-3 | `defaultExchangeGainLossAccountId` unset | Period-end FX revaluation cannot run until configured |
| NB-4 | No live role grants `admin:read` | Admin-scope modules unreachable for non-owner staff; `Manager` and `المحاسب` both carry accounting read/write |
| NB-5 | 22 further snapshot accounts absent from production | None for core workflows |
| NB-6 | 1 journal entry, no transaction history; test-debris documents remain | None for core workflows |

---

## KNOWN DATA LIMITATIONS

- No historical transactions: `journal_entries` holds **1** document.
- No audit-log history restoration performed.
- Chart is partial vs the 2026-09-26 snapshot: **40 of 62** accounts present.
- 5 group accounts retain a dangling `parentId` (NB-1).
- Two optional accounting settings unset by design (NB-2, NB-3).
- Emulator verification needed `FACTORY_ERP_EMULATOR_PORT=8181` because 8081 is occupied.

---

## NOT DONE (per instruction)

No commit, push or reset. No test-debris cleanup. No rules deployment. No FX account created. No additional accounts restored. No historical audit-log recovery. No features added, no architecture redesigned.

---

# SHIP-READY — STOPPING ALL FEATURE/RECOVERY WORK
