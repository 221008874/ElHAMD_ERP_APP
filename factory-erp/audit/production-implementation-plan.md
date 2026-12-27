# Production UX ‚Äî Implementation Plan (Phased)

**Status:** Approved direction (UX spec approved); this is the phased implementation plan.
**Type:** Plan only ‚Äî no code, rules, or business-logic changes are made by this document.
**Governing principle:** Incremental, journey-validated delivery. Do not build the whole Production module at once. Each phase is validated with realistic operator scenarios before the next starts.
**Preserved unchanged:** Approval gates, segregation of duties (no self-approval), BOM snapshots, fiscal locks, reservation/costing logic (F1‚ÄìF5), and Firestore security rules. The Firestore security / E2E remediation remains a **separate workstream**.
**Out of scope here:** `stock_lots` / physical-batch traceability ‚Äî a separate architectural decision requiring its own approval.

---

## Cross-cutting requirements (apply to every phase)

1. **Physical stock vs production lot are never conflated.** Physical stock = warehouse `stock_levels` (e.g. 300 kg). Production lot = planning/capacity container (`weightKg` / `allocatedWeightKg`). Labels and panels must state the source of every number.
2. **Two independent validations before order creation:**
   - Physical stock checked against the actual warehouse + product (on-hand, not a projection).
   - Production-lot capacity checked independently (its own allocation/consumption).
   - Both must pass before any packaging order is created.
3. **Projected consumption includes BOM waste factors.** Every planned quantity is `qty √ó (1 + waste%)`; show the waste explicitly rather than a net figure.
4. **Atomicity:** failed order creation must not leave partially created packaging orders. All-or-nothing (single transaction / rollback); on failure, no orphan child orders and a clear error.
5. **Planned vs actual consumption are distinct UI concepts.** Planned = projected from BOM √ó qty √ó waste. Actual = from completed material issues / consumption postings. Never present one as the other.
6. **Projected remaining vs actual remaining are distinct.** "Projected remaining (before production)" is a plan figure. "Actual remaining" is calculated from completed material issues / stock movements after production. The 7.1 kg figure is a projection, not an inventory balance.
7. **Approval and segregation-of-duties intact** throughout (planner cannot approve own order; two-person control preserved).
8. **Traceability decision separate.** Whether to mint physical batch numbers / carry source production-order references on movements is a separate decision ‚Äî not implied by any UI in this plan.

---

## Phase 1 ‚Äî Production navigation and overview

**Objective:** Replace 8 flat siblings with task-oriented navigation and a "what needs attention today" overview. No workflow logic changes.

**Scope**
- New Production Overview hub: attention list (approvals pending, orders ready to start, lots needing attention, exceptions).
- Four task entries: Production Orders (plan/manage), Production Execution (run active), Production Batches (bulk/multi-product + create finished products), Production Reports (consumption/performance).
- Retire/redirect the flat entries; keep deep links working.

**Acceptance criteria**
- A user can see today's actionable items from Overview without knowing the data model.
- Every task entry maps to existing pages/permissions; no unauthorized access introduced.
- Navigation labels are business-friendly (no `lotId`/`allocatedWeightKg` in nav or overview).
- Existing routes/permissions unchanged for non-UI behavior.

**Backend impact:** None (navigation/labelling only).

---

## Phase 2 ‚Äî Guided production-order creation and material pre-check

**Objective:** Pre-flight material/shortage check before the order commits; guided creation.

**Scope**
- Pre-flight panel on the order form: required materials (with BOM waste factors), available stock per warehouse, shortages, and a clear block/allow state.
- "Within stock / shortage" messaging in business terms; shortage suggests options (transfer, partial, wait).
- Create order only after pre-flight passes or the planner explicitly acknowledges a shortage per existing rules.

**Acceptance criteria**
- Shortages are visible before commit, not at Start.
- Pre-flight uses BOM waste factors and shows the gross requirement.
- Creating an order with a genuine shortage follows existing approval/reservation rules (no bypass).
- Role-gated: planner sees pre-flight; approver sees the same for review; operator sees execution-relevant availability.

**Backend impact:** Read-only pre-check query; no change to create/approve/reserve logic. If pre-check must read reserved/allocated stock, it reads existing reservation data without altering it.

---

## Phase 3 ‚Äî Production execution and completion experience

**Objective:** Execution and completion communicate inventory impact in business terms; planned vs actual distinguished.

