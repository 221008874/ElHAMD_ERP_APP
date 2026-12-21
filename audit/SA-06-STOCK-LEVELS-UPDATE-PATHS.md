# SA-06 — the two `stock_levels` update paths, compared statically

**Method:** pure source analysis of `firestore.rules` and `src/services/SalesService.ts`.
No rule was executed, no document was read or written, no transaction ran.
**No claim of runtime authorization equivalence is made anywhere in this document** —
only what the source text determines.

## 1. The rule as written

`firestore.rules` L1109–1126:

```rules
match /stock_levels/{levelId} {
  allow read: if hasPerm('inventory:read');
  allow create: if hasPerm('inventory:write')
    && validInventoryCreateMetadata()
    && validStockLevelSchema();
  allow update: if (
    hasPerm('inventory:write')
    && validInventoryUpdateMetadata()
    && validStockLevelUpdateFields()
    && validStockLevelSchema()
  ) || validStockReservationUpdate() && hasAnyPerm(['sales:write', 'sales:approve']);
  allow delete: if false;
}
```

`&&` binds tighter than `||`, so this is two disjuncts, not a five-way conjunction.
Both paths are load-bearing and both are reachable.

## 2. Side-by-side

| Dimension | **Path A — inventory** | **Path B — sales reservation** |
|---|---|---|
| Rule source | L1120–1123 | L1124 + `validStockReservationUpdate()` L511–519 |
| Capability required | `hasPerm('inventory:write')` | `hasAnyPerm(['sales:write','sales:approve'])` |
| Capability shape | exactly one | either of two, **`sales:approve` alone suffices** |
| Field allow-list | `validStockLevelUpdateFields()` L496–504 — **21 fields** | inline — **4 fields** |
| Fields | `productName`, `productCode`, `quantity`, `reservedQuantity`, `availableQuantity`, `quarantinedQuantity`, `blockedQuantity`, `holdReason`, `minimumStockLevel`, `batchNumber`, `lotNumber`, `serialNumber`, `expiryDate`, `unitOfMeasure`, `locationZone`, `locationBin`, `qualityStatus`, `uom`, `lastCountedAt`, `updatedAt`, `updatedBy` | `reservedQuantity`, `availableQuantity`, `updatedAt`, `updatedBy` |
| Full schema validation | **yes** — `validStockLevelSchema()` L468–494 | **no** |
| Required-by-schema keys | `hasAll([productId, warehouseId, quantity, reservedQuantity, availableQuantity, minimumStockLevel])` | none |
| Numeric guard | `validStockBalanceInvariant()` (inside the schema) | `validStockBalanceInvariant()` (called directly) |
| `minimumStockLevel >= 0` | enforced | **not checked** |
| Optional-field type checks (15 fields) | enforced | **not checked** |
| Audit-metadata rules | `validInventoryUpdateMetadata()` — recomputes `diff()` | `validInventoryUpdateMetadataWith(affected)` — reuses the caller's `affected` set |
| `updatedAt == request.time` when affected | yes | yes (identical helper) |
| `updatedBy == request.auth.uid` when affected | yes | yes (identical helper) |
| `createdAt` / `createdBy` immutability | yes, via the same helper | yes, via the same helper |
| `immutableFields([...])` | **not called** | **not called** |

## 3. Immutable-field differences

**There is none, and the absence of `immutableFields()` is sound on both paths.**

`immutableFields(['productId','warehouseId','createdAt','createdBy','deletedAt'])`
is a *post-filter* on the same `diff()` that `hasOnly` already constrains. Since
neither path's allow-list contains any of those five names, any write that touched one
would already be rejected by `hasOnly`. The check could therefore never fail — it was
dead code, and removing it saves one full `diff()` evaluation per write without
changing a single outcome. That argument is checkable statically by set disjointness
and is recorded in the rules file at L506–510 and L1114–1118.

Consequence for the comparison: **both paths get identical immutability protection for
the five audit/identity fields, and Path B is in fact *stricter* than Path A on
everything else**, because 17 of Path A's 21 writable fields are not writable at all on
Path B. In particular `quantity` is immutable on Path B and mutable on Path A.

## 4. Permission differences — the substantive part

