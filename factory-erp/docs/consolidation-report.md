# Sprint 2.5 Consolidation Report

## Objective
Eliminate duplicated `getOrCreateStockLevel` logic across services, remove all stock-level creation outside transactions, and ensure no orphaned zero-stock records on rollback.

## What Changed

### New file
- `src/services/InventoryTransactionService.ts` — shared static utility with three methods:
  - `resolveStockLevelId(productId, warehouseId)` — queries for existing stock level ID or generates one via `doc(collectionRef).id` without writing
  - `ensureAndUpdateStock(ctx, stockLevelId, productId, warehouseId, delta, ...)` — creates-or-updates stock level inside a `TransactionContext` atomically
  - `createMovement(ctx, data)` — creates a stock movement doc inside any transaction/batch context

### Three `getOrCreateStockLevel` methods removed
- `InventoryService.ts` — 18-line method removed, replaced with `InventoryTransactionService.resolveStockLevelId` + `ensureAndUpdateStock`
- `ProcurementService.ts` — 20-line method removed, replaced with same pattern
- `ProductionService.ts` — 38-line method (used raw `collection/getDocs/addDoc`) removed, replaced with same pattern

### Services refactored
- `InventoryService.updateStockQuantity` — pre-fetch ID via `resolveStockLevelId`, apply delta via `ensureAndUpdateStock` inside tx
- `InventoryService.completeTransfer` — IDs pre-fetched via `resolveStockLevelId`; source deduction kept explicit (requires existence), destination uses `ensureAndUpdateStock`; both movements use `createMovement`
- `InventoryService.createAdjustment` — ID pre-fetched, absolute quantity set inside tx (handles both create and update), returns `{ stockLevelId, oldQuantity }` for dynamic audit metadata
- `ProcurementService.postGoodsReceipt` — IDs pre-fetched, stock updates via `ensureAndUpdateStock`, movements via `createMovement`; `stockLevels` BaseService field removed from class
- `ProductionService.completeProduction` — IDs pre-fetched, material consumption kept explicit (insufficient stock check), finished goods via `ensureAndUpdateStock`, movements via `createMovement`; `db` import and `getOrCreateStockLevel` removed

### Dead code eliminated from ProductionService imports
- Removed `collection`, `getDocs`, `query`, `addDoc` from firebase/firestore imports
- Removed `db` import from `../lib/firebase`
- Removed `StockLevel` type import

## Files Changed
| File | Status |
|------|--------|
| `src/services/InventoryTransactionService.ts` | **NEW** |
| `src/services/InventoryService.ts` | Refactored (~40 lines changed) |
| `src/services/ProcurementService.ts` | Refactored (~30 lines changed) |
| `src/services/ProductionService.ts` | Refactored (~60 lines changed) |
| `src/services/index.ts` | Added export |

## Key Design Decision
- `resolveStockLevelId` generates an ID via `doc(collectionRef).id` without writing to Firestore
- The actual document creation happens atomically inside the transaction via `ensureAndUpdateStock`
- On transaction rollback, no orphaned stock level records remain (compared to old `getOrCreateStockLevel` which created docs outside transactions)
