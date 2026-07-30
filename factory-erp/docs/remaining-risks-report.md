# Remaining Risks Report

## 1. No real Firestore transaction testing
The mock `runTransaction` immediately executes the callback with an in-memory store. Real Firestore transactions have:
- **Retry logic** — on concurrent modification, Firestore retries the callback up to 10 times. The mock does not simulate this, meaning `ensureAndUpdateStock` re-read patterns are not tested under contention.
- **Serializable isolation** — in-progress reads are not visible. The mock shows all writes immediately.
- **Mitigation**: The transaction pattern is structurally correct (all reads inside the callback). Real integration tests with the Firestore emulator would catch retry bugs.

## 2. Stock movement reference IDs generated outside transactions
`createAdjustment` and other methods compute `referenceId: \`ADJ-${Date.now()}\`` outside the transaction. If the transaction fails and is retried, the same `Date.now()` value produces the same reference ID. Since this is a string field, duplicate reference IDs are possible on retry.
- **Impact**: Low — reference IDs are informational, not primary keys. Firestore auto-IDs are used as the document key.
- **Mitigation**: Move reference ID generation inside the transaction callback.

## 3. `completeProduction` reads stock level then checks inside transaction
The `preFetchedLevels` uses `resolveStockLevelId` to generate IDs. Inside the transaction, each consumption item does a `ctx.get(levelRef)` to read the current quantity. This is correct under serializable isolation, but if the stock level was updated between `resolveStockLevelId` and the transaction start, the in-transaction read will see the latest data.
- **Impact**: Low — the transaction read is authoritative.
- **Remaining issue**: If the stock level was deleted between `resolveStockLevelId` and the transaction, the `ctx.get` returns `data = undefined`, and the code throws `Stock level not found`. This could be confusing. A more helpful error message could mention concurrent deletion.

## 4. No caching for `resolveStockLevelId`
Every mutation that touches stock calls `resolveStockLevelId` which does a Firestore query. For bulk operations (e.g., completeTransfer with N items), this means N queries. Previously, `getOrCreateStockLevel` also did N queries, so no regression here.
- **Impact**: Low — acceptable for the current scale. A batch query or cache layer could be added if N grows large.

## 5. `InventoryTransactionService.stockLevels` static BaseService
The static `BaseService<StockLevel>` instance is shared across all service instances. This is fine since `BaseService` is stateless (all DB calls go through the mocked Firestore), but it's worth noting for test isolation.
- **Impact**: None — verified in tests.

## 6. Self-approval guard uses `requirePermission` result
The self-approval guard calls `requirePermission` first, then checks `createdBy === userId`. This means a user with `production:approve` permission cannot approve their own orders even if they have the permission. The error message reveals the creator's identity via `Cannot approve your own...`.
- **Impact**: Low — intended behavior.

## 7. `SalesService.completeDelivery` does not check delivery status before completion
Unlike other completion methods, `completeDelivery` does not read the current delivery doc to validate its status before updating. It just calls `ctx.get(ref)`, checks `if (!data) throw`, and updates to `completed`. This allows completing an already-completed delivery silently.
- **Impact**: Low — idempotent update with no side effects (no stock mutations).
