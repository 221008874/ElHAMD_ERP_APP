# Production Journey Audit — ELHAMD ERP

**Status:** Draft for review · **Type:** Documentation-only (no code, rules, or business-logic changes)
**Scope:** The Production module's user journey and information architecture. This audit is deliberately separate from (a) the Firestore security-rules remediation and (b) the two-stage chocolate E2E validation, both of which remain separate workstreams.
**Design invariant preserved throughout:** *Physical inventory* (the 300 kg of bulk chocolate received into warehouse `stock_levels`) and the *Production lot* (a planning/capacity container that groups orders and tracks machine-load weight) are two distinct concepts and must never be presented as one.

---

## 1. Why this audit exists

A prior operation-clarity audit (`src/modules/production/operations-clarity-audit.md`) rated the module "Good ✅" by measuring per-operation clarity: button labels, confirmation dialogs, disabled reasons, and empty/error guidance. That lens found the individual operations understandable.

This audit asks a different question: **can a production operator follow the end-to-end journey without being told how the system is modeled?** The answer is no — not because buttons are unclear, but because two different things (physical stock and the planning lot) are collapsed into one mental model, and the journey has no guided entry points or parent/child structure.

---

## 2. Current production navigation and journey

### 2.1 Navigation (evidence)

`src/app/navigation.ts:78-92` renders Production as **eight flat siblings** under a single "العمليات والتصنيع" group:

- Production Dashboard
- Boms
- Orders
- Lots
- Work Centers
- Routings
- MRP
- Capacity

There is no Production Overview, no parent→child batch structure, and no entry point for "create finished products from a completed bulk batch."

### 2.2 What the pages actually do

- **Orders** — list + create/approve/start/complete/short-close/cancel inline actions (see `operations-clarity-audit.md` for the per-operation detail). The multi-order batch dialog (`BatchOrderDialog.tsx`) is mounted here (`ProductionOrdersPage.tsx:1130`): pick an existing lot plus multiple BOM/product lines, and it checks weight capacity via `checkLotCapacity`. This is the closest thing to a packaging flow, but it is a generic form on the Orders page — not framed as "from a completed bulk batch," and it does not show the producing bulk order as the parent.
- **Lots** — `ProductionLotsPage.tsx` exposes create/start/complete/cancel lot and weight correction. The lot detail dialog computes planned-vs-issued-vs-consumed mass balance (`lotWeightVariance`, `lotConsumedQuantities`).
- **Detail** — `ProductionOrderDetailPage.tsx` carries richer completion context and a variance/BOM warning (e.g. `:731`), but still surfaces per-order fields.

### 2.3 The two concepts, as the code actually models them

| Concept | What it is | Where it lives | Touches stock? |
|---|---|---|---|
| **Physical inventory** | Finished bulk quantity received into warehouse stock (e.g. 300 kg) | `stock_levels` (e.g. `PRODUCT_BULK–WAREHOUSE`) | Yes — this is the stock |
| **Production lot** | A machine-load grouping of member orders; planned/issued/consumed component weights and a weight capacity (`weightKg`, `allocatedWeightKg`) | `production_lots` | **No** |

Evidence that the lot does not represent physical inventory:

- `src/types/firebase/production_lots.ts:6-31` — the lot is "ONE material load charged into the machine," and explicitly: *"Deliberately NOT here: stock decrements, journal entries… `stock_lots` is a different concept — inventory batch traceability."*
- `ProductionLotsPage.tsx:210` — *"the lot itself never moves stock"*; mass balance is derived from each member order's frozen BOM snapshot.
- `ProductionLotService.ts:51-62` — each order completion consumes normally and posts its own F1–F5; the lot's issued weights are additive bookkeeping only, leaving stock levels, WIP and valuation unchanged.

**Consequence:** completing a 300 kg bulk order puts 300 kg into plain `stock_levels`. Creating a 300 kg lot does **not** bind that lot to that physical stock — it only sets a weight budget that packaging orders allocate against. The two must be shown separately (see §5, §7).

---

## 3. Evidence-backed UX problems

Each item is tied to a file/line. Severity: P0 = blocks the journey or misleads on inventory; P1 = significant friction/confusion; P2 = polish/consistency.

