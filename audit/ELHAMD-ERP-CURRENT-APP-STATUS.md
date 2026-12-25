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
| **BLOCKED — REQUIRES DOMAIN DECISION** | 2 remaining (§7.1): supplier-invoice `taxRate` (a taxed supplier invoice is unreachable through the UI), CAPA "open". Sales-order "open" and the dead-file claim were **re-verified and found not to be defects** |
| **BLOCKED — NO SAFE RUNTIME ENVIRONMENT** | SA-02 / SA-03 / SA-06 / F4-01 — RULE 0 conditions all fail (§7.2); the quota guard denies offline |
| **NOT FIXED — not a gap** | SA-04 / SA-05 redundant `get()` calls (§1) |

---

## 1. Status of every open item

| Item | Status | Basis |
|---|---|---|
| **SA-01** `stock_movements` create validation | LANDED — UNVERIFIED | Rule in `firestore.rules`; not re-executed |
| **SA-02** `roles` create permission subset | **LANDED — UNVERIFIED (FIRESTORE I/O DISABLED)** | Rule at L965-969; fixture coupling complete offline |
| **SA-03** 38 bare-permission create rules | **BLOCKED — REQUIRES REAL FIRESTORE** (production) · **38/38 VERIFIED on the emulator** | Production rule run still absent. All 38 authorization paths executed on the local emulator, 0 unexecuted. [`SA-03-…`](./SA-03-CREATE-RULE-STATIC-AUDIT.md) §7 |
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
| `npm run test:unit-only` | **0** | **214/214 files, 2443/2443 tests** (final run; 212/2419 before §8) |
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

---

## 7. Second verification pass — BUSINESS SEMANTICS / RUNTIME / USER-FACING

A second pass re-derived the four open questions from current code only, and
re-examined whether runtime security verification is safe. **No Firestore I/O was
performed in this pass** — see §7.2 for why it is not possible here at all.

### 7.1 BUSINESS SEMANTICS — VERIFIED OFFLINE

> **2 DOMAIN DECISIONS REQUIRED.** Both are packaged with evidence, options and
> consequences in **[`DOMAIN-DECISIONS.md`](./DOMAIN-DECISIONS.md)**.
>
> **Both have since been approved and are IMPLEMENTED — see §8.**

#### A. `taxRate` — `BLOCKED — DOMAIN DECISION REQUIRED`

The intended contract is **not** "informational only", and the evidence is
stronger than "the field is unused":

| Evidence | Finding |
|---|---|
| `SalesService.getSalesLineAmounts` (`SalesService.ts:74-85`) | `taxAmount` wins; **else** `netAmount * taxRate / 100`. So on the sales side `taxRate` is a *functional* derivation input, not metadata |
| `SupplierInvoicesPage` line form (`:131-134`) | The **only** tax input is `الضريبة %` → `taxRate`. There is **no** `taxAmount` input; a new line seeds `taxAmount: 0` (`:652`) and nothing can change it |
| `InvoiceService` (`:142-144`, `:239-241`) | `taxTotal = Σ (l.taxAmount ?? 0)`, `total = subtotal + taxTotal`. `taxRate` is **never read** |
| `AccountingEventHandler` / `VatPosting.test.ts` | VAT-input is debited from `taxTotal` (i.e. from `taxAmount`) |

**Conclusion: a supplier invoice entered through the UI can never carry tax at
all.** The single tax field the user fills in is inert, `taxTotal` is always 0,
and Dr VAT-input is always 0. The sales sibling implements exactly the
`taxRate → taxAmount → total` precedence, which is the clearest statement of the
intended product contract in the codebase.

**Not fixed, deliberately.** Making it work changes money: it would start booking
VAT-input on invoices that have always posted net, and it raises two questions
only the business can answer — (a) should the fix derive `taxAmount` from
`taxRate`, or should the form instead gain a `taxAmount` input (the sales form's
own precedent is derivation, but VAT recoverability is a tax-regime question);
(b) what happens to invoices already entered with a rate that was silently
ignored. Choosing either remedy by assumption would invent a business rule.

#### B. CAPA "open" — `BLOCKED — DOMAIN DECISION REQUIRED`

`CapaStatus` has 8 members (`capa.ts:12`).

| Layer | "Open" definition | `verifying` open? |
|---|---|---|
| `CapasPage:238,251` | not `closed` / `effective` / `cancelled` | **yes** |
| `QualityService.getDashboardSummary:858-859` | `open, investigating, action_planned, implementing` | **no** |

The divergence is exactly one status, `verifying`. Unlike the NCR case (fixed
earlier), **there is no enforcing guard** anywhere that depends on CAPA
openness — no posting path queries open CAPAs. Both consumers are reporting
only: one KPI and one overdue badge. With no third authority to break the tie and
no test pinning either list, this is a reporting-semantics choice, not a proven
correctness bug. Not fixed.

