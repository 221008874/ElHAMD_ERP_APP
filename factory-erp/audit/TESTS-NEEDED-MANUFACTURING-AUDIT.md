# Manufacturing Module Audit — Tests Needed for Production Readiness

**Scope:** READ-ONLY audit recommendations. No test files created or modified.
**Principle:** Tests should verify behavior, not implementation. Preserve existing test conventions.

---

## Phase 1 — Tests for P1 Findings (must pass before production)

### TEST-001: `listProductionOrdersForPlanning` excludes invalid `'draft'` status
**Addresses:** FIND-002 (P1 Defect)
**File to test:** `src/services/ProductionService.ts:listProductionOrdersForPlanning`
**Test cases:**
1. Query returns orders with valid statuses (`pending`, `approved`, `processing`, `partially_completed`, `completed`).
2. Query does NOT return orders with status `'draft'` (even if such documents exist in the database).
3. `ProductionOrderStatus` union type does not include `'draft'` — type-level check.
**Suggested test file:** `src/services/__tests__/ProductionServicePlanning.test.ts` or add to existing `ProductionService.test.ts`.

### TEST-002: Cost reconciliation report — F1 vs F2/F3 variance detection
**Addresses:** FIND-001 (P1 Missing)
**File to test:** New `src/services/ProductionCostReconciliationService.ts` (to be created)
**Test cases:**
1. Reconciliation report computes F1 material cost from BOM `unitCost`/`bomSnapshot`.
2. Reconciliation report computes F2 labor cost from work center `costPerHour` × actual hours.
3. Reconciliation report computes F3 overhead cost from work center `overheadRate` × actual hours.
4. Report flags orders where |F1 − (F2+F3)| exceeds configurable threshold.
5. Report includes F5 variance (actual vs expected) for completed orders.
**Suggested test file:** `src/services/__tests__/ProductionCostReconciliationService.test.ts`.

### TEST-003: Regression — overproduction guard still enforced
**Addresses:** RESOLVED-003 (regression guard)
**File to test:** `src/services/ProductionService.ts:completeProduction` (~lines 1098-1111)
**Test cases:**
1. `completeProduction` rejects when `goodOutput + scrap > unaccounted` without override.
2. `completeProduction` accepts with `overproductionOverride` + `production:approve` permission + non-empty reason.
3. `completeProduction` rejects with override but missing reason.
4. `completeProduction` rejects with override but insufficient permission.
**Suggested test file:** Add to existing `src/services/__tests__/ProductionService.test.ts`.

### TEST-004: Regression — FG routes to quarantine when inspection plan active
**Addresses:** RESOLVED-001 (regression guard)
**File to test:** `src/services/ProductionService.ts:completeProduction` (~lines 1128-1140)
**Test cases:**
1. When active final inspection plan exists, output goes to `quarantinedQuantity`, not `availableQuantity`.
2. When no inspection plan exists, output goes to `availableQuantity`.
3. Finished goods receipt creates quarantine + inspection record in same transaction.
**Suggested test file:** Add to existing `src/services/__tests__/ProductionService.test.ts` or `QualityService.test.ts`.

---

## Phase 2 — Tests for P2 Findings (UX confirmation dialogs)

### TEST-005: Routing activation confirmation dialog
**Addresses:** FIND-003 (P2 Missing UX)
**File to test:** `src/modules/production/RoutingsPage.tsx` (or equivalent component)
**Test cases:**
1. Activation button shows confirmation dialog before calling `RoutingService.activateRouting`.
2. Confirmation proceeds → routing activated.
3. Confirmation cancelled → routing not activated.
**Suggested test file:** `src/modules/production/__tests__/RoutingsPage.test.tsx` (extend existing).

### TEST-006: Lot start confirmation dialog
**Addresses:** FIND-004 (P2 Missing UX)
**File to test:** `src/modules/production/ProductionLotsPage.tsx`
**Test cases:**
1. Start lot button shows confirmation dialog before calling `ProductionLotService.startLot`.
2. Confirmation proceeds → lot started.
3. Confirmation cancelled → lot not started.
**Suggested test file:** `src/modules/production/__tests__/ProductionLotsPage.test.tsx` (extend existing).

