# P0-2 — Negative-Stock Policy: Audit

**Status: OPEN. No code changed. This is a read-only audit.**

Read against the frozen snapshot batch, per instruction. Nothing in the snapshot
costing files was touched to produce it.

---

## 1. Where the policy actually lives

There is a **three-level resolution**, and it is implemented in exactly one place:

`InventoryTransactionService.resolveNegativeStockAllowed` (`InventoryTransactionService.ts:43-50`)
```ts
static async resolveNegativeStockAllowed(warehouseId?: string | null): Promise<boolean> {
  if (warehouseId) {
    const warehouse = await this.warehouses.getById(warehouseId).catch(() => null);
    if (warehouse?.allowNegativeStock !== undefined) return warehouse.allowNegativeStock;
  }
  const settings = await settingsService.getGeneralSettings();
  return settings?.allowNegativeStock ?? false;
}
```

| Level | Field | Where |
|---|---|---|
| 1 — warehouse override | `Warehouse.allowNegativeStock?: boolean` | `types/firebase/warehouses.ts:15` |
| 2 — global default | `GeneralSettings.allowNegativeStock` | default `false` |
| 3 — default | `false` | fail-closed |

Storage shape is `boolean \| undefined`, where `undefined` = inherit. The UI models
this as a tri-state enum and maps both ways (`WarehousesPage.tsx:88-89`):
```
allowNegativeStock === true  -> 'allow'
allowNegativeStock === false -> 'forbid'
undefined                    -> 'inherit'
```
`policyToPayload` (`:90`) maps back, sending `undefined` for inherit.

**Verdict: the tri-state mapping is correct and round-trips.** Good design, and
`firestore.rules:564` enforces the storage shape (`allowNegativeStock is bool`).

---

## 2. Findings

### F1 — `MaintenanceService` bypasses the warehouse override (P0-severity: **high**)

`MaintenanceService.completeWorkOrder:697-701` reads the global setting directly:
```ts
const settingsRef = ctx.docRef(COLLECTIONS.SETTINGS, 'general');
const settings = settingsSnap.data();
const allowNegativeStock = settings?.allowNegativeStock === true;
```
It never calls `resolveNegativeStockAllowed`, and **spare parts carry no warehouse
dimension at all** — `SparePart.stockQuantity` is a single global figure per part
(`:735`). So:

- A warehouse set to `allowNegativeStock: false` is **ignored** on maintenance part
  issue whenever the global setting is `true`.
- The policy is inconsistent between inventory (per-warehouse) and maintenance
  (global-only) with no documented reason.
- It is the only negative-stock gate in `src/` that does not go through the shared
  resolver. Every other site does: `InventoryService:629/1687/1962`,
  `ProcurementService:1378/1993`, `ProductionService:746`,
  `InventoryTransactionService:119`.

This is the same class of defect as the costing one: **a second, divergent
implementation of a business rule.**

### F2 — spare parts are not warehouse-scoped (design gap)

Not strictly a policy bug, but it makes per-warehouse policy impossible for
maintenance. Any fix to F1 must either scope spare-part stock by warehouse or state
explicitly that maintenance is governed by the global setting only.

### F3 — `resolveNegativeStockAllowed` swallows a missing warehouse (P0-severity: **low**)

`:45` `.catch(() => null)` — an unreadable or missing warehouse falls through to the
**global** setting. A warehouse explicitly set to *forbid* cannot be bypassed (it is
found), but a warehouse that cannot be read is silently governed by global, which
may be `allow`. Fail-open on a permission error is worth deciding deliberately
rather than by default.

### F4 — no audit trail on a policy change

Nothing records who changed a warehouse's negative-stock override or the global
setting, or when. The change silently alters whether stock may go negative
app-wide, which is an accounting-visible control.

### F5 — `availableQuantity` is read as authoritative when present (P0-severity: **informational**)

`:145-147` prefers a stored `availableQuantity` over recomputing it, falling back to
`quantity − reserved − held` for legacy docs. Correct as a compatibility measure, but
it means the reserved-stock guard at `:151` trusts a cached field. The write path
recomputes (`:163`), so it self-heals, but a hand-edited document would not be caught.

---

## 3. What is NOT wrong (checked, so it is not re-audited)

- **Fail-closed default.** No configuration anywhere → `false`. Correct.
- **The availability invariant** `available = quantity − reserved − quarantined − blocked` is applied on write (`:163`) and on read (`:57-61`).
- **Reserved stock is protected.** An out-movement cannot silently consume
  order-committed stock (`:151`).
- **Both directions are guarded**: `availableNow < -delta` *and* `newQuantity < 0` (`:151`, `:156`) — a level cannot go negative while a component is reserved.
- **Every stock-consuming module goes through the shared resolver** (F1 excepted).
- **Rules enforce the storage type**, so a string cannot be written to
  `allowNegativeStock` (`firestore.rules:564`).

---

## 4. Proposed remediation for approval — NOT implemented

1. **F1 (high).** Route maintenance part issue through the shared resolver, or
   document the global-only rule explicitly. Prefer the former; a second
   implementation of a business rule is what caused this finding.
2. **F2.** Scope `SparePart.stockQuantity` by warehouse, or state the limitation.
3. **F3.** Decide the unreadable-warehouse behaviour deliberately (fail-closed is
   consistent with everything else here).
4. **F4.** Audit-log policy changes.
5. **F5.** Leave as is; note it.

---

## 5. Test coverage as found

No test file was found asserting the **per-warehouse override** specifically — the
resolution ladder appears exercised only for the global setting. That is why F1
survived: nothing pinned the invariant "every negative-stock gate uses the shared
resolver". A single test enumerating all gate sites and asserting they resolve
identically would prevent the class of regression, not just this instance.
