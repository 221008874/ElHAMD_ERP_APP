# Manufacturing Module Audit — Recommended Implementation Sequence

**Scope:** READ-ONLY audit recommendations. No code changes made.
**Principle:** Preserve existing architectural decisions; avoid feature creep; multi-stage manufacturing audit decisions are closed.

## Implementation Sequence

### Phase 1 — Critical Defects (P1) — Must fix before production

**Step 1.1: Remove invalid `'draft'` status from planning query**
- File: `src/services/ProductionService.ts:listProductionOrdersForPlanning`
- Action: Remove `'draft'` from the `status in` array to match `ProductionOrderStatus` union type in `src/types/firebase/common.ts`.
- Risk: Low — single-line change, no behavioral impact on valid orders.
- Depends on: Nothing.

**Step 1.2: Add cost reconciliation report**
- Files: New service `src/services/ProductionCostReconciliationService.ts`; new report in `src/modules/production/`
- Action: Build report comparing F1 (BOM snapshot material cost) vs F2+F3 (work center labor/overhead actuals) per order, with variance threshold alerting.
- Risk: Medium — new code, but read-only reporting; does not alter costing behavior.
- Depends on: Nothing (can build in parallel with Step 1.1).

### Phase 2 — UX Confirmation Dialogs (P2) — Next release

**Step 2.1: Add confirmation dialog — Routing activation**
- File: `src/modules/production/RoutingsPage.tsx` (or equivalent)
- Action: Add confirmation dialog before `RoutingService.activateRouting()`.
- Risk: Low — UI-only change.

**Step 2.2: Add confirmation dialog — Lot start**
- File: `src/modules/production/ProductionLotsPage.tsx` (or equivalent)
- Action: Add confirmation dialog before `ProductionLotService.startLot()`.
- Risk: Low — UI-only change.

**Step 2.3: Add confirmation dialog — Lot complete**
- File: `src/modules/production/ProductionLotsPage.tsx`
- Action: Add confirmation dialog before `ProductionLotService.completeLot()`.
- Risk: Low — UI-only change.

**Step 2.4: Add confirmation dialog — Lot cancel**
- File: `src/modules/production/ProductionLotsPage.tsx`
- Action: Add confirmation dialog before `ProductionLotService.cancelLot()`.
- Risk: Low — UI-only change.

### Phase 3 — Cleanup (P3) — After migration backfill completes

**Step 3.1: Remove pre-migration live-BOM fallback**
- File: `src/services/productionCostBasis.ts:resolveOrderCostBasis`
- Action: Verify BOM snapshot backfill is complete for all orders, then remove live-BOM fallback path.
- Risk: Medium — verify all orders have snapshots before removal.
- Depends on: BOM snapshot backfill completion (external process).

## Dependency Graph

```
Phase 1:
  Step 1.1 (draft status) ───────┐
                                 ├─> Production ready
  Step 1.2 (reconciliation report)┘

Phase 2:
  Step 2.1 (routing confirm) ────┐
  Step 2.2 (lot start confirm)   ├─> UX hardened
  Step 2.3 (lot complete confirm)┘
  Step 2.4 (lot cancel confirm)  ┘

Phase 3:
  Step 3.1 (remove live-BOM fallback) ── depends on backfill completion
```

## Estimated Effort

| Step | Effort | Risk |
|------|--------|------|
| 1.1 Remove 'draft' status | S | Low |
| 1.2 Cost reconciliation report | M | Medium |
| 2.1-2.4 Four confirmation dialogs | S each | Low each |
| 3.1 Remove live-BOM fallback | M | Medium |

## Rollback Considerations

- All Phase 1 and Phase 2 changes are additive or corrective; no data migration required.
- Step 3.1 requires verification that all orders have BOM snapshots before fallback removal; rollback = re-add fallback path.