**Scope**
- Execution view: start, record consumption/output/scrap/progress; status ‚Üí next-action guidance.
- Completion dialog adds an **inventory-impact summary**: expected receipt, material consumption, scrap, and projected remaining ‚Äî clearly labeled **projected** (before posting).
- After completion, show **actual** consumption/material issues and the resulting stock position, distinguished from the projection.
- Terminology: replace technical fields with business labels; hide data-model fields from operators.

**Acceptance criteria**
- Completion shows a business summary (received / consumed / scrap / remaining), not journal-entry detail.
- Projected and actual consumption are visually and textually distinct.
- Actual remaining is derived from completed material issues, not from the projection.
- Approval/SoD unchanged; completion still enforces its existing gates.
- Terminology pass removes `lotId`/weight-field jargon from operator-facing surfaces.

**Backend impact:** Presentation/read model only; consumption and posting logic unchanged. If a summary read is added, it reads existing documents without writes.

---

## Phase 4 ‚Äî Bulk-to-finished-products workflow

**Objective:** "Create Finished Products" from a completed bulk batch, with independent physical-stock and lot-capacity validation and atomic creation.

**Scope**
- Entry point on the completed bulk batch/batch: hero shows **physical stock** (300 kg, source: completed bulk order) AND a separate **packaging/lot capacity** panel (its own figures).
- Create Finished Products: choose finished products + quantities (e.g. 200 g √ó 1,000, 300 g √ó 300).
- Live projection with BOM waste: planned consumption 292.9 kg; **projected remaining before production 7.1 kg** (clearly labeled projection, not inventory).
- Separate panel for production-lot capacity (its own allocation/consumption/remaining, validated independently).
- **Both validations must pass** before creation: physical stock vs actual warehouse+product, AND lot capacity independently.
- On confirm: create child packaging orders parented to the bulk batch, **all-or-nothing** (no partial orders on failure).
- Post-creation: track each child order independently; combined consumption/remaining panel as each completes.
- Distinguish **projected remaining** (before production) from **actual remaining** (from completed material issues after production).

**Acceptance criteria**
- 300 kg is labeled physical stock, never remaining lot capacity.
- Lot capacity shown with its own figures and "validated separately"; not derived from the 300 kg.
- Projection includes BOM waste (202.0 + 90.9 = 292.9 kg at 1% waste).
- Both validations gate creation; if either fails, no orders are created and the user is told which check failed.
- Failed creation leaves zero partial child orders (atomicity verified).
- Projected vs actual remaining are distinct; actual is computed from completed material issues.
- Parent bulk ‚Üí child orders relationship is visible; combined consumption aggregates correctly.
- Approval/SoD intact for any child-order actions.

**Backend impact:** New orchestration/UI flow; child-order creation must be atomic (single transaction or compensating rollback) ‚Äî this is the only place the plan touches creation mechanics, and it must preserve existing order/reservation rules. Lot capacity reads existing lot data without altering it.

---

## Phase 5 ‚Äî Production tracking and reconciliation

**Objective:** Batch consumption vs stock reconciliation in business terms; planned vs actual clear.

**Scope**
- Batch/tracking view: parent bulk ‚Üí child packaging orders, aggregated planned vs actual consumption, waste, variance, remaining.
- Reconcile lot (machine-load) figures against stock movements without presenting them as the same thing.
- History and exceptions; status-to-next-action guidance.

**Acceptance criteria**
- Supervisor can see "300 kg produced ‚Üí 292.9 kg planned consumption ‚Üí actual from issues ‚Üí remaining" as one story, with projected vs actual clearly separated.
- Lot figures are labeled as machine-load/planning, distinct from stock.
- Reconciliation matches existing stock/costing data (no recomputation that diverges from ledger).
- Traceability (physical batch numbers / source-order refs) is **not** introduced here ‚Äî flagged as the separate decision.

**Backend impact:** Read-only reporting/aggregation; no changes to ledger, costing, or stock logic.

---

## Sequencing and validation notes

- Phases are sequential for shared surfaces (navigation ‚Üí creation ‚Üí execution ‚Üí bulk flow ‚Üí tracking), but Phase 4's atomicity and dual-validation are the highest-risk items and should be pilot-tested with realistic operator scenarios before broad rollout.
- Validate each phase with realistic operator scenarios (planner, approver, operator, warehouse supervisor) including failure paths (shortage, lot-capacity shortfall, failed creation rollback).
- Security rules and the chocolate E2E remediation run independently and are not gated by these phases.
- Any physical-batch traceability work is a separate approved initiative.