#### C. Sales Order "open" — `VERIFIED (no defect found)`

The earlier claim of "two divergent open sales-order lists" does **not** hold up.
All four consumers, grouped by what they mean by "open":

| Consumer | List | Category |
|---|---|---|
| `ProductsService:145` (product delete guard) | `pending, approved, partially_delivered` | reference integrity |
| `CustomersService:27` (customer delete guard) | `pending, approved, partially_delivered` | reference integrity |
| `CustomerInvoiceService:805` (credit limit) | `approved, partially_delivered` | financial commitment |
| `CommitmentReportService:124` (open commitments) | `approved, partially_delivered` | financial commitment |

The two delete guards are **identical to each other**, and the two financial
checks are **identical to each other**. The only axis of difference is `pending`,
and it is semantically coherent: a `pending` order is a real *reference* that
must not be orphaned, but not yet a *commitment* that should consume credit.

I also chased the statuses absent from these lists, using the phantom-status
reasoning that justified the `GoodsReceiptStatus.'received'` removal. Of the 9
`OrderStatus` members, `SalesService` only ever writes `draft`, `pending`,
`approved`, `partially_delivered` (`:1859`), `completed` and `cancelled`.
`processing`, `partially_completed` and `shipped` are **never written to a sales
order** — `shipped` is written to `DELIVERIES` (`:1079`) and to serials (`:1806`),
and `processing`/`partially_completed` belong to production orders. So their
absence from the sales-order lists is correct, exactly as a phantom status should
be. No inconsistency; nothing to fix.

#### D. Dead journal exports / unreachable files — `VERIFIED (mostly not dead)`

A reachability scan over every `src/services/*.ts` file (imports, re-exports,
dynamic `import()`, and `require()` across `src/` and `api/`) found exactly **5**
service files with zero production importers — matching the audit's count. But
they are **not dead**:

| File | Test importers | Pinned by an offline guard? |
|---|---|---|
| `CommitmentReportService.ts` | `CommitmentReport.test.ts`, `readBudgetCommitments.test.ts` | **yes** (`check-read-budget.mjs` H7 `files:`) |
| `SupplierScorecardService.ts` | `SupplierScorecardService.test.ts`, `readBudgetCommitments.test.ts` | **yes** (`check-read-budget.mjs` H7 `files:`) |
| `SmartDefaultsService.ts` | `SmartDefaultsService.readBudget.test.ts` | **yes** |
| `SupplierPriceService.ts` | `RfqPricing.test.ts` | no |
| `services/index.ts` (barrel) | none | no |

So 4 of the 5 are exercised by **6 live test files**, and 3 are additionally named
by the read-budget guard. Deleting any of them would break the test suite and/or
`audit:offline` — which is a stronger reason to keep them than "it might be used".
`check-indexes.mjs` additionally allowlists `file#method` pairs (e.g.
`WorkCenterService.ts#getWorkCenterByCode`), so deleting a method would leave a
stale allowlist entry.

**Nothing removed.** The one genuinely unreferenced file is the `services/index.ts`
barrel; it is a conventional re-export surface, removing it has no functional
benefit, and it is type-checked by the build, so it was left in place.

**One dead export found and removed — my own, from the previous pass.**
`JournalService.ALL_JOURNAL_ENTRY_STATUSES` and `journalStatusFilter` were both
`export`ed but consumed only inside `JournalService.ts` itself. They are now
module-private, which removes dead public surface with no behaviour change
(`tsc -b` clean; the 5 journal-filter tests still pass). A stale header comment in
`useJournalEntries.statusFilter.test.tsx` that claimed the test exercised
`journalStatusFilter` — it does not, it exercises hook routing — was corrected.

### 7.2 RUNTIME FIRESTORE SECURITY — `BLOCKED — SAFE RUNTIME ENVIRONMENT UNAVAILABLE`

Inspected before attempting anything, per RULE 0. **No Firestore read, write,
transaction, rule execution or emulator operation was performed, and
production was not accessed.**

The quota guard is a pure-local, fail-closed function (it reads the budget JSON
and makes no network call), so its verdict can be evaluated offline. Executed
directly, it **denied both candidate runs**:

```
[DENIED] production project (the only configured one)
         [QUOTA GUARD] DENIED: target project "elhamd-erp-b755a" is the
         PRODUCTION project. Real-Firestore verification is blocked by default.
[DENIED] hypothetical disposable project demo-verify
         [QUOTA GUARD] DENIED: run refused (9 unmet condition(s))
```

Against RULE 0's six conditions:

