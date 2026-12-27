# Manufacturing Module Audit — Prioritized Findings Register

**Scope:** READ-ONLY audit. All findings cite exact file paths and functions. No code changes made.
**Classification:** P0 = blocks production; P1 = should fix before production; P2 = fix in next release; P3 = nice-to-have.
**Type:** Defect = confirmed bug; Missing = feature not implemented; Design = intentional architectural decision.

---

## P1 Findings

### FIND-001: No cost reconciliation report between BOM material cost and work-center labor/overhead
**Type:** Missing
**Severity:** P1
**Location:** `src/services/MaterialCostingService.ts:computeMaterialCost` (~lines 27-49), `src/services/LaborCostingService.ts`, `src/services/OverheadAllocationService.ts`
**Evidence:**
- F1 material cost is computed solely from BOM `unitCost` / `bomSnapshot` (snapshot-authoritative).
- F2 labor cost is computed from work center `costPerHour` × actual hours.
- F3 overhead is computed from work center `overheadRate` × actual hours.
- No report or service exists to reconcile F1 vs (F2+F3) or validate total standard cost against actuals.
**Business impact:** Operators cannot detect cost drift between BOM snapshot material cost and work-center actual labor/overhead. Standard costing may silently diverge from actual cost without any alerting.
**Existing functionality:** F1/F2/F3/F5 are individually computed and aggregated by `ProductionCostSummaryService.ts`; variance tracked by `ProductionVarianceService.ts`. But no cross-path reconciliation report.
**Test coverage:** Individual cost tests exist (`MaterialCostingService.test.ts` lines 369, 388, 459, 496) but no reconciliation test.
**Recommended fix:** Add a cost reconciliation report comparing BOM snapshot material cost vs work-center actual labor/overhead per order, with variance threshold alerting.

### FIND-002: `listProductionOrdersForPlanning` queries invalid `'draft'` status
**Type:** Defect
**Severity:** P1
**Location:** `src/services/ProductionService.ts:listProductionOrdersForPlanning`
**Evidence:** Query uses `status in ['draft', 'pending', 'approved', ...]` but `'draft'` is not a member of the `ProductionOrderStatus` union type defined in `src/types/firebase/common.ts`. Valid statuses exclude `'draft'` for production orders.
**Business impact:** Query may return no results for orders that should match, or may mask data integrity issues where `'draft'` orders exist in the database but are not a valid status. Planning views could show incomplete order lists.
**Existing functionality:** All other lifecycle queries use valid statuses. `ProductionOrderStatus` type in `common.ts` does not include `'draft'`.
**Test coverage:** No test specifically validates that `'draft'` is excluded from planning queries.
**Recommended fix:** Remove `'draft'` from the `status in` array in `listProductionOrdersForPlanning`. Verify against `ProductionOrderStatus` union type.

---

## P2 Findings

### FIND-003: Routing activation lacks confirmation dialog
**Type:** Missing (UX)
**Severity:** P2
**Location:** `src/modules/production/operations-clarity-audit.md` (RoutingsPage Activate Routing)
**Evidence:** Audit document documents 4 confirmation-dialog gaps. Routing activation is a destructive state change with no confirmation.
**Business impact:** Accidental activation of a routing could change production flow for all orders using that routing, with no undo confirmation.
**Existing functionality:** Routing activation exists in `RoutingService.ts`; UI lacks confirmation dialog.
**Test coverage:** RoutingsPage activation test exists but does not cover confirmation-dialog absence.
**Recommended fix:** Add confirmation dialog before routing activation.

### FIND-004: Lot start lacks confirmation dialog
**Type:** Missing (UX)
**Severity:** P2
**Location:** `src/modules/production/operations-clarity-audit.md` (ProductionLotsPage Start Lot)
**Evidence:** Audit document documents 4 confirmation-dialog gaps. Starting a lot is a state transition with no confirmation.
**Business impact:** Accidental lot start could reserve materials and change order status without operator intent.
**Existing functionality:** Lot start exists in `ProductionLotService.ts`; UI lacks confirmation dialog.
**Test coverage:** ProductionLotsPage actions test exists but does not cover confirmation-dialog absence.
**Recommended fix:** Add confirmation dialog before lot start.

