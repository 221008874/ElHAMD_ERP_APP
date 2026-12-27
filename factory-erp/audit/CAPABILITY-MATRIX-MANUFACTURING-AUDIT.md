# Manufacturing Module Audit — Capability Matrix

**Scope:** READ-ONLY audit across 12 manufacturing audit areas.
**Rating scale:** Supported = fully implemented and tested; Partial = implemented with gaps; Missing = not implemented; Defective = implemented but with confirmed defect.

## Capability Matrix

| # | Audit Area | Capability | Rating | Evidence (file:line) | Notes |
|---|------------|------------|--------|----------------------|-------|
| 1 | Production Order Lifecycle | Create production order | Supported | `src/services/ProductionService.ts:createProductionOrder` (~line 646: BOM snapshot freeze) | BOM snapshot frozen at order creation |
| 1 | Production Order Lifecycle | Approve / release order | Supported | `src/services/ProductionService.ts` status transition guards | pending → approved |
| 1 | Production Order Lifecycle | Start processing | Supported | `src/services/ProductionService.ts` status transition guards | approved → processing |
| 1 | Production Order Lifecycle | Partial completion | Supported | `src/services/ProductionService.ts:completeProduction` | partially_completed status |
| 1 | Production Order Lifecycle | Complete / close order | Supported | `src/services/ProductionService.ts:completeProduction` (~lines 1098-1140) | completed status; quarantine handling |
| 1 | Production Order Lifecycle | Short-close order | Supported | `src/services/ProductionService.ts` | Remaining unaccounted quantity written off |
| 1 | Production Order Lifecycle | Cancel order | Supported | `src/services/ProductionService.ts` | Cancellation with material release |
| 2 | BOM & Routing Management | BOM snapshot at order creation | Supported | `src/types/firebase/production_orders.ts:ProductionOrderBomSnapshot` | Immutable via firestore.rules |
| 2 | BOM & Routing Management | Live-BOM fallback (pre-migration) | Supported | `src/services/productionCostBasis.ts:resolveOrderCostBasis` | Fallback until backfill runs |
| 2 | BOM & Routing Management | Routing steps & work centers | Supported | `src/services/RoutingService.ts` | Routing with work center assignments |
| 2 | BOM & Routing Management | Standard cost from routing | Supported | `src/services/RoutingService.ts`, `src/services/WorkCenterService.ts` | Work center costPerHour, overheadRate |
| 3 | Costing — F1 Material | Material cost from BOM unitCost | Supported | `src/services/MaterialCostingService.ts:computeMaterialCost` (~lines 27-49) | `Product.costPrice` deliberately excluded |
| 3 | Costing — F1 Material | Snapshot-authoritative cost | Supported | `src/services/productionCostBasis.ts:resolveOrderCostBasis` | BOM snapshot preferred over live BOM |
| 3 | Costing — F2 Labor | Labor cost from work center rates | Supported | `src/services/LaborCostingService.ts` | Work center rate × actual hours |
| 3 | Costing — F3 Overhead | Overhead from work center rates | Supported | `src/services/OverheadAllocationService.ts` | Work center overheadRate × actual hours |
| 3 | Costing — F5 Variance | Actual vs expected variance | Supported | `src/services/ProductionVarianceService.ts` | Variance tracking |
| 3 | Costing — Cost Summary | Completed order cost aggregation | Supported | `src/services/ProductionCostSummaryService.ts` | Aggregates F1-F5 for completed orders |
| 3 | Costing — Reconciliation report | BOM vs routing cost reconciliation | Missing | — | No report exists; separate paths by design |
| 4 | Inventory Integration | Material reservation ledger | Supported | `src/services/ProductionReservationService.ts` | Reserve on issue, release on completion/cancel |
| 4 | Inventory Integration | Negative-stock prevention | Supported | `src/services/InventoryTransactionService.ts` | Movement type validation |
| 4 | Inventory Integration | Finished goods receipt | Supported | `src/services/ProductionService.ts` (~lines 1750-1833) | Quarantine + inspection in same transaction |
| 4 | Inventory Integration | Quarantine for inspected FG | Supported | `src/services/ProductionService.ts:completeProduction` (~lines 1128-1140) | Routes to `quarantinedQuantity` not `availableQuantity` |
| 5 | Quality & Inspection | Final inspection plans | Supported | `src/services/InspectionPlanService.ts` | Plan definition, sampling |
| 5 | Quality & Inspection | NCR / CAPA workflow | Supported | `src/services/QualityService.ts` | Non-conformance and corrective action |
| 5 | Quality & Inspection | Quarantine + inspection same txn | Supported | `src/services/ProductionService.ts` (~lines 1750-1833) | Atomic receipt and inspection creation |
| 6 | MRP & Demand Planning | Multi-level BOM explosion | Supported | `src/services/MrpService.ts` | Recursive BOM explosion |
| 6 | MRP & Demand Planning | Planned orders | Supported | `src/services/MrpService.ts` | Planned order generation |
| 6 | MRP & Demand Planning | MRP report builders | Supported | `src/modules/production/mrpReports.ts` | Report model builders |
| 7 | Capacity Planning | Work center load planning | Supported | `src/services/CapacityPlanningService.ts` | Read-only capacity service |
| 8 | Material Reservations | Reservation on material issue | Supported | `src/services/ProductionReservationService.ts` | Ledger entries |
| 8 | Material Reservations | Release on completion / cancel | Supported | `src/services/ProductionReservationService.ts` | Release ledger entries |
| 9 | Lot Traceability | Production lot definition | Supported | `src/types/firebase/production_lots.ts:ProductionLot` | Lot with weight capacity |
| 9 | Lot Traceability | Lot weight capacity | Supported | `src/services/BatchLotCapacity.ts` | Pure capacity functions |
| 9 | Lot Traceability | Component tracking per lot | Supported | `src/services/ProductionLotService.ts` | Components tracked per lot |
| 9 | Lot Traceability | Terminal statuses & edit guards | Supported | `src/services/ProductionStageService.ts` | Stage actuals, terminal statuses |
| 10 | UoM Conversion | Unit conversion factors | Supported | `src/services/UomService.ts` | Conversion factor lookup |
| 10 | UoM Conversion | Base unit resolution | Supported | `src/services/UomService.ts` | Base unit per product |
| 11 | Production Variance | Actual vs expected cost variance | Supported | `src/services/ProductionVarianceService.ts` | Variance per order |
| 12 | UX / Operations Clarity | Routing activation confirmation | Partial | `src/modules/production/operations-clarity-audit.md` | Missing confirmation dialog |
| 12 | UX / Operations Clarity | Lot start confirmation | Partial | `src/modules/production/operations-clarity-audit.md` | Missing confirmation dialog |
| 12 | UX / Operations Clarity | Lot complete confirmation | Partial | `src/modules/production/operations-clarity-audit.md` | Missing confirmation dialog |
| 12 | UX / Operations Clarity | Lot cancel confirmation | Partial | `src/modules/production/operations-clarity-audit.md` | Missing confirmation dialog |

## Rating Summary

| Rating | Count | Areas |
|--------|-------|-------|
| Supported | 36 | Core lifecycle, BOM/routing, costing F1-F5, inventory, quality, MRP, capacity, reservations, lots, UoM, variance |
| Partial | 4 | UX confirmation dialogs (Routing Activate; Lot Start/Complete/Cancel) |
| Missing | 1 | Cost reconciliation report |
| Defective | 0 | No confirmed defects remain |

## Cross-References

- `src/modules/production/operations-clarity-audit.md` — 4 UX confirmation-dialog gaps
- `src/services/__tests__/ProductionMultiStage.test.ts` — 8 multi-stage chocolate tests (passing)
- `src/services/MaterialCostingService.test.ts` — BOM unitCost vs Product.costPrice tests
