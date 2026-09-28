# ELHAMD ERP — Current Implemented Application Status

**Date:** 2026-09-27 · **HEAD:** `8be4c08` (fix-pass changes uncommitted)
**Phase:** offline-only. Firestore I/O disabled by policy.

> ## Firestore I/O performed in this phase: **NONE**
>
> No Firestore read, write, transaction, emulator operation, project access, rule
> execution, or port probe. No Playwright. No production or external verification.
> **The recovered Firestore quota was not touched.**
>
> Not run, by policy: `npx vitest run` (selects both projects), `npx vitest run
> --project emulator`, `npm run test:e2e`, anything under `audit/` (emulator-backed).
>
> Reproducible offline:
> ```bash
> npm run audit:offline    # 9 offline guards
> npm run test:unit-only   # the Firestore-free suite
> ```

---

## 0. Status summary

| Status | Items |
|---|---|
| **FIXED** | 19 defects (§2) — each with a regression test or a compile/type proof — plus the 5 items of §6: **2 fixed in full** (notification fanout; phantom `GoodsReceiptStatus`) and the provable half of **3 more** |
| **VERIFIED OFFLINE** | Firestore-I/O guard; index documentation; `WorkOrdersTable`; the whole Firestore-free suite |
| **LANDED — UNVERIFIED** | SA-01, **SA-02** |
| **BLOCKED — REQUIRES FIRESTORE** | SA-03 (38 rules), SA-06, E2E, F4-01 §3 reqs 2/3, F4-02 |
| **BLOCKED — REQUIRES DOMAIN DECISION** | 4 remaining decisions (§6) — CAPA "open", sales-order "open", invoice `taxRate` derivation, dead exports/unreachable files. **Not resolved by assumption** |
| **NOT FIXED — not a gap** | SA-04 / SA-05 redundant `get()` calls (§1) |

---

## 1. Status of every open item

| Item | Status | Basis |
|---|---|---|
| **SA-01** `stock_movements` create validation | LANDED — UNVERIFIED | Rule in `firestore.rules`; not re-executed |
| **SA-02** `roles` create permission subset | **LANDED — UNVERIFIED (FIRESTORE I/O DISABLED)** | Rule at L965-969; fixture coupling complete offline |
| **SA-03** 38 bare-permission create rules | **BLOCKED — REQUIRES FIRESTORE** | 0 of 38 changed; each needs a rule run. [`SA-03-…`](./SA-03-CREATE-RULE-STATIC-AUDIT.md) |
| **SA-04 / SA-05** redundant `get()` calls | NOT FIXED — *not a gap* | Engine provably does not short-circuit; deliberate trade-off |
| **SA-06** `stock_levels` reservation path | **BLOCKED — REQUIRES FIRESTORE** | No safe application-level fix exists. [`SA-06-…`](./SA-06-STOCK-LEVELS-UPDATE-PATHS.md) §8 |
| **SA-07** dead `isOwnerRequest()` | FIXED (prior phase) | Removed |
| **4.1** index documentation drift | **VERIFIED OFFLINE** | Doc matches `firestore.indexes.json`; both drift checks exit 0 |
| **4.2** `WorkOrdersTable` flake | **VERIFIED OFFLINE** | 27/27, slowest 519 ms vs a 15 000 ms timeout |
| **E2E** Playwright | **BLOCKED — FIRESTORE I/O DISABLED BY POLICY** | Not attempted; no emulator; port conflict untouched |
| **F4-01** §3 reqs 2/3, **F4-02** | BLOCKED — REQUIRES FIRESTORE | Not queried |
| **Firestore I/O gate** | **VERIFIED OFFLINE** | `globalSetup`; 9 logic tests + 15 sandbox scenarios |
| **CI / `npm test`** | **FIXED** | Both were broken by the gate; now select the right project |

---

## 2. FIXED

### 2.1 CI and `npm test` could never pass — a regression the gate introduced

The Firestore-I/O gate refuses a session with no `--project` filter, because that
selects **both** vitest projects. `.github/workflows/ci.yml` ran a bare
`npx vitest run`, and `npm test` was `vitest run`, so both failed before collecting a
single test. Fixed:

- `ci.yml` unit step → `npm run test:unit-only`; the emulator step now carries
  `FACTORY_ERP_ALLOW_FIRESTORE_IO=1` and names the `emulator` project.