### TEST-007: Lot complete confirmation dialog
**Addresses:** FIND-005 (P2 Missing UX)
**File to test:** `src/modules/production/ProductionLotsPage.tsx`
**Test cases:**
1. Complete lot button shows confirmation dialog before calling `ProductionLotService.completeLot`.
2. Confirmation proceeds → lot completed.
3. Confirmation cancelled → lot not completed.
**Suggested test file:** Extend existing `ProductionLotsPage.test.tsx`.

### TEST-008: Lot cancel confirmation dialog
**Addresses:** FIND-006 (P2 Missing UX)
**File to test:** `src/modules/production/ProductionLotsPage.tsx`
**Test cases:**
1. Cancel lot button shows confirmation dialog before calling `ProductionLotService.cancelLot`.
2. Confirmation proceeds → lot cancelled, materials released.
3. Confirmation cancelled → lot not cancelled.
**Suggested test file:** Extend existing `ProductionLotsPage.test.tsx`.

---

## Phase 3 — Tests for P3 Finding (live-BOM fallback removal)

### TEST-009: BOM snapshot backfill completeness
**Addresses:** FIND-007 (P3 Design)
**File to test:** `src/services/productionCostBasis.ts:resolveOrderCostBasis`
**Test cases:**
1. All production orders have a `ProductionOrderBomSnapshot` (backfill complete).
2. `resolveOrderCostBasis` uses snapshot when present.
3. Live-BOM fallback only used for orders without snapshot (pre-migration).
4. After backfill, fallback path is unreachable.
**Suggested test file:** `src/services/__tests__/ProductionCostBasis.test.ts`.

---

## Existing Test Coverage Summary

| Test File | Coverage | Status |
|-----------|----------|--------|
| `src/services/__tests__/ProductionMultiStage.test.ts` | 8 multi-stage chocolate tests | Passing |
| `src/services/MaterialCostingService.test.ts` | BOM unitCost vs Product.costPrice (lines 369, 388, 459, 496) | Existing |
| `src/modules/production/__tests__/RoutingsPage.test.tsx` | Routing activation | Existing (no confirmation dialog test) |
| `src/modules/production/__tests__/ProductionLotsPage.test.tsx` | Lot start/complete/cancel actions | Existing (no confirmation dialog test) |
| `src/modules/production/__tests__/ProductionOrdersPage.test.tsx` | Order actions | Existing |
| `src/modules/production/__tests__/orderGuidance.test.ts` | Next-action guidance | Existing |
| `src/modules/production/__tests__/mrpReports.test.ts` | MRP report builders | Existing |
| `src/modules/production/__tests__/MrpPlannedPrLink.test.ts` | MRP planned PR link | Existing |
| `src/modules/production/__tests__/CapacityPlanningPage.test.tsx` | Capacity planning | Existing |
| `src/modules/production/__tests__/BomsPage.test.tsx` | BOM edit items | Existing |
| `src/modules/production/__tests__/ProductionOrderForm.test.ts` | Order form | Existing |

## Test Priority Order

1. TEST-001 (P1 defect — invalid 'draft' status)
2. TEST-002 (P1 missing — cost reconciliation report)
3. TEST-003 (Regression guard — overproduction)
4. TEST-004 (Regression guard — FG quarantine)
5. TEST-005 to TEST-008 (P2 UX confirmation dialogs)
6. TEST-009 (P3 — BOM snapshot backfill)

## Test Conventions to Follow

- Use existing test framework (vitest, based on `vitest.config.ts` and existing `*.test.ts`/`*.test.tsx` files).
- Follow existing naming: `*.test.ts` for services, `*.test.tsx` for components.
- Mock Firestore and service dependencies consistent with existing tests.
- Do not modify existing tests; add new test files or extend existing ones.
- All tests must pass before production deployment.
