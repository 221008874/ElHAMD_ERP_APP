# Two-Stage Chocolate Manufacturing Audit

**Application:** ELHAMD ERP (factory-erp)
**Scope:** Production module — multi-stage bulk-to-packaged workflow
**Status:** Architecturally supported; no new tables required

---

## Business Scenario

**Stage 1 — Bulk chocolate production:** Produce 300 kg of bulk chocolate from raw materials (cocoa, sugar, milk, etc.). Output is a semi-finished/bulk product received into warehouse stock.

**Stage 2 — Jar packaging:** Create multiple finished-goods orders (200 g jar, 300 g jar) that draw from the same 300 kg bulk chocolate load. Each jar order consumes a portion of the bulk chocolate plus packaging components.

This is the canonical "one machine load, multiple SKUs" pattern the production lot feature was built for.

---

## Existing Capabilities (No New Tables Needed)

| Capability | File | How it maps to the scenario |
|------------|------|------------------------------|
| Production order with `lotId` | `src/types/firebase/production_orders.ts:50` | Each jar order is a member of the bulk-chocolate lot |
| Lot with `weightKg` and `allocatedWeightKg` | `src/types/firebase/production_lots.ts:77-79` | 300 kg bulk chocolate load; weight consumed tracked per order |
| Lot planned/issued quantities | `src/types/firebase/production_lots.ts:60,66` | Planned = Σ member BOM requirements; issued = actual machine charge |
| `createProductionBatch` | `src/services/ProductionService.ts:722` | Creates multiple lot-member orders in one call, with weight capacity validation |
| `checkLotCapacity` | `src/services/BatchLotCapacity.ts` | Refuses orders whose aggregate requirement exceeds remaining lot weight |
| `completeProduction` → FG receipt | `src/services/ProductionService.ts:1025` | Stage 1 order completion receives 300 kg bulk chocolate into warehouse |
| Lot detail page "add order" link | `src/modules/production/pages/ProductionLotsPage.tsx:586` | `/production/orders?create=1&lotId=<lotId>` |
| `useOrdersByLot` | `src/modules/production/hooks/useProduction.ts:96` | Lists all jar orders belonging to a bulk lot |
| `lotConsumedQuantities` | `src/lib/lotConsumption.ts` | Mass balance: what member completions actually consumed from the lot |

---

## Recommended Implementation Steps

### Step 1 — Define the bulk chocolate product

Create a product master record for "Bulk Chocolate" (semi-finished). It is a stockable product that can be both produced (Stage 1) and consumed (Stage 2).

### Step 2 — Create BOMs

| BOM | Product | Purpose |
|-----|---------|---------|
| Bulk Chocolate BOM | Bulk Chocolate | Raw materials → 1 unit bulk chocolate |
| 200 g Jar BOM | 200 g Jar | Bulk chocolate + lid + label → 1 jar |
| 300 g Jar BOM | 300 g Jar | Bulk chocolate + lid + label → 1 jar |

Each BOM must be `active`. All components must have unit conversions resolvable to stock units (`UomService.tryFactorToBase`), otherwise completion will refuse.

### Step 3 — Stage 1: Produce the bulk chocolate

1. Create a production order: product = Bulk Chocolate, quantity = 300 (kg), BOM = Bulk Chocolate BOM.
2. Approve and start the order (takes a material hold on components).
3. Complete the order: `producedQuantity = 300`, `warehouseId` = production warehouse.
4. `completeProduction` receives 300 kg bulk chocolate into the warehouse as finished goods. Stock level for Bulk Chocolate now shows 300 kg available.

### Step 4 — Create the production lot

1. Open Production → Lots → Create lot.
2. Name: e.g. "Bulk Chocolate Mix – 300 kg". `weightKg = 300`.
3. Save. The lot is now a `planned` container with 300 kg capacity.

### Step 5 — Stage 2: Create jar orders as lot members

Two options:

**Option A — Batch creation (recommended):** Use `createProductionBatch` with `lotId` and lines:
- `{ productId: '200g-jar', bomId: '200g-jar-bom', quantity: 1000 }`
- `{ productId: '300g-jar', bomId: '300g-jar-bom', quantity: 800 }`

The service validates each BOM is active and matches its product, then checks `checkLotCapacity` against the lot's 300 kg weight and already-allocated weight. If the aggregate requirement exceeds remaining weight, creation is refused with suggested quantities.

**Option B — Individual orders:** Create each production order separately with `lotId` set. Each order's `lotPlannedQuantities` is frozen at creation from its own BOM × quantity × waste%. The lot's `allocatedWeightKg` grows as orders attach.

### Step 6 — Complete each jar order

For each jar order:
1. Approve → Start (material hold reserved from the order's warehouse).
2. Complete: `producedQuantity` = jars made, `warehouseId` = receiving warehouse.
3. `completeProduction` consumes `bomSnapshot.items × (produced + scrap) × waste` from stock and receives finished jars into inventory.

The lot's `consumed` column (from `lotConsumedQuantities`) tracks what member completions actually drew, compared against `issuedQuantities` (what the operator charged the machine with).

---

## Data Flow Diagram

```
Stage 1                              Stage 2
───────                              ───────
Raw materials                        Bulk chocolate (300 kg)
   │                                     │
   ▼                                     ▼
[Production Order: Bulk Chocolate]   [Production Lot: 300 kg]
   │                                     │
   ▼ (complete → FG receipt)             ▼
Warehouse: Bulk Chocolate 300 kg   [Orders: 200g jar, 300g jar]
   │                                     │
   └────────── consumed by ──────────────┘
                (lot weight check)
```

---

## Acceptance Criteria

- [ ] Bulk chocolate order completion adds 300 kg to warehouse stock as finished goods.
- [ ] Lot creation accepts `weightKg = 300` and tracks `allocatedWeightKg`.
- [ ] `createProductionBatch` with `lotId` creates multiple jar orders linked to the lot.
- [ ] Orders whose aggregate BOM requirement exceeds remaining lot weight are refused with suggested quantities.
- [ ] Completing each jar order consumes bulk chocolate from stock and receives jars into inventory.
- [ ] Lot detail page shows planned vs issued vs consumed per component, with variance.
- [ ] Closing the lot requires all member orders to be terminal.
- [ ] Audit trail records who created the lot, who started it, and who completed each member order.

---

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| Operators attach more jar orders than the 300 kg can support | `checkLotCapacity` in `createProductionBatch` refuses over-allocation; per-order attach also validated |
| Bulk chocolate consumed but jars not yet produced (WIP stranded) | Lot remains `in_progress` until all members terminal; short-close available per order |
| Wrong BOM version used for a jar order | `bomSnapshot` frozen at order creation; service requires `bom.status === 'active'` |
| Unit mismatch between recipe (kg) and stock (g) | `assertBomUnitsResolvable` refuses lines with no resolvable unit conversion |
| Completion into different warehouse than the hold | `startProduction` voids the hold if completion warehouse differs; draw proceeds against actual stock |

---

## Files to Touch (if customizing further)

- `src/modules/production/pages/ProductionLotsPage.tsx` — lot creation UI (already supports weightKg)
- `src/modules/production/pages/ProductionOrdersPage.tsx` — order creation with lot picker (already supports `lotId`)
- `src/services/ProductionService.ts:722` — `createProductionBatch` (already supports multi-order lot creation)
- `src/services/BatchLotCapacity.ts` — weight capacity check (already implemented)
- `src/lib/lotConsumption.ts` — mass balance (already implemented)

**No new collections, types, or services are required.** The two-stage chocolate workflow is implementable entirely with existing production-order, production-lot, and BOM machinery.
