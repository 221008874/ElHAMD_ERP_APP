# P0 Remediation — Status Ledger

Snapshot-costing batch is **frozen**. Nothing in this batch is to be edited again
without an explicit instruction. Sales COGS stays P1/deferred. No commit, no push.

Legend: **CLOSED** = every stated invariant proven by tests. **OPEN** = next work.

| ID | Subject | Status | Notes |
|---|---|---|---|
| P0-1 | — | CLOSED | — |
| **P0-2** | **Negative-stock policy** | **OPEN** | **← next.** Audit below. |
| P0-3 | — | CLOSED | — |
| P0-4 | — | CLOSED | — |
| P0-5 | — | CLOSED | — |
| P0-6 | — | CLOSED | — |
| P0-7 | — | CLOSED | — |
| P0-8 | Production cost basis + completion atomicity | CLOSED **with a caveat — see §4** | Costing/snapshot side proven. The *completion-atomicity* half must not be assumed closed; §4 states exactly what is and is not proven. |
| P0-9 | — | CLOSED | — |

## 1. Test-suite honesty

Recorded as instructed, without re-running the stash comparison:

> **Known pre-existing / parallel-agent failures — no regression introduced by this
> batch.**
>
> - `src/services/__tests__/CreditLimit.test.ts` (1) — `CustomerInvoiceService.postInvoice` autoPost gate.
> - `src/services/__tests__/narrationsArabic.test.ts` (1)
> - `src/services/__tests__/customerInvoiceDoubleBilling.e2e.test.ts` (4, emulator) — "Batch write failed".
>
> All four files sit in the parallel agent's working set (`CustomerInvoiceService.ts`
> and `SalesService.ts` are mid-edit). **Not to be fixed inside the snapshot batch.**

## 2. Scope of the "CLOSED" claim

The correct claim is:

- **Snapshot invariants: every one proven by tests** (A–I, plus 17 emulator
  security tests).
- **Full Firestore/emulator suite: NOT green** (759/763). It is *no-regression
  evidence only*.

So `FULL REGRESSION = PASS` is **not** claimed. It cannot be claimed until the four
parallel-agent failures are resolved or their baseline is formally accepted.

## 3. Migration — do not run yet

The backfill script exists and is designed correctly (bounded, dry-run, idempotent,
in-flight-only). It has **not** been executed. It requires the `firestore.rules`
change to be **deployed first**, or every write is refused.

## 4. P0-8 — what is proven vs. assumed

**Proven (this batch):**
- The cost basis is frozen on the order at creation and is immutable afterwards.
- Material consumption and material costing resolve from ONE basis, so they cannot
  disagree.
- `completeProduction` reads no product master cost.

**Not proven by this batch — do not assume:**
- That `completeProduction` writes stock, movements, FG receipt, costs and audit
  atomically in a single transaction. That is the *other* half of the original P0-8
  and was not re-audited here. It requires its own verification pass before P0-8 is
  called unconditionally closed.

Treat P0-8 as **CLOSED on the cost-basis side; atomicity side UNVERIFIED.**

## 5. BD-6 — resolved

The core conflict is gone: `BomForm` offers `Product.costPrice` as a
**suggestion/authoring aid** only, and production costs from the BOM snapshot.
Tests A–I pin it. `Product.costPrice` remaining a hand-typed, independent field is
**not a bug in this scope**.

## 6. Ordered path to completion

```
P0-2
  ↓
verify the full P0 set
  ↓
resolve / formally accept the parallel-agent failures
  ↓
deploy firestore rules
  ↓
ONLY IF explicitly approved: run the bounded backfill
  ↓
final pattern sweep
  ↓
full regression
  ↓
commit
  ↓
push
```