## Traceability decision (separate approval ‚Äî not in this plan)

- Do we need physical batch numbers on received bulk stock?
- Must every packaged jar be traceable to its original bulk production batch?
- Should inventory movements carry a source production-order reference?

These affect manufacturing traceability and the data model. This UX plan does not implement them.
---

## Phase 2 ó implementation notes

- Preflight already existed as section 2 ("Ã«Â“Ì… «·„Ê«œ"): required/on-hand/shortage per component, scoped to the selected warehouse, with BOM waste included (`computeMaterialAvailability`).
- Added a **shortage summary alert** in business language that names the affected materials when any component is short, making shortages prominent before commit. Preflight remains display-only guidance ("··«” —‘«œ ›ﬁÿ° ·« Ì„‰⁄ «·Õ›Ÿ"); it does not block save, and does not consume inventory (read-only stock-level query).
- Atomicity: `createProductionOrder` writes the order, planned-order flip, lot attach and stages in one transaction (`ctx`) ó no partial single order. `createProductionBatch` (multi-order) creates orders in a loop with best-effort rollback on failure ó **not fully atomic**. This is a backend concern outside Phase 2 UX scope; if strict atomicity is required it needs a separate backend change. Documented here as a known limitation rather than changed.
- No premature stock changes: availability is read via `inventoryService.getStockLevelsByProduct` (read-only).
- Approval gates and segregation of duties are untouched.

## Known issues (retained, out of scope for Phase 2)

- `CommandPalette.test.tsx` ó "recent destinations lead the list when the query is empty" fails on a label mismatch (`√Ê«„— «· ‘€Ì·` expected vs `√Ê«„— «·≈‰ «Ã`+section label received). Verified pre-existing (reproduces on a clean stash of Phase 1). Retained in the known-issues list; to be addressed separately. Not a Phase 1/2 regression.
- Batch (multi-order) creation is best-effort rollback, not fully atomic ó see Phase 2 notes.
---

## Phase 3 ó implementation notes

- Added an **inventory-impact distinction** to the completion dialog: a row for "”Ìı” ·„ ≈·Ï «·„Œ“Ê‰ («·„«œÌ)" (physical finished-goods stock received into the selected warehouse) and a row for "«· ‘€Ì·Ì… (”⁄…  ŒÿÌÿ)" (machine-load capacity, a planning container ó not inventory). This makes the physical-stock vs production-lot distinction explicit before completion, addressing the "particularly important test" (complete a bulk order and understand what was received into warehouse inventory vs the lot's planning capacity).
- The existing completion dialog already showed planned/produced/remaining, BOM, scrap, rework, and the consequence ("” ıÕ ”» «· ﬂ«·Ì› «·›⁄·Ì… Ê ı—Õ¯· ﬁÌÊœ «·„Œ“Ê‰ Ê«· ﬂ·›…"); the new rows add the stock-vs-lot distinction without changing any control or validation.
- Material issue/consumption and planned-vs-actual consumption continue to be displayed in understandable units via the existing BOM/quantity fields; completion controls (warehouse, scrap, rework, overproduction override, idempotency key) are preserved unchanged.
- No quality, approval, or completion rules changed; no inventory/accounting writes added. Read-only clarity only.
- No `ProductionOrderDetailPage` unit test exists; verification is via `tsc --noEmit` plus the existing test suite. Adding a detail-page test is a follow-up.

## Phase 3 ó acceptance criteria (locked in)

1. Show active orders and their current production stages ó existing stages list (`useStagesByOrder`) retained.
2. Make the next required operator action obvious ó status badges + existing action buttons retained; overview (Phase 1) provides the action hub.
3. Display material issue and consumption in understandable units ó existing BOM/quantity fields; no change to units.
4. Make quality checks and completion requirements discoverable ó existing quality module + completion dialog retained.
5. Explain the inventory impact before and after completion ó added explicit physical-stock vs lot-capacity rows in the completion dialog.
6. Clearly distinguish planned consumption from actual issued quantities ó planned shown in dialog; actual recorded on completion via material issues (unchanged).
7. Preserve existing approval, quality, and completion controls ó unchanged.