| # | Problem | Evidence | Impact | Severity |
|---|---|---|---|---|
| 1 | Physical stock and production lot are presented as one concept; operators cannot tell which number is stock vs capacity | `production_lots.ts:6-31`, `ProductionLotsPage.tsx:210`, `ProductionLotService.ts:51-62` | Misleading capacity/inventory reading; traceability gap (see §9) | **P0** |
| 2 | No "Create Finished Products from a completed bulk batch" entry point; packaging is a generic multi-order form on Orders | `BatchOrderDialog.tsx`, mounted `ProductionOrdersPage.tsx:1130`; nav `navigation.ts:78-92` | Operator must know to hunt for a lot and manually map bulk→jars | **P0** |
| 3 | No parent bulk order → child packaging orders relationship shown | Batch dialog takes a lot, not the producing order; no parent/child display | Multiple orders hard to reconcile as one batch | **P1** |
| 4 | Material/availability checked only at commit/start, not pre-flight in planning | `BatchOrderDialog` capacity check runs at creation; stock shortage throws at `ProductionReservationService.reserve` (`ProductionService.startProduction`) | Shortage discovered late; rework/back-and-forth | **P1** |
| 5 | Technical terminology surfaced to operators: `lotId`, `allocatedWeightKg`, `lotPlannedQuantities`, `issuedQuantities` | `ProductionLotsPage.tsx` lot detail; `production_lots.ts` fields | Cognitive load; operators shouldn't see data-model fields | **P1** |
| 6 | Completion does not summarize inventory impact in business terms (received → consumed → remaining) | Complete dialog describes accounting/consequences (`operations-clarity-audit.md` §1) but not a stock/consumption summary | Operator/warehouse can't see what happened to inventory | **P1** |
| 7 | Statuses are not mapped to "what do I do next"; lot capacity state isn't an action | nav/pages; lot statuses planned/in_progress/completed/cancelled | Passive status reading instead of guided next step | **P2** |
| 8 | Cross-page jumps (Boms→Orders→Lots) with no transition guidance | `navigation.ts:78-92` flat siblings | Disconnected journey | **P2** |

Note: the per-operation clarity in `operations-clarity-audit.md` is generally good; the problems above are about **journey structure and the stock/lot distinction**, not about missing confirmation dialogs.

---

## 4. Current versus proposed user journeys

### 4.1 Current (as-is)

1. Planner: open Boms/Orders/MRP → create order form → commit (no pre-flight availability).
2. Approver: approve on Orders list → Start (material reservation; failure = raw stock error).
3. Operator: Start/Complete per order; enter consumption/output/scrap; completion posts F1–F5 and receives FG.
4. Supervisor: open Lots page to inspect machine-load weights; jump between Orders and Lots; no aggregate batch view.
5. Packaging (when needed): on Orders, open multi-order batch dialog, manually pick a lot and product lines, check weight, create child orders.

### 4.2 Proposed (task-oriented, stock/lot preserved)

Five phases, each an action rather than a page:

1. **Planning** — select product/BOM/quantity/date/warehouse; pre-flight shows material availability and shortages *before* commit.
2. **Approval & material preparation** — review materials/shortages/approval; approve; reserve; clear status to "ready to start."
3. **Execution** — start; record actual consumption, output, scrap, progress; progress tied to the batch/machine load where applicable.
4. **Quality & completion** — inspections where required; complete; **show an explicit inventory-impact summary** (received / consumed / remaining) before the receipt is final.
5. **Tracking & reconciliation** — consumption, output, variance, waste, history; batch view with parent bulk → child packaging orders.

**Bulk → packaging (chocolate):** open completed bulk batch → hero shows *physical stock* (300 kg, source: completed bulk order) AND a *separate* packaging-capacity/lot panel → "Create Finished Products" → choose 200 g × 1,000 and 300 g × 300 → live projection (292.9 kg planned / 7.1 kg remaining vs physical stock, 1% waste) → confirm → create one child order per product parented to the bulk batch → track each independently and see combined consumption.

---

## 5. Chocolate bulk-to-packaging scenario (illustrative)

Assumptions: 1% waste on both products; bulk chocolate 200 g/jar and 300 g/jar.

| Item | Calculation | Result |
|---|---|---|
| 200 g jar × 1,000 | 1,000 × 0.2 kg × 1.01 | 202.0 kg |
| 300 g jar × 300 | 300 × 0.3 kg × 1.01 | 90.9 kg |
| Planned consumption | 202.0 + 90.9 | **292.9 kg** |
| Physical stock available (bulk) | — | 300 kg |
| Remaining vs physical stock | 300 − 292.9 | **7.1 kg** |
| Verdict | 292.9 ≤ 300 | Within physical stock |

**Critical labeling rules:**
- The **300 kg is physical stock** ("Available in stock · Source: completed bulk production order"). It is **not** remaining production-lot capacity.
- The **production lot** has its own allocation/consumption/remaining figures and is validated **separately**. The mockup must not present 300 kg as lot capacity.
- The 292.9 / 7.1 projection is against physical stock availability; lot capacity is a separate, independently validated number.
- Figures are illustrative (1% waste); real availability and lot capacity must be validated against live data before confirmation.

See the companion mockup ("Create Finished Products") for the intended layout.

---

## 6. Role-based workflows