- Path A's field set is a **strict superset** of Path B's: `reservedQuantity`,
  `availableQuantity`, `updatedAt`, `updatedBy` all appear in `validStockLevelUpdateFields()`.
- Therefore a caller holding **both** `inventory:write` and a sales permission has
  exactly Path A's authority. Holding a sales permission grants no additional field.
- What Path B grants is to a caller with a sales capability and **no** inventory
  capability: the ability to move `reservedQuantity` and `availableQuantity` on any
  stock level in the project.
- The capability is `hasAnyPerm(['sales:write','sales:approve'])`, so **`sales:approve`
  alone is sufficient**. A role built to approve sales orders — plausibly a
  supervisory role with no inventory remit — can move reservations. Whether that is
  intended is a business decision, not something the source can settle; it is recorded
  here as an observation, and the narrow fix (`sales:write` only) is *not* applied
  because it would change live authorization with no way to test the result here.

## 5. Existing service assumptions — and the one that actually bites

Three `SalesService` call sites write `stock_levels`. All three are inside
`runBusinessTransaction`s, so the rule is evaluated per document write.

| Call site | Capability gate on the service method | Fields written | Which path can authorize it |
|---|---|---|---|
| `confirmSalesOrder` L1154 → L1234 | `requirePermission(SALES_APPROVE)` **only** | `reservedQuantity`, `availableQuantity` | **Path B** — fits exactly |
| reservation release L462 | reached from `cancelSalesOrder` (`SALES_WRITE`, L1291) | `reservedQuantity`, `availableQuantity` | **Path B** — fits exactly |
| `completeDelivery` L1375 → L1791 | `requireAllPermissions([SALES_WRITE, INVENTORY_WRITE, ACCOUNTING_WRITE, ACCOUNTING_POST])` L1376–1381 | **`quantity`**, `reservedQuantity`, `availableQuantity` | **Path A only** — `quantity` is not on Path B's allow-list |

**This is the load-bearing finding.** `completeDelivery` deducts `quantity` from the
stock level, and `quantity` is *not* writable through Path B. That write is legal only
because the method's own permission gate includes `INVENTORY_WRITE`, which is what
routes the write to Path A. The rule and the service are consistent *because* the
service gate is stricter than the rule's Path B.

Practical implication: if anyone ever relaxes `completeDelivery`'s gate to
`SALES_WRITE` alone — a plausible-looking cleanup, since the flow is a sales flow — the
stock deduction is denied at runtime, the whole delivery transaction aborts, and the
failure surfaces as a generic permission error far from its cause. That coupling is
currently undocumented in code. It is worth a comment at `SalesService.ts:1375` even
though no behaviour change is warranted.

It also means **Path B cannot simply be deleted**: `confirmSalesOrder` runs on
`sales:approve` alone and must be able to reserve stock. And it means **Path B cannot
be merged into Path A** without either requiring `inventory:write` for reservation
(breaking the sales-only role) or widening `hasPerm` (changing live inventory
authorization). Both are exactly the change the status report flagged as untestable
here, and both remain untestable.

## 6. What Path B does *not* check — provable, and not fixable here

1. **No `validStockLevelSchema()`.** A `sales:write` caller is not required to keep
   `productId`/`warehouseId`/`minimumStockLevel` present or well-typed. Practical
   exposure is limited: `hasOnly` on affected keys means those fields can be neither
   changed nor removed by this path, so the gap only applies to documents that were
   *already* malformed. `minimumStockLevel >= 0` is likewise not re-checked — and
   cannot be violated, because the field is not writable here. So this is a real
   inconsistency between the two paths with a small practical blast radius, not an
   exploitable hole.