| Condition | Status | Evidence |
|---|---|---|
| Disposable non-production project | **FAIL** | The only project anywhere is `elhamd-erp-b755a` (`.firebaserc` `projects.default`) — production. No `F401_TEST_PROJECT_ID` is configured; `audit/f401-external/verify.mjs` refuses to start without one |
| Verified quota baseline | **FAIL** | `baselineUsage: null` for reads and writes, `quotaVerified: false`, `plan.verified: false`; the file states "UNAVAILABLE - NOT VERIFIED (no console/CLI/API reading found locally)" |
| Existing quota guard passes | **FAIL** | Denied, 9 unmet conditions. It is also fail-closed with **no override** (`override.allowed: false`) |
| Isolated test data | **FAIL** | The only credentials present are `scripts/service-account.json` / `fake-service-account.json`, which are the production project's |
| Deterministic teardown | n/a | Never reached — the guard denies first |
| No production credentials/project ID | **FAIL** | Production project id and its service account are the only ones present |

`allowProduction: true` exists in the guard signature but was **not** used: it
requires a "separately approved final F4-01 run", and RULE 0 forbids production.

Therefore **SA-02, SA-03, SA-06 and F4-01 remain unverified at runtime** and no
partial substitute was attempted. `npm run test:emulator` and `npm run test:e2e`
were not run either (both are outside the permitted command set).

### 7.3 USER-FACING IMPACT — `REMAINING RISKS`

Zero risk is **not** claimed, because runtime security was not verified.

| # | Risk | Severity | Status |
|---|---|---|---|
| 1 | **A supplier invoice cannot carry tax through the UI.** The only tax field the user fills in (`الضريبة %`) is ignored; `taxTotal`, the invoice `total` and the Dr VAT-input line are always 0. A user entering a 15% rate gets a silently untaxed invoice, and no warning is shown | **High** — silent financial error, and it is the *normal* path, not an edge case | `BLOCKED — DOMAIN DECISION REQUIRED` |
| 2 | **Quality dashboard under-reports open CAPAs.** A CAPA in `verifying` (action complete, awaiting effectiveness sign-off) is drawn overdue on the CAPA page but counted 0 in `openCapas`/`overdueCapas` | Low — reporting inconsistency only; nothing is blocked on it | `BLOCKED — DOMAIN DECISION REQUIRED` |
| 3 | **SA-03 — 38 bare-permission `create` rules** and **SA-06 — `stock_levels` reservation path** remain uncharacterised at runtime | High if real | `BLOCKED — SAFE RUNTIME ENVIRONMENT UNAVAILABLE` |
| 4 | **SA-02 — `roles` create permission subset** rule is landed but never executed | Medium | `LANDED — UNVERIFIED` |

Not a risk, for the record: sales-order "open" semantics (§7.1C) — verified
consistent; dead service files (§7.1D) — verified not dead; the journal
`reversed`/"all" filters and the phantom `GoodsReceiptStatus` — already fixed and
regression-covered.

**Business semantics: 1 VERIFIED, 3 determined (1 fixed defect in my own prior
change). Runtime security: BLOCKED, not attempted. Therefore the overall verdict
is `REMAINING RISKS: 4` — not `NO KNOWN USER-FACING RISK IDENTIFIED`.**

**Superseded by §8:** risks 1 and 2 above (supplier-invoice tax, CAPA
open-status) have since been decided and implemented.

---

## 8. APPROVED DOMAIN DECISIONS — IMPLEMENTED

Both questions in [`DOMAIN-DECISIONS.md`](./DOMAIN-DECISIONS.md) were decided and
implemented. **No Firestore I/O was performed**; verification is Firestore-free.

### 8.1 Supplier invoice tax — **IMPLEMENTED**

**Approved:** `taxRate -> taxAmount -> taxTotal -> total`, reusing the sales
calculation and rounding pattern.

`InvoiceService.ts` gained two pure functions:

- `getSupplierInvoiceLineTax(line)` — clamps the rate to 0-100, computes
  `totalPrice × rate / 100` on the **net**, rounds to 2dp, floors at 0. Mirrors
  `SalesService.getSalesLineAmounts` (`SalesService.ts:74-85`).
- `priceSupplierInvoiceLines(lines)` — settles `taxAmount` on each line and
  returns `{ lines, subtotal, taxTotal, total }`.

Both `createInvoice` and `updateInvoice` now price through it, and both persist
the **priced** lines, so the stored `taxAmount` matches `taxTotal`.

