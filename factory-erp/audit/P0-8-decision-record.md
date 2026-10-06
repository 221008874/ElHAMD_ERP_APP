# P0-8 — Production Completion Atomicity: Decision Record

**Session B — FINAL.** Ownership per `audit/FILE-OWNERSHIP.md`. Frozen snapshot batch
untouched.

> ## Disposition
>
> **P0-8: A2 CLOSED / VERIFIED. A1 remains DEFERRED — known architectural
> behaviour. No further P0-8 implementation work is owed by Session B.**
>
> The gate set for closing A2 — forced-retry proof, concurrency proof, rollback
> regression — is met. The only remaining gate is **reconciliation with Session A**,
> not additional coding.

| Finding | Decision | Code |
|---|---|---|
| **A1** — JE number gaps on a failed completion | **DEFERRED.** Known architectural behaviour, not an atomicity defect inside `completeProduction`. Consequence of the current transaction architecture (the client SDK cannot nest transactions, and `JE` has multiple writers), not an oversight. Converting it into an auditability feature now would widen P0-8 without a clear requirement. | ❌ none |
| **A2** — stale costing carried across a transaction retry | **ACCEPTED the smaller fix:** refuse on divergence rather than recompute inside the transaction. | ✅ done |
| `DocumentNumberService.ts` | **Remains unowned / read-only.** A1 is deferred, so no remediation needs the file. | ❌ none |

---

## A2 — what changed

`ProductionService.completeProduction` now compares, inside the transaction and
before the first write, the four cost-basis fields it read **outside** the
transaction against the fresh in-transaction order state:

`totalMaterialCost` · `totalLaborCost` · `totalOverheadCost` · `productionVariance`

On divergence it **refuses**, naming the field and both figures, and stating that
nothing was written and the completion should be re-run.

Recomputation inside the transaction was **not** done — it would make the costing
services writers and widen the boundary, which is explicitly out of scope. The
transaction boundary is unchanged, and no costing service was made a writer.

Comparison uses a `1e-6` tolerance, not `!==`: these totals are floats accumulated
over partial completions, so a sub-cent rounding difference is not divergence and
must not abort a valid completion.

---

## The proofs

`src/services/__tests__/ProductionCompletionRetryAtomicity.test.ts` — **14 tests**.

The required condition was that the tests must prove the guard **prevents** a stale
retry, not merely that a comparison exists. That shaped the mock:

- `runTransaction` stages writes and applies them only on the committed pass, so a
  retry genuinely **discards pass 1's writes**.
- A forced retry is modelled as a **conflict** — pass 1 succeeds, its writes are
  thrown away, `betweenAttempts` mutates the order, pass 2 runs for real. Modelling
  a retry as "re-run on throw" would have been wrong twice: it conflates a domain
  refusal with a conflict, and it would commit pass 1.
- The attempt counter only counts bodies that read `production_orders`, because
  `documentNumberService.next` opens its own transaction and would make the counts
  meaningless.

| Required | Test |
|---|---|
| Forced retry / body re-execution | `forceRetry` drives two passes; asserted via `txnAttempts === 2` |
| Fresh read differs from captured basis | `betweenAttempts` sets `totalMaterialCost = 9999` |
| Operation fails | `rejects.toThrow(/Cost basis changed while this completion was being prepared/)` |
| No partial writes | movements, journal entries and audit entries all length 0; order `producedQuantity` still 0; component stock and FG stock both unchanged |
| Existing success unchanged | first-pass completion still succeeds; **a retry with unchanged state still succeeds**; partial completions still accumulate across two separate calls |
| Concurrent completion | a second completion racing on `producedQuantity` cannot double-book; composes with the over-production guard |
| Rollback tests stay green | `ProductionService`, `ProductionCompletionCosting`, `ProductionCompletionHardening`, `ProductionScrapPartial`, `ProductionOrderGuards`, `ProductionCreationGuards`, `ProductionSupportServices` — all pass |

**Two extra guards against a vacuous pass:**

1. **Negative control.** Disabling the `costBasisDrift` throw makes **6 of the 14
   fail**; restoring it returns 14/14. The suite genuinely exercises the guard.
2. **False-positive control.** A retry with *identical* order state still completes.
   The guard keys on divergence, not on the fact of a retry — otherwise every
   legitimate retry would abort.

The suite also caught **two defects in the first version of the guard itself**:
`productionVariance` drift was detected but not named, and the tolerance was applied
inconsistently (exact `!==` on three fields), which made a sub-cent rounding
difference abort a valid completion. Both fixed before the suite went green.

---

## Verification

| Check | Result |
|---|---|
| New A2 suite | **14/14** |
| Negative control (guard disabled) | **6 fail** — proves it bites |
| Production + costing + MRP suites (9 files) | all pass |
| `tsc -b --force` | clean |
| `eslint` on both touched files | clean |
| **Full unit suite** | **292 files / 3988 tests — all pass** |
| Emulator: `SecurityRules` + `productionOrderBomSnapshot` | **623/623** |
| Emulator: full suite | 805 pass / 5 fail — see below |

---

## Emulator failures — Session A's set, NOT evidence against A2

**These are explicitly out of P0-8 scope and are not to be fixed under this banner.**

| Failing | Owner | Why |
|---|---|---|
| `LotNegativeQuantity.rules.test.ts` (1) | **Session A** | Untracked new file, created by Session A for the P0-2 lots work. In progress. |
| `customerInvoiceDoubleBilling.e2e.test.ts` (4) | **Session A / contested zone** | `PERMISSION_DENIED` against `firestore.rules`, which Session A holds the pen on. `CustomerInvoiceService.ts` is also mid-edit. Previously identified as an ordering/environment issue. |

Session B touches no rules file and no customer-invoice code. Re-verified after a
clean emulator restart: **805 pass / 5 fail**, identical to the earlier run — so the
failures are stable and reproducible, not emulator flakiness.

---

## Note on the earlier unit-suite failures

`CreditLimit.test.ts` and `narrationsArabic.test.ts` were failing in an earlier
report and are **now green** — the parallel agent landed their fix. The full unit
suite is clean for the first time. Those two no longer need to be carried as
"known pre-existing failures".

---

## P0-8 status

**CLOSED / VERIFIED** — A2 implemented and proven; A1 deferred as architectural
behaviour. The gate triple is met:

1. ✅ Forced-retry proof — `ProductionCompletionRetryAtomicity.test.ts`
2. ✅ Concurrency proof — same suite
3. ✅ Rollback regression — existing suites green

**No further P0-8 implementation work is required from Session B.**

`audit/P0-STATUS.md` is deliberately **not** updated by this session: it is a
contested file under the ownership lock, and both sessions are barred from editing
it during parallel work. It is updated at reconciliation, once Session A's two
emulator issues land.

---

## Files

| File | Change |
|---|---|
| `src/services/ProductionService.ts` | the A2 guard, in `completeProduction` only |
| `src/services/__tests__/ProductionCompletionRetryAtomicity.test.ts` | created (14 tests) |
| `audit/P0-8-atomicity-audit.md` | the audit (updated to reflect the decisions) |
| `audit/P0-8-decision-record.md` | this file |
| `audit/FILE-OWNERSHIP.md` | the lock |

Not committed. Not pushed. No deploy. Backfill not run.
