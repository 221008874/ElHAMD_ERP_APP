# Test Coverage Report

## Summary
**68 tests** across **6 test files** — all passing.

## Test Files

| File | Tests | Coverage |
|------|-------|----------|
| `AuthorizationService.test.ts` | 22 | Permission resolution, cache (TTL, invalidation, re-resolution), all error codes, auth context |
| `InventoryService.test.ts` | 4 | IN/OUT movement creation, full transfer workflow (create→approve→complete), stock adjustment |
| `ProcurementService.test.ts` | 14 | Full requisition workflow (create→submit→approve→reject→cancel), PO creation from requisition, approve/send/cancel PO, goods receipt create/post/cancel, partial receipts, invalid status transition |
| `ProductionService.test.ts` | 10 | BOM create, production order create, approve with self-approval guard, self-approval reject, start production, complete production (stock consumption + finished goods + movements), insufficient stock reject, activate/archive BOM, cancel production order |
| `SalesService.test.ts` | 4 | Create quotation, convert to order (marks quotation approved), create delivery, complete delivery |
| `RollbackAndAuth.test.ts` | 14 | Rollback: failed transfer approval, non-approved transfer complete, failed requisition approval, non-existent GR post, insufficient stock — all verify zero audit entries on failure. Auth: permission denied for each permission scope (6), self-approval blocked for requisitions and POs |

## Functional Coverage
- **Authorization**: 22 tests covering all cache and permission scenarios
- **Inventory**: All 3 mutation paths (movement, transfer, adjustment) with atomic audit verification
- **Procurement**: All 13 mutation paths exercised across full lifecycle; partial receipt edge case
- **Production**: All 8 mutation paths exercised; stock consumption, insufficient stock, self-approval
- **Sales**: All 4 mutation paths exercised
- **Rollback**: 5 scenarios verify no audit entries on transaction failure
- **Auth failures**: 8 scenarios verify permission rejection before business logic

## Missing Coverage (Acceptable)
- `InventoryService.updateStockQuantity` — no test (used by other services indirectly, not a direct API path)
- Negative paths for every single status transition matrix (not practical)
- Concurrent transaction conflicts (Firestore mock limitation)