### FIND-005: Lot complete lacks confirmation dialog
**Type:** Missing (UX)
**Severity:** P2
**Location:** `src/modules/production/operations-clarity-audit.md` (ProductionLotsPage Complete Lot)
**Evidence:** Audit document documents 4 confirmation-dialog gaps. Completing a lot is a terminal state transition with no confirmation.
**Business impact:** Accidental lot completion could close a lot prematurely, preventing further stage processing.
**Existing functionality:** Lot complete exists in `ProductionLotService.ts`; UI lacks confirmation dialog.
**Test coverage:** ProductionLotsPage actions test exists but does not cover confirmation-dialog absence.
**Recommended fix:** Add confirmation dialog before lot completion.

### FIND-006: Lot cancel lacks confirmation dialog
**Type:** Missing (UX)
**Severity:** P2
**Location:** `src/modules/production/operations-clarity-audit.md` (ProductionLotsPage Cancel Lot)
**Evidence:** Audit document documents 4 confirmation-dialog gaps. Cancelling a lot releases materials and changes status with no confirmation.
**Business impact:** Accidental lot cancellation could release reserved materials and lose lot traceability data.
**Existing functionality:** Lot cancel exists in `ProductionLotService.ts`; UI lacks confirmation dialog.
**Test coverage:** ProductionLotsPage actions test exists but does not cover confirmation-dialog absence.
**Recommended fix:** Add confirmation dialog before lot cancellation.

---

## P3 Findings

### FIND-007: Pre-migration live-BOM fallback not time-boxed
**Type:** Design (temporary)
**Severity:** P3
**Location:** `src/services/productionCostBasis.ts:resolveOrderCostBasis`
**Evidence:** Live-BOM fallback is used for pre-migration orders until backfill runs. No deprecation date or removal trigger defined.
**Business impact:** Pre-migration orders may read stale live BOM costs instead of snapshot costs. Fallback should be removed after backfill completes.
**Existing functionality:** Snapshot-authoritative cost for post-migration orders; live-BOM fallback for pre-migration orders.
**Test coverage:** Cost basis tests exist for snapshot preference; no test for fallback removal.
**Recommended fix:** Add backfill completion check and remove live-BOM fallback after migration.

---

## Previously Critical Findings (Revalidated — Resolved)

### RESOLVED-001: FG enters inventory without final inspection
**Previous status:** OPEN (Critical)
**Current status:** FIXED
**Location:** `src/services/ProductionService.ts:completeProduction` (~lines 1128-1140), finished goods receipt (~lines 1750-1833)
**Evidence:** `completeProduction` routes output to `quarantinedQuantity` not `availableQuantity` when active final inspection plan exists. Finished goods receipt creates quarantine + inspection in same transaction.
**Classification:** Fixed — no action needed.

### RESOLVED-002: BOM and routing cost calculations not reconciling
**Previous status:** OPEN (Critical)
**Current status:** DESIGN DECISION
**Location:** `src/services/MaterialCostingService.ts`, `src/services/LaborCostingService.ts`, `src/services/OverheadAllocationService.ts`
**Evidence:** F1 from BOM `unitCost`/`bomSnapshot` (snapshot-authoritative); F2/F3 from work center rates. Separate standard-costing paths by design. No reconciliation report exists (tracked as FIND-001).
**Classification:** Design decision — separate paths intentional for standard costing. Missing reconciliation report tracked separately.

### RESOLVED-003: Good output + scrap exceeds planned quantity
**Previous status:** OPEN (Critical)
**Current status:** FIXED
**Location:** `src/services/ProductionService.ts:completeProduction` (~lines 1098-1111)
**Evidence:** Enforces `combinedThisCall > unaccounted` rejection unless `overproductionOverride` with `production:approve` permission and non-empty reason.
**Classification:** Fixed — no action needed.

---

## Findings Summary by Severity

| Severity | Count | Findings |
|----------|-------|----------|
| P0 | 0 | — |
| P1 | 2 | FIND-001 (cost reconciliation report missing), FIND-002 (invalid 'draft' status query) |
| P2 | 4 | FIND-003 to FIND-006 (UX confirmation dialogs) |
| P3 | 1 | FIND-007 (live-BOM fallback not time-boxed) |
| Resolved | 3 | RESOLVED-001 to RESOLVED-003 |

## Defect vs Missing vs Design Breakdown

| Type | Count | Findings |
|------|-------|----------|
| Defect | 1 | FIND-002 |
| Missing | 5 | FIND-001, FIND-003 to FIND-006 |
| Design | 1 | FIND-007 |
