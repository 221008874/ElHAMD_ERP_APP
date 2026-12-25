# File Ownership Lock — parallel sessions

Two sessions work the P0 remediation **in parallel, partitioned by invariant**
rather than by scattered files. This file is the contract; it exists so neither
session has to ask what the other is touching.

## Ground rule

**Neither session edits a file the other owns.** If a fix seems to require it, that
is a *finding to report*, not a change to make — the owning session applies it, or
the sessions reconcile first.

Neither session **commits, pushes, or deploys** while the other is still modifying
the same release branch.

---

## Session A — P0-2 (negative-stock policy / lots)

**Owns:**

| File | Why |
|---|---|
| `src/services/InventoryService.ts` | primary negative-stock gate |
| `src/services/InventoryTransactionService.ts` | the shared resolver |
| `src/services/ProcurementService.ts` | GR + purchase-return stock writes |
| `src/services/WarehousesService.ts` | policy storage |
| `src/types/firebase/warehouses.ts`, `src/schemas/warehouseSchema.ts` | policy shape |
| `firestore.rules` | **EXCLUSIVE to A** |
| `src/modules/master-data/pages/WarehousesPage.tsx` | policy UI |
| Lot / serial / expiry surfaces | policy adjacent |
| `audit/P0-2-negative-stock-audit.md` | A's deliverable |
| Any negative-stock / stock-holds / lot test | A's tests |

**Findings A must report, not fix, if they fall outside the above:**
anything in `ProductionService.completeProduction`, `MaterialCostingService`, or
`AccountingEventHandler`.

---

## Session B — P0-8 (production completion atomicity)

**Owns:**

| File | Why |
|---|---|
| `src/services/ProductionService.ts` — `completeProduction` / `shortClose` only | the transaction under audit |
| `src/services/MaterialCostingService.ts` | cost records inside completion |
| `src/services/LaborCostingService.ts`, `src/services/OverheadAllocationService.ts`, `src/services/ProductionVarianceService.ts` | cost records read during completion |
| `src/services/AccountingEventHandler.ts` | journal emission from completion |
| `src/services/ProductionStageService.ts` | stage writes inside completion |
| `audit/P0-8-atomicity-audit.md` | B's deliverable |
| `src/services/__tests__/ProductionCompletion*.test.ts`, `ProductionScrapPartial.test.ts` | B's tests |

**Must NOT touch** (Session A's): `firestore.rules`, `InventoryService.ts`,
`InventoryTransactionService.ts`, `ProcurementService.ts`, warehouse files.

**Reads freely, never writes:** any file. B may *read* A's files to check whether
completion's stock writes respect the negative-stock policy, and report the finding.

---

## Contested zones — read-only for both until reconciled

| Zone | Why contested |
|---|---|
| `firestore.rules` | both need rule-level guarantees; A holds the pen |
| `src/services/__tests__/ProductionService.test.ts` | mixed A/B concerns |
| `src/services/__tests__/InventoryTransactionService.test.ts` | mixed A/B concerns |
| `docs/business-logic.md`, `docs/IMPLEMENTATION-VERIFIED-ARCHITECTURE.md` | both document behaviour |
| `audit/P0-STATUS.md` | shared ledger — **neither edits it during parallel work** |

Rule for contested zones: **report the required change; do not make it.** The
reconciliation step applies them.

---

## Frozen — nobody touches

The snapshot-authoritative BOM costing batch (`audit/P0-STATUS.md` §"frozen"):

`MaterialCostingService` cost resolution, `productionCostBasis.ts`,
`bomSnapshot` in any type, the `production_orders` rules block, the backfill
script. B **reads** it (completion resolves its cost basis through it) and does not
modify it.

---

## Ordering

```
Session A: audit → report → (await decisions) → implement
Session B: audit → report                       ← may run concurrently with A
              ↓
        reconcile findings                        ← one writer, contested zones resolved
              ↓
        implementation
              ↓
        rules deploy gate
              ↓
        backfill (explicit approval only) → sweep → full regression → commit → push
```