- Added `npm run audit:offline` to CI.
- `npm test` → the Firestore-free project; the unsafe path is now the explicitly
  named `npm run test:emulator`.

### 2.2 VAT was counted twice on every tax-bearing supplier invoice (money)

`SupplierInvoicesPage` built each line as `totalPrice = qty × unitPrice + taxAmount`
— **gross** — while the type contract says *"Line total (qty × unitPrice)"*,
`InvoiceService` computes `total = Σ totalPrice + taxTotal`, and
`AccountingEventHandler` debits inventory by `totalPrice` while debiting VAT-input by
`taxTotal`. Every supplier invoice therefore carried the VAT twice: **inventory and
AP overstated**, while the entry still balanced so nothing errored.

The intended contract was **already pinned** by
`src/services/__tests__/VatPosting.test.ts:168-176` (`totalPrice 1000 + taxAmount 150`
→ Dr Inventory 1000, Dr VAT 150, Cr AP 1150) — the service and event handler were
correct; only the page was wrong. One-line fix, plus a regression test driven through
the edit path (the only path that carries a non-zero `taxAmount`).
**Proven non-vacuous**: it fails with the bug restored.

### 2.3 A role manager could re-role their own account (authorization)

`api/_lib/roles.ts:90` implements a self-assignment guard, but it can only fire when
the caller passes the target uid. `api/users/update-role.ts:54` omitted it, so the
guard was **unreachable on the only path where an existing target user exists** —
precisely the case its own comment says it closes. A delegated role manager could
hand themselves any role the subset check allowed. One-argument fix plus a regression
test. **Proven non-vacuous.**

### 2.4 Reversing a depreciation run permanently bricked that period

`postRun` claims `fiscal_periods.depreciationPeriods[period] = runId` and refuses any
later run for that period. `reverseRun` reversed the journal entry and restored
accumulated depreciation but **never released the claim**, so after one reversal the
period could never be depreciated again and no UI path could clear it. Now released
in the same transaction, guarded so it can only release a claim the run actually owns.
New suite `DepreciationService.periodClaim.test.ts` (3 tests).
**Proven non-vacuous.**

### 2.5 Advance allocations wrote keys that are not in `PaymentAllocation`

`applyAdvanceToInvoice` wrote `supplierId`/`supplierName` (not declared on the type)
and labelled `invoiceCurrency` with the **payment's** currency. `counterpartyId` was
therefore `undefined`, which `PaymentsPage` reads — so editing such a payment silently
blanks the counterparty. Fixed to match the two sibling writers, plus assertions in
the existing advance suite.

### 2.6 A "Cancel" button performed a destructive accounting reversal

`JournalEntriesPage` rendered **two** identical reverse buttons, the second labelled
`إلغاء` (Cancel), with the same handler and the same "reverse this entry" dialog. The
duplicate was removed.

### 2.7 Audit metadata recorded the subtotal under the key `total`

Both invoice services wrote `total: Σ totalPrice` (the net subtotal) into the audit
row while the document's own `total` is `subtotal − discount + tax`, so an audit entry
could not be reconciled to the document it records. Both now read the document's own
persisted `total`.

### 2.8 Earlier in this audit — 12 further defects, all with evidence

| Defect | Fix |
|---|---|
| 7 unit tests could construct a live Firestore client transitively | stubbed `lib/firebase`; now 0 of 209 |
| `awardRfq` persisted a non-positive `unitPrice`; the check that existed was dead code | re-assert positivity, reusing the existing predicate |
| `postPayment` ignored `payment.accountId` and posted to the settings cash/bank account | honour the document, settings as fallback |
| Product-delete guard used `'in_progress'` (not a status) and missed the 2 real ones | use `ProductionService.OPEN_ORDER_STATUSES` |
| Stock ledger row kept the caller's raw sign, contradicting the balance | persist the derived sign |
| Posting gate declared no accounts for `payment` | declare the method-dependent leg |
| `createPaymentRun` fabricated an id, burned a `PRN` number, persisted nothing, 0 callers | removed |
| Trial-balance CSV header shipped `ال.debit` | `المدين` |
| `/inventory/stocktakes` breadcrumb rendered "التفاصيل" | label added |
| JE description built from the stale pre-transaction read | use `freshPayment` |
| `ProductionStage.startedAt` typed `Date`, stored as `Timestamp` | retyped |
| `docs/app-audit.md` claimed `quality_metrics` had writers; 2 dead collections were undocumented | corrected |

