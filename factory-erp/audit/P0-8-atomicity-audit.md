# P0-8 — Production Completion Atomicity: Audit

**Status: audit complete. Session B work CLOSED — A2 verified, A1 deferred.**

No further P0-8 implementation work is owed by Session B. Decision record and proofs:
`audit/P0-8-decision-record.md`.

Read-only audit originally; the A2 finding has since been implemented on approval.
Session B scope: transaction boundary, stock writes, `stock_movements`, FG receipt,
cost records, audit records, rollback / partial-write proofs.

Per the ownership lock (`audit/FILE-OWNERSHIP.md`), this session does **not** modify
`firestore.rules`, `InventoryService.ts`, `InventoryTransactionService.ts`,
`ProcurementService.ts`, or shared fixtures. Where a finding needs a change outside
that set, it is reported, not applied.

---

## Verdict

**The transaction boundary itself is sound.** Stock writes, movements, FG receipt,
account balances, F1–F5 journal entries, order status/costs, stage progression and
audit entries all commit inside **one** `runBusinessTransaction`
(`ProductionService.ts:752-1134`). Read-before-write is respected throughout, and
there is a rollback test per accounting leg. On the axis "does a partial completion
leave half-written state?" the answer is **no**.

**But "all-or-nothing" is not the whole claim, and one real gap sits outside the
transaction.** Finding A1 below is a genuine atomicity defect — it is *ordering*
across a commit boundary, not a missing transaction.

---

## What is proven sound

| Property | Evidence |
|---|---|
| Single transaction for the whole commit | `runBusinessTransaction` `:752`, operation `:753-1115` |
| Read-before-write | READ phase `:760-821`, explicit `// WRITE phase — no ctx.get beyond this point` `:823` |
| Re-validates inside the txn | period re-check `:760`, order status `:774`, over-production `:782` |
| Stock sufficiency re-checked in-txn | `:835` against the *fresh* level, not the pre-fetch |
| FG receipt in the same txn | `:862-888` |
| `stock_movements` in the same txn | consumption `:849`, FG `:890` |
| Account balances in the same txn | `upsertBalancesBatch` `:905`, snapshots pre-read `:814` |
| F1–F5 journal entries in the same txn | `:919-949`, `ctx.set` |
| Order status + cumulative costs in the same txn | `:974-1013` |
| Stage progression in the same txn | `:1058-1114` |
| Audit in the same txn | `ctx.addAuditEntry` `:1014` + `audit:` option `:1116`, both via `transaction.set` (`TransactionContext.ts:311`) |
| Read-before-write across all legs | every costing service is **read-only** — `LaborCostingService`/`OverheadAllocationService`/`ProductionVarianceService` contain no `ctx.`/`setDoc`/`updateDoc` writes |
| Rollback per leg | `ProductionService.test.ts` — F1/F2/F3/F4/F5 failure tests each assert no stock change, no order update, no JE |
| Entry numbering happens before the txn | `documentNumberService.next` `:736`, itself a separate transaction |

That is a well-built boundary. No rollback hole found.

---

## Findings

### A1 — JE numbers are allocated in a SEPARATE transaction, before the commit (P0: **high**)

`entryNumbers` is pre-fetched at `:736`:
```ts
const entryNumbers = await Promise.all(
  resolvedEntries.map(() => documentNumberService.next('JE'))
);
```
`DocumentNumberService.next` runs **its own** `runBusinessTransaction`
(`DocumentNumberService.ts:63`) and commits the counter increment immediately.

If the completion transaction then **fails** — any stock insufficiency, a closed
period, a rules rejection — those numbers are already spent. Nothing rolls back.

**Consequence:** a failed completion permanently burns up to five `JE-` numbers, and
the gap grows with every retry, every contention loss, and every concurrent
completion. Journal numbering is a governed sequence; gaps in it are the kind of
thing an auditor asks about and there is no record explaining them.

**Why it is not fixable in place:** the comment at `:735` is explicit — *"runs its own
transaction"* — and the client SDK cannot nest transactions, nor read a counter
inside an open one and also write it safely against a competing allocation. The
number must be reserved before the data transaction. So this is a **design
consequence, not an oversight**, and the honest fix is one of:

- (a) Accept gaps, and **record** the reservation (a counter doc per prefix holding
  `lastIssued` + a `gaps` list) so the sequence is auditable.
- (b) Allocate inside the completion transaction by reading the counter doc in the
  READ phase — safe **only** if the completion transaction is the sole writer for
  `JE`, which it is not (sales, procurement and payments all post JEs).