| Role | Phase focus | What they see / do | Key guardrail (unchanged) |
|---|---|---|---|
| **Planner** | 1 Planning (+2 prep) | Product/BOM/quantity/date/warehouse; pre-flight material & shortage view; create order | Cannot approve own order (segregation of duties) |
| **Approver** | 2 Approval | Review materials/shortages/approval; approve; release to start | Two-person control; cannot approve creator |
| **Operator** | 3 Execution (+4 completion input) | Start; record consumption/output/scrap; complete with warehouse + quantities | Cannot approve; production:write + inventory:write for inventory steps |
| **Warehouse Supervisor** | 4 Receipt + 5 Tracking | Receive FG; reconcile consumption vs stock; review variance/waste; batch history | Inventory posting controls; segregation of duties |

The redesigned journeys keep these role boundaries and the existing permission model; only presentation and entry points change.

---

## 7. Terminology improvements

Replace data-model/technical terms in operator-facing UI with business language:

| Current (technical) | Proposed (business) |
|---|---|
| Production lot (capacity container) | "Machine load" or "Packaging batch" (context-dependent) — **never** presented as stock |
| `allocatedWeightKg` / `lotPlannedQuantities` | "Planned bulk required" / "Allocated to this batch" |
| `issuedQuantities` | "Weighed charge at start" |
| `lotId` on an order | "Batch" (the grouping), distinct from "Stock" |
| `stock_levels` / available quantity | "Available in stock" / "On hand" |
| F1–F5 journal entries | Hidden from operator; surfaced as "cost/material impact" summaries only |
| "Short close / early close" | "Early close (unproduced balance)" |

Rule: whenever a number could be misread as inventory, label its source explicitly — **"Physical stock"** vs **"Production lot capacity."**

---

## 8. Missing entry points and workflow transitions

1. **Completed bulk batch → Create Finished Products** (P0). Entry point on the completed bulk order/batch; creates child orders parented to it.
2. **Pre-flight material check in Planning** (P1). Show shortages/availability before the order form commits.
3. **Parent/child batch view** (P1). Completed bulk → its packaging orders, with combined consumption and remaining.
4. **Completion inventory-impact summary** (P1). Received / consumed / remaining before final receipt.
5. **Status → next-action guidance** (P2). Each status suggests the next role/action.
6. **Cross-page transitions** (P2). Boms→Orders→Lots with contextual hand-offs; eventually a Production Overview hub.

---

## 9. Inventory traceability — architectural decision (separate approval)

This audit does **not** change `stock_lots` or introduce physical batch numbers. The following are product/traceability decisions requiring separate approval, not interface changes:

- Do we need **physical batch numbers** on received bulk stock?
- Must every packaged jar be traceable to its original bulk production batch?
- Should inventory movements carry a **source production-order reference**?

These affect manufacturing traceability and data model, not just UI. Recommendation: decide these separately; the production lot remains a planning/capacity container unless and until a physical-batch model is approved.

---

## 10. Recommendations (prioritized)

**P0 — do before any UX build**
1. Preserve and clearly separate **physical stock** vs **production lot** everywhere (labels, panels, numbers). (`production_lots.ts`, `ProductionLotsPage.tsx:210`)
2. Add a **"Create Finished Products from completed bulk batch"** entry point that creates parented child orders. (`BatchOrderDialog.tsx`, `ProductionOrdersPage.tsx:1130`)

**P1 — next**
3. Parent/child batch view (bulk → packaging orders, combined consumption/remaining).
4. Pre-flight material/shortage check in Planning.
5. Completion inventory-impact summary (received/consumed/remaining).
6. Terminology replacement (§7); hide data-model fields from operators.

**P2 — polish/consistency**
7. Status → next-action guidance.
8. Cross-page transitions / Production Overview hub.
9. Confirm the inventory-traceability decisions (§9) separately before any `stock_lots` work.

---

## 11. Explicit separation: UX vs backend

This audit is **documentation-only**. It proposes no changes to:

- Firestore security rules, or the two-stage chocolate E2E / rules remediation (separate workstream).
- Approval gates, segregation-of-duties, reservation logic, costing (F1–F5), fiscal locks, or BOM snapshot behavior.
- `stock_lots` / physical-batch traceability (separate architectural decision, §9).

Any future implementation must be a separate plan that keeps business rules and accounting controls intact while changing navigation, labels, entry points, and presentation only.

---

## Appendix — key references

- `src/app/navigation.ts:78-92` — Production nav (8 flat siblings)
- `src/modules/production/components/BatchOrderDialog.tsx` — multi-order batch / capacity check
- `src/modules/production/pages/ProductionOrdersPage.tsx:1130` — batch dialog mount
- `src/modules/production/pages/ProductionLotsPage.tsx:210` — "the lot itself never moves stock"
- `src/types/firebase/production_lots.ts:6-31` — lot = machine load; not stock/JE; `stock_lots` is inventory traceability
- `src/services/ProductionLotService.ts:51-62` — ledger unchanged; each order posts its own F1–F5
- `src/modules/production/operations-clarity-audit.md` — per-operation clarity (prior audit; does not cover journey/stock-lot distinction)