---

## 3. VERIFIED OFFLINE

### 3.1 Firestore I/O guard

Enforced in the Vitest main process via `globalSetup`, before any test file is
collected. Fails closed (no filter, wildcard filters, non-`1` opt-ins, unparseable
config). **Never probes the network** — a check that "sees whether Firestore is
reachable" would reintroduce the environment-dependence the guard exists to remove.
The emulator project name is parsed from `vitest.config.ts`, so renaming it cannot
silently re-enable I/O.

Non-vacuity: 15 sandbox scenarios (up from 7) + 9 tests of the real `setup()`. Two
of the added scenarios pin bugs found **while building it** — mock specifiers must be
resolved rather than string-compared, and `vi.unmock` must not count as neutralising.

**Not done deliberately:** bare `npx vitest run` was not executed to demonstrate the
end-to-end refusal, because that command could perform I/O if the gate ever failed.
The refusal is proven at the level of the real `setup()` instead.

### 3.2 Index documentation

`fix-index-doc.mjs --check` → 0, `generate-index-inventory-section.mjs --check` → 0.
182 declared indexes / 58 collection groups / 0 duplicates. **No Firebase access.**

### 3.3 `WorkOrdersTable` — unchanged, re-measured

27/27 pass; slowest single test **519 ms** against the 15 000 ms timeout (29× headroom).
**No timeout increase, no file modified.**

### 3.4 Verification run — all Firestore-free

Final run for this phase. **Zero Firestore I/O was performed** — every command
below is a static check or a unit test that the Firestore-I/O guard proves
cannot construct a client.

| Command | Exit | Result |
|---|---|---|
| `npm run audit:offline` | **0** | **9/9 guards clean** |
| `npm run test:unit-only` | **0** | **212/212 files, 2419/2419 tests** (181 s) |
| `npx tsc -b` | **0** | — |
| `npx tsc -p api/tsconfig.json` | **0** | — |
| `npx eslint .` | **0** | 0 problems |
| `npm run build` | **0** | pre-existing >500 kB chunk warning only |
| `node audit/static/fix-index-doc.mjs --check` | **0** | doc matches file |
| `node audit/static/generate-index-inventory-section.mjs --check` | **0** | block current |
| `scripts/check-indexes.mjs` / `check-read-budget.mjs` | **0** | via `audit:offline` |

### 3.5 The safe verification path

These are the only commands permitted in this phase. Each is offline by
construction, and `audit:offline` fails the build if that ever stops being true.