**Recommendation: (a).** The gap is unavoidable; its *silence* is not.

### A2 — Costing is computed outside the transaction and never recomputed on retry (P0: **medium**)

F1–F5 costs are computed in the pre-computation phase (`:621-685`) from a
**pre-transaction** read of the order, BOM and stock levels. If Firestore retries
the transaction (optimistic-concurrency conflict — two operators completing
concurrently is the realistic case), the retry re-runs `operation` with the **same
closure-captured** `costResult`, `totalMaterialCost`, `laborResult`, `overheadCost`
and `productionVariance`.

The stock re-check at `:835` is fresh, so quantities cannot be double-consumed. But
the **cost figures are stale on retry**. Under contention the second completion
would book F1–F5 amounts computed against the pre-retry order state.

Mitigating: the over-production guard at `:782` uses fresh `orderData`, so the
retry would refuse if the other completion already consumed the remaining quantity
— which is the common case. The exposure is narrow: a retry that passes the
over-production guard while costing was computed from a superseded snapshot.

**Recommendation (as accepted):** assert the pre-computed totals against the
freshly-read order inside the transaction and refuse on divergence. Recomputation
inside the READ phase is not needed and would widen the boundary.

### A3 — Notification fanout is outside the transaction (P0: **low, by design**)

`notifyUsers` at `:1154+` runs after the commit. Correct — a notification must not
be able to fail the commit. Noted only because it is the one completion side effect
outside the boundary, and it is correctly so.

### A4 — `isFinal` is recomputed from a stale read for the notification text (P0: **informational**)

`:1146` recomputes `isFinalCompletion` from the *pre-transaction* `priorProduced`,
with the comment *"notification only"*. Correct as stated — the transaction's own
`isFinal` (`:787`) is authoritative for the status write. No action.

---

## Test-coverage gaps found (the reason A2 survived) — NOW CLOSED

Existing rollback tests fault the **accounting** legs (F1–F5) and the costing
failures. There was **no test that forces a transaction RETRY** — i.e. no test where
the operation function is invoked twice, which is the only way to expose A2.

Gaps, and how each was closed by `ProductionCompletionRetryAtomicity.test.ts`:

| Gap | Closed by |
|---|---|
| Retry re-invokes `operation` with the same closure | forced-retry mock; the guard refuses on the second pass |
| Stock contention between two completions | concurrency test — second completion cannot book on top of the first |
| No partial writes survive a refused retry | movements / entries / audit all asserted length 0; component and FG stock unchanged |
| A retry with unchanged state must still succeed | false-positive control |
| Guard genuinely bites | negative control — 6 of 14 fail when disabled |

The two A1 rows (JE counter gap after failure) remain **unclosed by design** — A1 is
deferred.

---

## Relationship to the frozen snapshot batch

**No conflict.** This session *reads* `resolveOrderCostBasis` and the `bomSnapshot`
field — `completeProduction` resolves its cost basis through the frozen helper at
`:544` — and confirms:

- the basis is resolved **once** (`:544`) and used for both consumption (`:542-546`)
  and costing, so they cannot diverge;
- the frozen files were **not modified** by this session.

A2's recommended fix would touch `ProductionService.ts` (Session B's own file) and
`MaterialCostingService.ts` (also Session B's). No change reaches into Session A's
set. **No reconciliation needed for this finding.**

---

## Remediation decisions (final)

| Finding | Decision | Code |
|---|---|---|
| **A1** — JE number gaps | **DEFERRED** — known architectural behaviour of the current transaction design, not an atomicity defect inside `completeProduction`. Converting it to an auditability feature would widen P0-8 without a clear requirement. | ❌ |
| **A2** — stale costing on retry | **ACCEPTED the smaller fix** — compare the four captured basis fields against the fresh in-transaction order state and refuse on divergence. Recomputation inside the transaction is out of scope (it would make the costing services writers and widen the boundary). | ✅ |
| **A3** — notification fanout outside the txn | Correct as-is; no action. | — |
| **A4** — `isFinal` recomputed from a stale read | Notification text only; the transaction's own `isFinal` is authoritative. No action. | — |

Full record, proofs and verification: `audit/P0-8-decision-record.md`.

### A2 — implemented

`completeProduction` now refuses when `totalMaterialCost`, `totalLaborCost`,
`totalOverheadCost` or `productionVariance` differ between the outside read and the
fresh in-transaction read, using a `1e-6` tolerance. Proven by
`src/services/__tests__/ProductionCompletionRetryAtomicity.test.ts` (14 tests),
including a negative control: disabling the guard fails 6 of them.