2. **No upper bound tying `reservedQuantity` to a real reservation.** This is the one
   that matters. `validStockBalanceInvariant()` (L454–466) only enforces internal
   arithmetic: the three quantities are numbers, all `>= 0`, and
   `availableQuantity == quantity - reservedQuantity - quarantined - blocked`.
   It performs **no** `get()` on `inventory_reservations`. So a `sales:write` holder
   can set `reservedQuantity` to any value up to `quantity`, have `availableQuantity`
   computed to match, and the write is allowed. The reservation bookkeeping in
   `inventory_reservations` and the number on the stock level can then disagree.

   The service is not the thing that prevents this: `ownedReservedQuantity()`
   (`SalesService.ts:399`) and the reservation-state reads at L381–396 are
   *application* checks that run on the service's own paths, not authorization. A
   client issuing a raw `updateDoc` bypasses them, and the rules permit it.

   Closing this in the rule would need a cross-document `get()` inside the stock-level
   update expression. That is precisely the pattern SA-04 and SA-05 already declined,
   for the reason recorded in the rules file: this engine does not short-circuit, a
   missing referenced document raises an evaluation error instead of returning false,
   and short-circuiting is only reliable for operands written inline in the rule
   expression — not inside a helper's return value, and not inside a parenthesised
   sub-group. Adding such a `get()` to `stock_levels` would also add reads to the
   highest-frequency write path in the application and push the ruleset further toward
   the 1000-expression ceiling that has already been hit once.

   **No change made.** The correct fix is a decision, not a patch: either accept that
   `reservedQuantity` is a client-trusted number on the sales path, or move reservation
   writes behind the API so the authoritative check is `evaluateRoleAssignment`-style
   server-side logic that bypasses client rules entirely.

## 7. Summary

- Two paths, both live, both necessary. Neither is a duplicate of the other.
- Path A is a strict superset of Path B in field authority.
- `immutableFields()` is absent from both, and that absence is provably
  outcome-preserving.
- The real coupling is `completeDelivery` needing `INVENTORY_WRITE` to write
  `quantity` — worth a code comment, not a rule change.
- The real gap is that Path B trusts `reservedQuantity` with no cross-document check.
  Fixing it in the rules is blocked by the non-short-circuit hazard and the expression
  budget, both of which need execution to evaluate.

---

## 8. Offline closeout (2026-09-27) — does an application invariant already prevent the dangerous case?

The question asked: *is the gap closed by an existing service-level invariant, or is
it `BLOCKED — REQUIRES FIRESTORE/RUNTIME VERIFICATION`?* Answered by static analysis
of the application only. **Nothing was executed.**

### 8.1 Every application write of `reservedQuantity` on a `stock_levels` document

Five write sites exist, and **all five derive the value from a real
`inventory_reservations` document read inside the same transaction** — except the
first, which is a lot allocation and is reached only through an `INVENTORY_WRITE`
gate.

| # | Site | Public-method gate | Derived from a reservation doc? |
|---:|---|---|---|
| 1 | `InventoryTransactionService.ts:188` (`reserveStock`) | `INVENTORY_WRITE` (`InventoryService.allocateLot` L1742) | No — lot allocation only |
| 2 | `InventoryTransactionService.ts:202` (`releaseStock`) | — | **Dead code, zero callers** |
| 3 | `SalesService.ts:1234` (`confirmSalesOrder`) | `SALES_APPROVE` only (L1155) | **Yes** — reservation written in the same txn (L1221-1233), and L1195-1197 asserts none pre-existed |
| 4 | `SalesService.ts:462` (`releaseReadReservations`) | `SALES_WRITE` (via `cancelSalesOrder` L1291 / `shortCloseSalesOrder` L1105) | **Yes** — from the snapshot read at L393 via `ownedReservedQuantity()` L399 |
| 5 | `SalesService.ts:1791` (`completeDelivery`) | `requireAllPermissions([SALES_WRITE, INVENTORY_WRITE, ACCOUNTING_WRITE, ACCOUNTING_POST])` L1376-1381 | **Yes** — `deliveryReservationQuantity()` L484-512 throws if absent |

So on the service's own paths, `stock_levels.reservedQuantity` is always consistent
with `inventory_reservations`. The invariant holds **for the application**.

### 8.2 …but the consumers trust the stored number, so the gap is not cosmetic

- `SalesService.confirmSalesOrder:1204-1209` decides whether there is enough free
  stock from `InventoryTransactionService.availableOf(stockData)` — i.e. from the
  stored `stock_levels` quantities. The reservation collection is read in exactly
  **one** place in the whole app (`SalesService.ts:392`) and only for *ownership*.
  There is no recomputation from `inventory_reservations` anywhere.
- Nine read sites take the stored `availableQuantity` verbatim rather than
  recomputing it: `InventoryTransactionService.ts:135-137` and `:176-178`,
  `InventoryService.ts:519`, `:731`, `:1558`, `:1812`, `:2032`,
  `ProcurementService.ts:1376`, `ProductionService.ts:731`.