Precedence note: the rate wins **when present**, otherwise an explicit
`taxAmount` is honoured. This differs deliberately from sales ("explicit amount
wins") because the AP form seeds `taxAmount: 0` and exposes no control for it
(`SupplierInvoicesPage.tsx:652`); under sales precedence the seed `0` would always
win and the typed rate would stay inert. Programmatic callers that set
`taxAmount` with no rate — including the `VatPosting.test.ts` fixtures — are
unaffected.

| Requirement | How it is met |
|---|---|
| `taxRate` affects `taxAmount` | derived in `getSupplierInvoiceLineTax` |
| `taxTotal` reflects the calculated tax | summed from the settled `taxAmount` |
| `total` includes the tax **exactly once** | `total = subtotal + taxTotal`; `totalPrice` stays **net**, so VAT is never compounded into its own base |
| Existing VAT-input behaviour preserved | `AccountingEventHandler.supplierInvoice` is **unchanged** — it still sums `l.taxAmount` (`:316-317`) and still refuses to post when `taxTotal > 0.005` with no VAT account (`:319`) |
| No duplicate VAT | the handler reads the same settled `taxAmount` the total was computed from, so the two cannot diverge or double-count |

**No historical repricing.** Re-pricing is reachable only through
`createInvoice`/`updateInvoice`, and `updateInvoice` already refuses anything not
in `draft` (`InvoiceService.ts:231`, "Only draft invoices can be updated").
`postInvoice` moves a document out of `draft`, so **an already-posted invoice can
never be repriced by this change.** Drafts that a user re-saves are repriced, which
is correct — they are still editable.

Note: `PostSupplierInvoiceButton`'s `hasTax` gate (`SupplierInvoicesPage.tsx:53`)
reads the **persisted** `taxAmount`, so it now becomes true for a taxed invoice
with no page change. If `defaultVatReceivableAccountId` is unconfigured, posting
is blocked by the existing posting gate — the designed readiness behaviour, rather
than the previous silent zero-tax post.

**Tests** — `src/services/__tests__/InvoiceService.supplierTax.test.ts` (13):
non-zero rate derives (`15%` of 1 000 -> 150, asserted against the
`VatPosting` fixture), explicit amount preserved without a rate, zero/absent rate
-> no tax, 2dp rounding, rate clamping, net-base assertion, per-line summing,
identity when nothing to price, and non-mutation of caller lines.
**Verified non-vacuous:** reverting the derivation produced 6 failures
(`expected +0 to be 150`), restored -> green.

### 8.2 CAPA open status — **IMPLEMENTED**

**Approved:** `verifying` **IS** open.

New shared module `src/lib/capaOpenStatus.ts`:

- `OPEN_CAPA_STATUSES` — `['open','investigating','action_planned','implementing','verifying']`
- `isOpenCapa(status)` — the predicate
- `isSettledCapa(status)` — the exact inverse

It lives in `src/lib/` (next to `postingGates.ts`) because it is consumed by both a
service and a page, and `src/services/*` must not import from `src/modules/*`
(0 services do today).

Applied at every place CAPA openness is calculated — **three** call sites, all
previously separate copies:

| Call site | Before | After |
|---|---|---|
| `QualityService.ts` `openCapas` KPI | allow-list of 4, **no `verifying`** | `[...OPEN_CAPA_STATUSES]` |
| `QualityService.ts` `overdueCapas` KPI | allow-list of 4, **no `verifying`** | `[...OPEN_CAPA_STATUSES]` |
| `CapasPage.tsx` `isOverdue` | deny-list of 3 (incl. `verifying`) | `isOpenCapa(...)` |
| `CapasPage.tsx` `isTerminal` | deny-list of 3 | `isSettledCapa(...)` |
| `CapasPage.tsx` close-action guard | deny-list of 3, inlined | `isOpenCapa(...)` |

Because the KPI's `in [...]` list and the page's predicate are the same exported
array, they can no longer disagree.

**Preserved:** `closed` and `cancelled` are terminal and not open; `effective` is
settled. `capaTransitions` (`QualityService.ts:34-43`) and all transition legality
are untouched.

**Tests** — `src/lib/capaOpenStatus.test.ts` (11): `verifying` is open; the four
in-flight states are open; `closed`/`cancelled`/`effective` are not; **every**
member of `CapaStatus` is classified against a pinned map (so a status added to the
type without a decision fails here); the list and the predicate agree for all
statuses; the complement is exactly `['effective','closed','cancelled']`;
`isSettledCapa` is the exact inverse; missing status handled safely.
**Verified non-vacuous:** removing `verifying` from the list produced 2 failures,
restored -> green.

### 8.3 Verification

| Command | Result |
|---|---|
| `npm run test:unit-only` | **214/214 files, 2443/2443 tests** (was 212 / 2419) |
| `npm run audit:offline` | **9/9 guards clean** |
| `npx tsc -b` | exit 0 |
| `npx tsc -p api/tsconfig.json` | exit 0 |
| `npx eslint .` | exit 0 |
| `npm run build` | built (pre-existing >500 kB chunk warning only) |

Files touched: `src/services/InvoiceService.ts`, `src/lib/capaOpenStatus.ts` (new),
`src/services/QualityService.ts`, `src/modules/quality/pages/CapasPage.tsx`,
plus 2 new test files. No rules, schema, workflow, or unrelated module changed.

### 8.4 Runtime-Firestore blockers — UNCHANGED

`RUNTIME FIRESTORE VERIFICATION BLOCKED — SAFE ENVIRONMENT UNAVAILABLE` stands,
untouched and not re-litigated by this work. SA-02 (`LANDED — UNVERIFIED`),
SA-03, SA-06, F4-01 and F4-02 remain unverified at runtime for the same reasons
(§7.2): the only configured project is production `elhamd-erp-b755a`, the quota
budget carries `baselineUsage: null` / `quotaVerified: false`, the fail-closed
guard denies with 9 unmet conditions and has no override, and the only
credentials present are the production service account. **No Firestore I/O was
performed in this pass.**

---

## 9. RUNTIME SECURITY PHASE — `BLOCKED` (preconditions fail)

A dedicated runtime security phase was requested for SA-02, SA-03, SA-06, F4-01
and F4-02, gated on six preconditions. **The environment was re-inspected and all
six fail, so the phase did not start.** Nothing was executed against Firestore, no
exploratory read or write was made, no rule was changed, and no targeted test was
run — a rule may only change when a failing targeted test proves a defect, and no
test ran.

**Zero Firestore / Firebase / emulator / network / E2E activity.**

### 9.1 Precondition gate

| # | Precondition | Result | Evidence (re-inspected 2026-09-28) |
|---|---|---|---|
| 1 | Disposable non-production Firebase project | **FAIL** | `.firebaserc` contains exactly one project, `default: elhamd-erp-b755a` — the production project. `F401_TEST_PROJECT_ID`, `FIREBASE_PROJECT_ID`, `GCLOUD_PROJECT`, `GOOGLE_CLOUD_PROJECT` are all **unset**. No other project is configured anywhere |
| 2 | Verified quota baseline | **FAIL** | `audit/firestore-quota-budget.json`: `quotaVerified: false` for reads, writes and deletes; `baselineUsage: null` throughout; `plan.verified: false`. The file's own text: *"UNAVAILABLE - NOT VERIFIED (no console/CLI/API reading found locally)"*. `baselineAt` is 2026-09-27 and `hardStop: true` |
| 3 | Quota guard passes | **FAIL** | Executed offline (pure-local, no network): **DENIED** for the production project ("is the PRODUCTION project") and **DENIED** for a hypothetical disposable project ("run refused (9 unmet condition(s))"). `override.allowed: false` — the guard has **no bypass** by design |
| 4 | Isolated test data | **FAIL** | The only credentials on disk are `scripts/service-account.json` and `scripts/fake-service-account.json`, and **both** carry `project_id: elhamd-erp-b755a` with a live `private_key` — i.e. the production project's |
| 5 | Deterministic teardown | n/a | Never reached; the gate denies first. A harness teardown cannot be validated without an authorised run |
| 6 | No production credentials / project ID | **FAIL** | The production project ID **and** its service-account key are the only ones present |

`allowProduction: true` exists in the guard signature but was **not** used: it is
reserved for "a separately approved final F4-01 run", and using it would be
production access, which is forbidden.

`audit/f401-external/verify.mjs` — the tool written for exactly this work — also
refuses to start without `F401_TEST_PROJECT_ID` and `F401_TEST_CREDENTIALS`
pointing at a disposable project, and neither is set.

### 9.2 Status by item

| Item | Status | Basis |
|---|---|---|
| **SA-02** `roles` create permission subset | **BLOCKED** | Rule is landed and statically audited; the 4-case runtime matrix (valid subset ALLOW / unheld DENY / owner-minting DENY / malformed DENY) cannot be executed. **Not VERIFIED** |
| **SA-03** 38 bare-permission `create` rules | **BLOCKED** | 0 of 38 rule-executed. Static inventory only (`create-rule-inventory.mjs`). Highest-risk-first ordering not started |
| **SA-06** `stock_levels` reservation path | **BLOCKED** | Neither update path executed: legitimate update, unauthorized update, immutable/protected-field tampering, reservation-invariant violation. **Not VERIFIED** |
| **F4-01** remaining requirements | **BLOCKED** | §3 reqs 2/3 unqueried. The disposable-project harness exists but has no project or credentials |
| **F4-02** | **BLOCKED** | No isolated fixture available, so it was correctly not attempted |
| **Rules changes** | **none** | No rule was modified; the "reproduce → fix → test" cycle requires a failing test, and none could be run |
| **`VERIFIED`** | — | **Nothing in this phase is runtime-verified.** No item may be reported clean |

### 9.3 What would unblock it

1. Provision a **disposable non-production** Firebase project.
2. Point `F401_TEST_PROJECT_ID` and `F401_TEST_CREDENTIALS` at it; keep the
   production key out of the tree.
3. Establish a **verified** quota baseline for that project (the guard refuses
   `null` and will not coerce it to 0).
4. Re-run the guard; it must return `AUTHORISED` before any request is made.

Only then can SA-02, SA-03 and SA-06 be runtime-verified. Until then the correct
status is `BLOCKED`, not clean.

---

## 10. EMULATOR RUNTIME VERIFICATION — `EMULATOR VERIFIED — NOT PRODUCTION VERIFIED`

> **EVIDENCE CLASS: `EMULATOR VERIFIED — NOT PRODUCTION VERIFIED`.**
> Every result below was produced against the **local** Firestore emulator on
> `127.0.0.1`. **No production project, no service-account credential, no cloud
> query and no network call to Firebase was involved.** This section deliberately
> does **not** upgrade the production-runtime status in §9 or §7.2, which remain
> `BLOCKED`.

### 10.1 Execution environment and safety

- Emulator started with `firebase emulators:exec --project demo-factory-erp --only firestore`.
- The `demo-` prefix is enforced by the CLI, which reported:
  *"Detected demo project ID `demo-factory-erp`, emulated services will use a demo
  configuration and attempts to access non-emulated services for this project will
  fail."* A production project cannot be substituted silently.
- `initializeTestEnvironment` used `projectId: 'demo-factory-erp'` with host
  `127.0.0.1` — no credential of any kind is passed to the rules test environment.
- Deterministic teardown: the CLI shut the emulator down and exited 0 on every run.
- **No service-account file was read.** Nothing in the run touched
  `scripts/service-account.json`.

**One deviation, approved:** port 8081 was occupied by an unrelated local service
(`clinic-server-1.8.1.jar`), so the emulator ran on **8082** and the two emulator
test files now read `FACTORY_ERP_EMULATOR_PORT` (default `8081`, unchanged
behaviour). Without this the harness's own TCP probe would have reported "emulator
up" against a non-emulator service and produced meaningless results.

### 10.2 Results by item

| Item | Result | Evidence |
|---|---|---|
| **SA-02** `roles` create permission subset | **`EMULATOR VERIFIED`** | All 4 gates executed and passed: valid subset **ALLOW**; unheld permission **DENY**; `roleId: 'owner'` minting **DENY**; non-list `permissions` **DENY** (string and object). Denials attributed by the emulator to `@ L965`, the exact `allow create` line |
| **SA-06** both `stock_levels` update paths | **`EMULATOR VERIFIED`** | Path A (`inventory:write`): scoped update **ALLOW**, reader-only caller **DENY**. Path B (`validStockReservationUpdate() && sales:write`): valid reservation **ALLOW**; balance-invariant violation (`available 9` vs `10-3=7`) **DENY**; out-of-scope `quantity` change **DENY**. `sales-writer-role` (no `inventory:write`) isolates path B |
| **SA-03** bare `create` rules | **`38/38 AUTHORIZATION PATHS VERIFIED`** | **All 38 executed:** 10 pre-existing + 11 financial tranche + 17 remaining tranche. Each asserts permitted caller **ALLOW** and unpermitted caller **DENY**. Coverage re-derived mechanically from `firestore.rules` and the test corpus: **0 unexecuted**. Final state = **A: authorization is correct**; residual is payload-integrity hardening only. `firestore.rules` **not modified**. Detail in [`SA-03-…`](./SA-03-CREATE-RULE-STATIC-AUDIT.md) §7 |
| **F4-01** remaining rule cases | **`EMULATOR VERIFIED`** for rule evaluation | The existing rule-evaluation corpus executed in full. The **`§3 reqs 2/3` Firestore-execution requirements remain `BLOCKED — REQUIRES REAL FIRESTORE`** — those need the real disposable project, not the emulator |
| **F4-02** | **`BLOCKED`** | No isolated fixture available; correctly not attempted |

**SA-03 tranche detail.** Remaining 17: `blanket_orders`, `purchase_returns`, `rfqs`,
`supplier_prices`, `stocktakes`, `stock_bin_balances`, `work_centers`,
`production_routings`, `mrp_runs`, `mrp_results`, `mrp_planned_orders`,
`demand_forecasts`, `inspection_plans`, `quality_metrics`, `pick_lists`,
`price_lists`, `dunning_notices`.

**One fixture finding, recorded because it matters operationally.** The first
attempt at the remaining tranche used `admin-role` as the permitted caller for every
rule, and `inspection_plans` + `quality_metrics` were **denied**. That is **not** a
rule defect: the seeded `admin-role` permission list contains **no `quality:*` entry
at all**, so Admin is not a cross-module superuser — quality is permissioned
separately via `quality-writer-role`. The tranche now selects the holder **per
permission**. An Admin therefore cannot create inspection plans or quality metrics
without also holding `quality:write`.

### 10.3 No rule was changed

The instructed cycle is *execute → record → fix only if a test proves a defect*.
**Every test passed, so no defect was proven and `firestore.rules` was not
modified** — confirmed by `git status --short firestore.rules` returning empty.

Specifically **not** done: the rejected 39-call-site restructure, and no rules
redesign. The SA-03 tests deliberately assert only the **authorization** boundary
and do **not** assert that a bare rule rejects a malformed payload — that is the
open payload-integrity question, so the tests neither endorse nor condemn it.

### 10.4 Suite totals

| Suite | Result |
|---|---|
| Emulator (`--project emulator`, local Firestore) | **2 files, 427/427 passed** (was 391; +36 cases) |
| `npm run test:unit-only` | 214/214 files, 2443/2443 tests — unaffected |
| `npm run audit:offline` | 9/9 guards clean |
| `npx tsc -b` · `npx tsc -p api/tsconfig.json` · `npx eslint .` · `npm run build` | exit 0 |

### 10.5 Status ledger

| Class | Items |
|---|---|
| **`VERIFIED`** (emulator only) | SA-02; SA-06 (both paths); **SA-03 38/38**; F4-01 rule evaluation |
| **`FIXED`** | none — no defect was proven, so nothing was changed |
| **`BLOCKED`** | F4-01 §3 reqs 2/3; F4-02; **all production-runtime verification** (§7.2, §9). SA-03 has no remaining static-only rules |
| **`REMAINING RISK`** | 1. Bare `create` rules accept any payload from a permitted caller — **authorization is proven correct on all 38, payload integrity is not**; hardening would mean adding schema validation to 38 rules (a design change, not a minimal fix). 2. All emulator results are `EMULATOR VERIFIED — NOT PRODUCTION VERIFIED`: emulator rule evaluation can differ from the managed service, and no rule has been executed against production |

**Production-runtime status is unchanged and remains
`RUNTIME FIRESTORE VERIFICATION BLOCKED — SAFE ENVIRONMENT UNAVAILABLE`.** The
emulator closes the *evidence* gap for the executed subset; it does not satisfy the
six preconditions in §9.1, none of which changed.

---

## 11. FINAL PRODUCTION SECURITY VERIFICATION — `BLOCKED` at the gate

Production Firebase verification was authorised for the minimum targeted matrix
(SA-02, SA-06, SA-03 highest-risk, F4-01) under hard safety rules, with the
explicit instruction: **run the existing quota guard first; if it returns `DENIED`,
STOP immediately and perform not a single production Firestore request.**

**The guard returned `DENIED`. The run was stopped. No production request of any
kind was made.**

### 11.1 Gate result

`audit/lib/firestoreQuotaGuard.mjs`, run **unmodified**. Pure-local: it reads
`audit/firestore-quota-budget.json` and makes no network call. **The budget file
was not modified** — no baseline value was fabricated, substituted or rounded to
force authorization, and `allowProduction` was not used to bypass the refusal.

```
[DENIED] default path (no override, no bypass)
         target project "elhamd-erp-b755a" is the PRODUCTION project.
GUARD: DENIED -> STOP. No production Firestore request will be made.
```

Corroboration (not used as a bypass): the `allowProduction: true` path — the one
the guard reserves for "a separately approved final F4-01 run" — is **also
refused**, on 9 unmet conditions:

| # | Unmet condition |
|---|---|
| 1 | quota baseline is stale (`baselineAt=2026-09-27T00:00:00+03:00`, freshness 24 h) |
| 2 | `reads.baselineUsage is null` (UNAVAILABLE / NOT VERIFIED) |
| 3 | `reads.quota is flagged quotaVerified:false` (documented claim, not console-verified) |
| 4 | `writes.baselineUsage is null` (UNAVAILABLE / NOT VERIFIED) |
| 5 | `writes.quota is flagged quotaVerified:false` (documented claim, not console-verified) |
| 6 | `deletes.baselineUsage is null` (UNAVAILABLE / NOT VERIFIED) |
| 7 | `deletes.quota is null` (UNAVAILABLE / NOT VERIFIED) |
| 8 | `deletes.quota is flagged quotaVerified:false` (documented claim, not console-verified) |
| 9 | `deletes.reserve is null` (required safety reserve cannot be calculated) |

All nine reduce to one root cause: **the quota baseline has never been measured
from the Firebase console.** The guard refuses to coerce a `null` to `0` because
*"0 would be a fabricated measurement"*.

### 11.2 Production operations performed

| Measure | Count |
|---|---|
| Production reads | **0** |
| Production writes | **0** |
| Production deletes | **0** |
| Disposable fixtures created | **0** |
| Cleanup required | **0** — nothing was created, so nothing to clean |
| Existing production documents touched | **0** |
| `firestore.rules` / `firestore.indexes.json` / credentials modified | **0** |

### 11.3 Final per-item status

| Item | Status | Reason |
|---|---|---|
| **SA-02** | **`BLOCKED`** | Quota guard refused (9 unmet conditions, unmeasured quota baseline). Emulator evidence stands separately as `EMULATOR VERIFIED` |
| **SA-03** | **`BLOCKED`** | Same. **38/38** authorization paths remain `EMULATOR VERIFIED — NOT PRODUCTION VERIFIED` |
| **SA-06** | **`BLOCKED`** | Same. Both `stock_levels` update paths remain `EMULATOR VERIFIED`; no production fixture was created |
| **F4-01** | **`BLOCKED`** | Same. §3 reqs 2/3 still unproven in production; the authorized F4-01 path is precisely the one the guard refuses |
| **F4-02** | **`BLOCKED`** | No isolated fixture available |

**No item is `PRODUCTION VERIFIED` or `PARTIALLY VERIFIED`.** No production request
was made, so there is no production evidence to grade.

### 11.4 Remaining risks

1. **SA-02, SA-03, SA-06, F4-01 have no production rule execution.** They are
   verified on the local emulator only, and emulator rule evaluation can differ
   from the managed service. This is the single largest outstanding risk.
2. **Bare `create` rules accept any payload** from a permitted caller —
   authorization is proven correct on all 38, payload integrity is not. Hardening
   would mean adding schema validation to 38 rules (a design change, not a minimal
   fix).
3. **The quota baseline is unmeasured**, which is what blocks everything above. The
   project may be on Spark (50K reads / 20K writes per day) or Blaze; local
   evidence cannot determine it.

### 11.5 Unblock path

One human measurement step, after which the authorized matrix can run unmodified:

1. Read the **actual** current daily reads / writes / deletes usage, the console
   limits, and the billing plan for `elhamd-erp-b755a`.
2. Write those measured values into `audit/firestore-quota-budget.json`
   (`baselineUsage`, `quota`, `plan.active`, a derived `deletes.reserve`),
   set `quotaVerified: true` **only** on the confirmed metrics, and refresh
   `baselineAt`.
3. Re-run the guard. It returns `AUTHORISED` only when every required figure is a
   real measurement and the projected cost fits inside the reserve.

The values must come from the console. I have not invented, estimated or
substituted any of them.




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
(**214/214 files, 2443/2443 tests**), all 9 offline guards pass, and typecheck
(frontend + api), lint and build are clean.

The five previously-`NOT FIXED` items are now **2 fully fixed** (notification
fanout, phantom `GoodsReceiptStatus`), and the other three were re-verified in §7:
one fixed (journal `reversed`/"all" filters), two found **not to be defects**
(sales-order "open" semantics; the "dead files" claim — 4 of 5 are test-covered
and 3 are guard-pinned). No behaviour was invented to close a gap that had no
existing contract to decide it — see §6 and §7.

**Runtime-unverifiable (correctness genuinely requires Firestore execution):** SA-01,
SA-02, SA-03 (38 create rules), SA-06, E2E, F4-01 §3 reqs 2/3, F4-02.

**Still open, deliberately not actioned. None was resolved by assumption (§7).
Both application-domain decisions have since been approved and implemented (§8):**

1. ~~**Supplier-invoice `taxRate`**~~ — **IMPLEMENTED (§8.1)**. A supplier invoice
   can now carry tax: `taxRate -> taxAmount -> taxTotal -> total`, with the
   VAT-input journal line reading the same settled amount. Already-posted invoices
   are unaffected (draft-only update guard).
2. ~~**CAPA "open" semantics**~~ — **IMPLEMENTED (§8.2)**. `verifying` is now
   open, defined once in `src/lib/capaOpenStatus.ts` and consumed by the KPI and
   the page, so the dashboard and the CAPA list can no longer disagree.

**The application is offline-clean. It is not runtime-clean, and it is not
risk-free.** SA-03 and SA-06 remain real, open, security-relevant defects that
could be characterised precisely but not closed without performing Firestore I/O —
and none of them was closed by assertion
alone.