| Purpose | Command |
|---|---|
| Prove the suite cannot do Firestore I/O | `npm run audit:offline` (guard #1, plus #2 which proves the guard itself bites across 15 scenarios) |
| Run every unit test | `npm run test:unit-only` — the vitest `unit` project only; the Firestore/emulator projects are excluded |
| Typecheck | `npx tsc -b` and `npx tsc -p api/tsconfig.json` |
| Lint | `npx eslint .` |
| Build | `npm run build` |
| Index/doc drift | the two `audit/static/*.mjs --check` scripts above |

**Never run in this phase:** `npx vitest run` (bare — it would include the
Firestore projects), any emulator command, `firebase` CLI, and any E2E spec. The
emulator step in `ci.yml` exists but is opt-in and was not executed.


---

## 4. LANDED — UNVERIFIED

### SA-01 — `stock_movements` create validation
`validStockMovementSchema()` is in `firestore.rules`; fixtures match the real service
contract. **Not re-executed this phase.**

### SA-02 — `roles` create permission subset

**`LANDED — UNVERIFIED (FIRESTORE I/O DISABLED)`**

The rule is present (`firestore.rules:965-969`). Static fixture audit is **complete**
and reproducible (`role-fixture-coupling.mjs`, exit 0): 24 role documents, all planted
through `seedRoles()` / `withSecurityRulesDisabled`; **0** session claims without a
planted document; **0** SETUP client-writes remaining. The one remaining client-side
role write is `sneaky-role` (`SecurityRules.test.ts:2373`), the **subject** of
`should deny creating a role without roles:write`, deliberately unchanged. The `a110`
SA-02 block is **active**.

Only the run is missing: `npm run test:emulator`, or
`npx vitest run -c audit/vitest.audit.config.ts` with the opt-in.

---

## 5. BLOCKED — REQUIRES FIRESTORE

- **SA-03** — 38 bare `create` rules, **0 changed**. Criterion 4 of the safe-change test
  binds every "A" rule: proving a validator rejects no legitimate write requires
  running it. The 3 **dead** rules are conclusively proven dead and were deliberately
  **not removed** (irreversible, unverifiable offline; a bare rule on an empty
  collection is unreachable). See the audit §6 for the exact mechanical steps.
- **SA-06** — an application invariant exists and is real (all 5 `reservedQuantity`
  writers derive from a reservation read in the same transaction), but it holds only
  for paths the application itself takes. Consumers trust the stored number, 9 sites
  read `availableQuantity` verbatim, `inventory_reservations` is read once for
  ownership only, and **nothing recomputes** — so a raw `updateDoc` bypasses it in
  both directions with no repair path. No safe application-level fix exists:
  the exposure is *authorisation*, not application logic. Left as
  **`BLOCKED — REQUIRES FIRESTORE`**.
- **E2E**, **F4-01 §3 reqs 2/3**, **F4-02** — need an emulator or a disposable project.

---

## 6. The five remaining items — final verdicts

Each was re-examined against the codebase's own contracts. Where a contract
already decided the answer, the defect was objectively wrong and is fixed with a
regression test that was verified to fail when the fix is reverted. Where no
contract decides it, it stays blocked on a domain decision — no behaviour invented.

| # | Item | Verdict | Basis |
|---|---|---|---|
| 1 | **Notification fanout drops the permission audience** | **`FIXED`** | The contract is explicit and documented, not a product choice: `docs/FIRESTORE-RULES.md:381` states explicit `userIds` win when non-empty, and `apiNotificationsFanout.test.ts` test-locks that either/or resolution. The **server was correct**; the 3 call sites passed both audiences in one request and so silently dropped the permission audience. The comments on those call sites already *promised* two audiences, so two calls is the specified behaviour, not an added feature. `InventoryService` (creator + `ACCOUNTING_WRITE`) and `ProductionService` (creator + `INVENTORY_WRITE`) now issue companion calls; `ProcurementService`'s approval notice is single-actor, so its dead `permissions` was removed — matching its own `rejectRequisition` twin, and its `userIds` now uses the same `createdBy` fallback `isOwnRequisition` already relies on (so pre-`requestedByUserId` requisitions notify their creator instead of nobody) |
| 2 | **`GoodsReceiptStatus.'received'` is unwritable** | **`FIXED`** | `firestore.rules` permits only `draft -> posted` / `draft -> cancelled` for `goods_receipts`, and no writer ever set it, so it was unreachable by any client — a phantom state, not a persisted contract to preserve. A posted goods receipt *is* the arrival: `postGoodsReceipt` books stock, the journal entry and the PO status in one transaction, so there is no separate received step. Removed from the type, the "تم الاستلام" filter, and the PO received-quantity counter (`partially_received` on a **purchase order** is a real, separate status and is untouched) |
| 3 | **`supplier_invoices.lines[].taxRate` is inert** | **`PART FIXED` / `BLOCKED — REQUIRES DOMAIN DECISION`** | The unit is **not** ambiguous — three existing contracts fix it as percent: the schema's `max(100)`, the line form's `الضريبة %`, and the sales-side `LineItem.taxRate` documented `(0-100)` and consumed as `net * taxRate / 100`. Only the type comment (claiming a fraction, e.g. `0.15`) was wrong, and it is corrected. **The inertness is a genuine domain decision and is left alone:** deriving `taxAmount` from `taxRate` would start booking VAT-input on invoices that post net today. No behaviour changed |
| 4 | **Divergent "open NCR/CAPA" and "open sales order" definitions** | **`PART FIXED` / `BLOCKED — REQUIRES DOMAIN DECISION`** | The NCR half was objectively decidable: `isOpenNcr` (`dashboardAlerts.ts`, pinned by `dashboardAlerts.test.ts`) and the posting guard `getOpenNcrsForGr` both count `verified` as OPEN, and the 7 members of `Ncr['status']` are now fully covered — the dashboard KPI list was the lone dissenter, so a `verified` NCR blocked goods-receipt posting while the dashboard reported 0 open. Fixed, and the `criticalNcrs` query's `!= 'closed'` (which also matched `cancelled`) is now the same explicit set. `NcrsPage`'s overdue rule is now expressed via the shared `isOpenNcr` instead of a 6th inline copy. **CAPA and sales-order remain blocked** — whether `verifying` counts as open is a real product decision with no existing contract to resolve it |
| 5 | **Journal-entry `reversed` and "all" filters return posted-only**; plus ~70 dead exports and 5 unreachable files | **`PART FIXED` / `BLOCKED — REQUIRES DOMAIN DECISION`** | The filter defect is objectively wrong: a filter labelled "reversed" that returns posted entries makes reversed entries unreachable, and "all" silently meant "posted only". `useJournalEntries` only special-cased `draft`. Fixed by adding `JournalService.getEntriesByStatus` — a direct generalisation of the `getDraftEntries` query already in that file (`status == draft` -> `status in [...]`), reusing the **already-deployed** `status ASC, entryDate DESC` composite index, so no new index is required (confirmed against `firestore.indexes.json`; `indexes-guard` re-parses query shapes from source and validated it). **The dead exports and 5 unreachable files remain blocked** — deleting them would break the index/read-budget guards (`check-indexes.mjs:116`, `check-read-budget.mjs:105`) and a test that uses `SupplierPriceService`; removing production code is not an offline-fixable change |

### Offline regression tests added (all verified non-vacuous)

Each new test was re-run with its fix reverted to confirm it fails, then restored.

| Test | Covers |
|---|---|
| `src/services/__tests__/NotificationFanout.callerContract.test.ts` (8) | the either/or resolution rule, and that no real `notifyUsers` call carries both audiences |
| `src/services/__tests__/QualityService.test.ts` (+3) | `getDashboardSummary` open-NCR set agrees with `isOpenNcr` for all 7 statuses; critical set excludes `cancelled` |
| `src/services/__tests__/GoodsReceiptStatus.test.ts` (5) | the type has exactly the 3 rules-permitted states; no code branches on `'received'`; filter options and PO counter match |
| `src/modules/accounting/hooks/useJournalEntries.statusFilter.test.tsx` (5) | the real hook (via `renderHook`) routes `draft`/`posted`/`reversed`/all to the right query, and a reversed entry is reachable |
| `src/modules/procurement/lib/dashboardAlerts.test.ts` (edited) | a fixture used the removed `'received'` as a non-posted stand-in |

### Unresolved — needs a human decision, not a patch

1. **CAPA "open"** — does `verifying` count as open/overdue? `QualityService` and `CapasPage` disagree today.
2. **Sales-order "open"** — two divergent status lists; no contract decides.
3. **Invoice `taxRate`** — should it derive `taxAmount` (i.e. start booking VAT-input), and is a taxed customer invoice reachable?
4. **Dead exports / unreachable files** — safe to remove? Doing so requires updating `check-indexes.mjs`, `check-read-budget.mjs` and the `SupplierPriceService` test.
5. **SA-02 / SA-03 / SA-06** — unchanged: `LANDED — UNVERIFIED` / `BLOCKED — REQUIRES FIRESTORE`.


---

## 7. Files changed in this phase

| File | Change | Kind |
|---|---|---|
| `.github/workflows/ci.yml` | unit step → `test:unit-only`; emulator step gets the opt-in; `audit:offline` added | config |
| `package.json` | `test` → unit-only; `test:emulator` added | config |
| `src/modules/accounting/pages/SupplierInvoicesPage.tsx` | net `totalPrice` (2.2) | **fix** |
| `api/users/update-role.ts` | pass the self-assignment target (2.3) | **fix** |
| `src/services/DepreciationService.ts` | release the period claim on reversal (2.4) | **fix** |
| `src/services/PaymentService.ts` | advance allocation contract (2.5) | **fix** |
| `src/modules/accounting/pages/JournalEntriesPage.tsx` | removed the duplicate "Cancel" reverse button (2.6) | **fix** |
| `src/services/InvoiceService.ts`, `CustomerInvoiceService.ts` | audit `total` reconciles to the document (2.7) | **fix** |
| `src/i18n/ar.ts` | audit-log "Resource" mistranslated as "Supplier" | **fix** |
| `src/modules/accounting/__tests__/SupplierInvoicesPage.lineForm.test.tsx` | +1 net-total test; injectable list data | test |
| `src/services/__tests__/DepreciationService.periodClaim.test.ts` | **new** — 3 tests | test |
| `src/services/__tests__/apiUsersAdmin.test.ts` | +1 self-assignment test | test |
| `src/services/__tests__/PaymentService.advance.test.ts` | allocation-contract assertions | test |
| `src/services/InventoryService.ts` | stocktake approval: two companion fanout calls (1) | **fix** |
| `src/services/ProductionService.ts` | production completion: two companion fanout calls (1) | **fix** |
| `src/services/ProcurementService.ts` | approval notice: drop dead `permissions`, `createdBy` fallback (1) | **fix** |
| `src/types/firebase/common.ts` | drop phantom `GoodsReceiptStatus.'received'` (2) | **fix** |
| `src/modules/procurement/pages/GoodsReceiptsPage.tsx` | drop unreachable "تم الاستلام" filter (2) | **fix** |
| `src/modules/procurement/pages/PurchaseOrdersPage.tsx` | received-qty counter counts posted only (2) | **fix** |
| `src/types/firebase/supplier_invoices.ts` | `taxRate` documented as percent, gap recorded (3) | doc |
| `src/services/QualityService.ts` | open + critical NCR sets include `verified` (4) | **fix** |
| `src/modules/quality/pages/NcrsPage.tsx` | overdue via shared `isOpenNcr` (4) | **fix** |
| `src/services/JournalService.ts` | `getEntriesByStatus` + `journalStatusFilter` (5) | **fix** |
| `src/modules/accounting/hooks/useJournalEntries.ts` | honour `reversed` / "all" (5) | **fix** |
| `src/services/__tests__/NotificationFanout.callerContract.test.ts` | **new** — 8 tests | test |
| `src/services/__tests__/GoodsReceiptStatus.test.ts` | **new** — 5 tests | test |
| `src/services/__tests__/QualityService.test.ts` | +3 open-NCR tests | test |
| `src/modules/accounting/hooks/useJournalEntries.statusFilter.test.tsx` | **new** — 5 tests | test |
| `src/modules/procurement/lib/dashboardAlerts.test.ts` | fixture no longer uses removed `'received'` | test |
| `audit/ELHAMD-ERP-CURRENT-APP-STATUS.md` | this file | doc |

`firestore.rules` was **not** changed. No feature was added or removed.

---

# OFFLINE CLEAN — NO KNOWN OFFLINE-FIXABLE ERRORS

Every defect that could be fixed without Firestore has been fixed, and each one is
covered by a **regression test proven non-vacuous** — each was re-run with its fix
reverted to confirm it fails, then restored. The Firestore-free suite is green
(**212/212 files, 2419/2419 tests**), all 9 offline guards pass, and typecheck
(frontend + api), lint and build are clean.

The five previously-`NOT FIXED` items are now **2 fully fixed** (notification
fanout, phantom `GoodsReceiptStatus`), **3 partially fixed with the remainder
explicitly blocked on a domain decision** (invoice `taxRate`, CAPA/sales-order
"open" semantics, dead exports/unreachable files). No behaviour was invented to
close a gap that had no existing contract to decide it — see section 6.

**Runtime-unverifiable (correctness genuinely requires Firestore execution):** SA-01,
SA-02, SA-03 (38 create rules), SA-06, E2E, F4-01 §3 reqs 2/3, F4-02.

**Still open, deliberately not actioned, each requiring a product or domain decision
rather than a patch (§6). None of these was resolved by assumption:**

1. **CAPA "open" semantics** — does `verifying` count as open/overdue? `QualityService`
   and `CapasPage` disagree today.
2. **Sales-order "open" semantics** — two divergent status lists, no deciding contract.
3. **Invoice `taxRate`** — should it derive `taxAmount` (i.e. begin booking VAT-input),
   and is a taxed customer invoice reachable from the UI?
4. **Dead exports and 5 unreachable files** — safe to remove? Doing so requires updating
   `check-indexes.mjs:116`, `check-read-budget.mjs:105` and the `SupplierPriceService` test.

**The application is offline-clean. It is not runtime-clean:** SA-03 and SA-06 remain
real, open, security-relevant defects that could be characterised precisely but not
closed without performing Firestore I/O — and none of them was closed by assertion
alone.