- `inventory_reservations` has **no** query/sum anywhere, so a drifted value could
  not be recomputed even in principle.

### 8.3 …and there is no reconciliation path

Searched for any job that re-derives `stock_levels.reservedQuantity`: stocktake and
cycle-count code exists (`InventoryService.ts:1052-1503`, `computeDueCycleCounts`
L1425-1460) but it only **reads** `reservedNow` in order to *refuse*
(`:1247-1251`) and rewrites only `quantity` / `availableQuantity` /
`lastCountedAt`. `reservedQuantity` is never re-derived. No cron, no worker, no
Cloud Function. The only self-healing text in the codebase is an error telling a
human to fix it: `SalesService.ts:441` — *"…reconcile reserved stock before releasing
it"*.

### 8.4 Verdict: `BLOCKED — REQUIRES FIRESTORE/RUNTIME VERIFICATION`

The invariant is **partial**, and both directions of forgery are unrecoverable:

- **Forge high** (any value ≤ `quantity`; `availableQuantity >= 0` is the only
  bound, `firestore.rules:462/465`): `availableQuantity` collapses and permanently
  blocks new reservations (`:1205`), stock adjustments (`InventoryService:724`),
  stocktake approvals (`:1247`), transfers (`:523`, `:2035`), FEFO consumption
  (`:1815`), production consumption (`ProductionService:734`), lot adjustments
  (`:1563`) and purchase returns (`:1380`).
- **Forge low / zero** while an order legitimately holds stock:
  `releaseReadReservations` throws *"Stock reservation mismatch"* (`:445-449`) and
  `deliveryReservationQuantity` throws the same class (`:506-510`), so that sales
  order can never be cancelled or delivered — and the units leak permanently,
  because nothing recomputes the field.

**Status: `BLOCKED — REQUIRES FIRESTORE/RUNTIME VERIFICATION`.** The application
invariant that exists is real but is enforced only on the paths the application
itself takes; a raw `updateDoc` from a modified client bypasses all of it, and no
rule-side check exists. Closing it in the rules needs a cross-document `get()` on
the application's highest-frequency write path, which SA-04/SA-05 already declined
for the documented non-short-circuit reason, and which would add reads against a
ruleset that has already hit the 1000-expression ceiling once.

**No workaround, no redesign, and no rule change was attempted** — the stock
reservation model is untouched by this phase, as instructed.

### 8.5 `completeDelivery` — confirmed, and the coupling is load-bearing

Verified against the source:

```ts
// SalesService.ts:1376-1381 — the gate
await AuthorizationService.requireAllPermissions([
  Permissions.SALES_WRITE, Permissions.INVENTORY_WRITE,
  Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST,
]);

// SalesService.ts:1791-1795 — what it writes to stock_levels
ctx.update(state.stockRef, {
  quantity: quantityNow - state.line.quantity,
  reservedQuantity,
  availableQuantity: (quantityNow - state.line.quantity) - reservedQuantity - heldNow,
});
```

`ctx.update` does not stamp metadata (`TransactionContext.ts:137-139`; only `set`
stamps, `:125-135`), so `affectedKeys` is exactly
`['quantity','reservedQuantity','availableQuantity']`.

Reasoning from the rule text alone: if that gate were relaxed to `SALES_WRITE`
alone, the write would be **denied**. Path A fails at its first conjunct
(`hasPerm('inventory:write')` is false). Path B *is* reached — `hasAnyPerm` is true —
but `validStockReservationUpdate()` opens with
`affected.hasOnly(['reservedQuantity','availableQuantity','updatedAt','updatedBy'])`
(`firestore.rules:514-516`) and `'quantity'` is in the affected set, so `hasOnly` is
false and the whole disjunct is false. The balance invariant and metadata checks are
never reached.

The `INVENTORY_WRITE` in that gate is therefore load-bearing **solely** because
`quantity` is absent from Path B's allow-list. The coupling is undocumented in code
and is the single most likely source of a future "mysterious permission error" if
someone relaxes that gate for readability. It is recorded here rather than patched,
since commenting it is a comment-only change with no behavioural effect and this
phase's mandate is defect fixes, not annotation.
