# P0 Decision Brief — Required-Quantity Precision, Lot Semantics, Production-Order Atomicity, BD-6 Display

**Status:** READ-ONLY. No implementation. No deploy. No backfill. No commit/push.
**Tree:** FROZEN. `BOM snapshot` block frozen.
**Baseline:** unit `3974/3974` (291 files) · `tsc -b` exit 0 · ESLint clean on touched files · emulator `779/783` (5 known pre-existing failures).
**BD-1:** NO-GO. `firestore.rules` relaxation prepared, NOT published. `stock_lots` unchanged. `SecurityRules.test.ts:1050` untouched.

**Priority order (approved):**

| Rank | Item | Nature |
|---|---|---|
| **P0-A** | Required-quantity rounding **+ missing UoM normalization** | Ledger misstatement |
| **P0-B** | BD-1 lot semantics (3 decisions) | Blocks rules deploy |
| **P0-C** | P0-8 A2 completion atomicity | Invariant proof |
| **P0-D** | BD-6 cost-source display (9 questions) | UI contradicts correct ledger |

P0-A outranks BD-6 because it is a wrong ledger number; BD-6 is a wrong label in front of a correct ledger.

---

# P0-A — Required-quantity rounding and unit of measure

> **This is not assumed to be "remove all rounding."** Rounding is a precision/unit-of-measure decision. Every writer, reader and existing requirement is enumerated below so the decision is made on full information, not on the shape of the available fix.

## A.1 Current behavior

Material quantity is rounded to 2 decimal places **before** it is multiplied by unit cost.

`MaterialCostingService.ts`:
```
:86   requiredQuantity = round2(item.quantity × producedQuantity × (1 + wastePercentage/100))
:99   unitCost = item.unitCost          // authority
:107  totalCost  = round2(requiredQuantity × unitCost)
:128  order total = round2(Σ line totals)   // round AFTER summing
```

`ProductionService.ts`:
```
:580  requiredQty = round2(item.quantity × (producedQuantity + scrapQty) × (1 + wastePercentage/100))
:587  aggregateByProduct → the ROUNDED requiredQty is what decrements stock
```

Both writers round identically, so **consumption and costing agree**. That agreement is why the error is invisible — there is no divergence for any cross-check to trip.

Rounding is applied at inconsistent boundaries elsewhere:
- `MaterialCostingService:128` rounds **after** summing line totals.
- `ProductionService.bomTotalCost:187-192` rounds the **sum once**.
- `bomCostSheet.ts:67-69 / :93` keeps **full precision by design** (documented as deliberate).
- `ProductionOrderForm:263` preview is **unrounded**.
- `BomForm:77-83` applies **no rounding** on input.

## A.2 Evidence (verified numerically)

```
qty 0.005 × 13 units × 1.03 waste, unitCost 1234.56
  requiredQty raw      : 0.06695
  requiredQty rounded  : 0.07        ← quantity rounded FIRST
  LEDGER books         : 86.42
  cost sheet / preview : 82.65
  over-booking         : 3.77        (+4.6%)

qty 0.004 × 50 × 1.03, unitCost 50
  ledger books         : 2.50
  cost sheet would show: 2.68
```

**Collapse case:** any per-unit quantity below `0.005` rounds to `0`. The line then:
- consumes **nothing** (`requiredQty: 0` written to stock), and
- books **`0.00` cost**,

while the factory-facing cost sheet shows it costing real money. A line the shop floor reads as material books nothing.

**Not theoretical for this codebase:** `bomCostSheet.test.ts` fixtures already contain `quantity: 0` lines.

## A.3 Missing UoM normalization (compounding defect)

`UomService.ts` provides `toBaseQuantity` / `convertQuantity` / `baseUnitOf`. **Neither `MaterialCostingService` nor `ProductionService` calls them** (verified: zero references in either file).

Consequence: `item.quantity` is consumed **raw, in whatever unit the BOM author typed**, and decremented against `stock_levels`, which is maintained in **base units**. If a BOM line is authored in `kg` while stock is tracked in `g`, consumption is wrong by a factor of 1000 — and no rounding decision fixes that.

**These two defects interact and must not be conflated:**
- **A1 — precision:** rounding before multiplication distorts the economic value.
- **A2 — unit:** missing normalization can make the magnitude wrong by an order of magnitude *before* rounding is ever reached.

A2 can also *create* A1's trigger condition: an author who discovers stock is in grams may enter `500`, which makes the rounding problem vanish for that line — masking A1 rather than fixing it.

## A.4 Business invariant affected

1. **Cost fidelity** — booked material cost must equal the economic value of material actually consumed.
2. **Ledger/document agreement** — the cost sheet and preview the operator signs must equal what the ledger books.
3. **Stock accuracy** — `stock_levels` must reflect true consumption.
4. **Unit consistency** — all quantities must be in base units before arithmetic.
5. **Reproducibility** — the same BOM + same output must always book the same cost.

Invariants 1–3 are currently **violated**. Invariants 4–5 are currently **undefended**.

## A.5 Options

| # | Option | Description |
|---|---|---|
| **1** | No rounding | Carry full float precision for `requiredQty`; round only at presentation. |
| **2** | Round monetary only | Keep `requiredQty` exact; round `totalCost` and the order total at 2dp. |
| **3** | Round quantity at higher precision | e.g. 4–6 dp instead of 2dp, before multiplication. |
| **4** | Round after multiplication | `round2(qty × unitCost)` per line, unrounded quantity for consumption. |
| **5** | Normalize UoM first, then decide | Apply `toBaseQuantity` before any arithmetic; decide rounding only after the magnitude is trustworthy. |
| **6** | Reject sub-minimum quantities | Validation refuses BOM lines whose required quantity cannot be represented at stock precision. |
| **7** | Hybrid: 5 + 2 | Normalize to base units, carry exact quantity, round money only, and reject quantities below the product's stock precision. |

## A.6 Consequence of each

- **1** — removes economic distortion; **but** pushes float noise into `stock_levels` and movements, and leaves the ledger/document divergence at the preview boundary (preview already unrounded, so this actually *aligns* them). Does not address A2.
- **2** — ledger and cost sheet agree to the cent; stock stays exact. Introduces the question of whether stock tolerates arbitrary decimals. Does not address A2.
- **3** — reduces but never eliminates distortion (a 1e-6 line still collapses); adds a new magic constant. Does not address A2.
- **4** — guarantees money is right per line; **consumption and costing then use different quantities**, breaking the invariant that currently makes the error invisible — a *new* class of divergence to police. Does not address A2.
- **5** — fixes the dominant defect first. Correct ordering: you cannot reason about precision while the magnitude may be 1000× wrong.
- **6** — converts a silent misstatement into a loud validation failure; may block legitimate fractional work (grams, litres, m²).
- **7** — most complete; largest scope; requires deciding stock precision per product, which is itself a UoM decision.

## A.7 Recommended decision

**Resolve A2 before A1, and do not choose a rounding constant until the magnitude is trustworthy.**

Recommended: **Option 7**, sequenced in two commits —

1. **A2 first:** normalize BOM quantities to base units via `UomService.toBaseQuantity` in both `MaterialCostingService` and `ProductionService`, with a defined fallback when no conversion exists. Do not change any rounding constant in this step.
2. **A1 second:** carry exact `requiredQty`, round **money only** (Option 2), and reject BOM quantities that cannot be represented at the product's stock precision (Option 6) rather than silently booking zero.

Rationale: Option 1 alone ("no rounding") is the tempting answer and is **wrong on its own** — it leaves A2 fully intact, and a 1000× unit error dwarfs a 4.6% rounding error. Conversely any rounding change made before A2 is a decision made on untrustworthy numbers.

**Open sub-decision required:** per-product stock precision (decimal places permitted in `stock_levels`), which is a UoM policy question, not a rounding one.

## A.8 Tests required (before any fix lands)

1. Unit: `requiredQty` for a BOM line with `quantity < 0.005` must **not** collapse to 0 — must be rejected or carried exactly.
2. Regression: the `0.005 × 13 × 1.03 × 1234.56` case must book **82.65**, matching the cost sheet.
3. Invariant: for any BOM, `Σ(lineTotal from bomCostSheet)` equals the posted journal `totalDebit` within 0.01.
4. Invariant: `requiredQty` written to `stock_levels` equals the quantity used in costing, for every line.
5. UoM: BOM authored in a non-base unit with a defined conversion produces base-unit consumption; without a conversion, behaviour is defined and tested (not silent).
6. UoM: two products with different base units (`g` vs `kg`) do not cross-contaminate.
7. Boundary: quantities exactly at `0.005`, `0.004`, `0.0051` produce documented, intended results.
8. Rounding-boundary consistency: line-by-line rounding vs sum-then-round agree within tolerance for a multi-line BOM.

---

# P0-B — BD-1 lot semantics (blocks rules deploy)

Three decisions. **None is a sign check.** The blocking observation is that live code contains write paths that violate the intended invariant, and after the `stock_levels` relaxation those paths become reachable with `stock_lots` still forbidden — a genuine dead end.

**Framing:** BD-1 removes the last service-side guard for negative stock. That is safe **only if** the final gate is correct. Today it is not: `postPurchaseReturn` can write a negative lot, and it would be stopped solely by a rule that BD-1's own semantics make incoherent.

## B.1 Decision #3 — service-side guard for negative stock

**Current behavior:** `InventoryTransactionService.resolveNegativeStockAllowed` reads policy and fails closed on warehouse-read failure. There is **no** service-side guard preventing an actual negative stock write. `firestore.rules` is the sole enforcement point. `stock_levels` validates the invariant on write; `stock_lots` forbids negative outright.

**Evidence:** verified — no service-layer quantity assertion exists. `postPurchaseReturn` computes a negative lot quantity from available stock; under the current permissive `negativeStockPolicyAllows` policy that quantity reaches the write.

**Invariant affected:** no stock document may ever hold a negative quantity.

**Options:**
1. Keep rules as the sole gate (current). Fastest; no service change; relies entirely on rules correctness.
2. Add a service-side pre-write assertion mirroring the policy. Defence in depth; catches the bug in tests rather than in production.
3. Service asserts **and** rules assert. Strongest; two places to keep in sync.

**Consequence:** Option 1 leaves a known reachable defect (purchase return → negative lot) protected only by a rule that BD-1 intends to relax. Option 3 is the only configuration where the "never negative" invariant survives BD-1 with confidence.

**Recommended:** **Option 3** — but sequenced *after* B.2/B.3 define the intended lot semantics, so the assertion encodes the decided rule rather than the current accidental one.

**Tests required:** parameterized negative-write matrix across all stock-writing services (purchase return, sale return, adjustment, transfer, scrap, maintenance); rules-level proof that each is rejected; proof that an allowed negative (`allowNegativeStock`) is not blocked by the service assertion.

---

## B.2 Decision #4 — `blockedQuantity`

**Current behavior:** `stock_levels` has four availability terms: `available = quantity − reserved − quarantined − blocked`. The **rules validator only checks the three-term formula** (`quantity ≥ reserved + quarantined + blocked`); the **service clamps** quantity, reserved, quarantined and quality, but **never `blocked`**. Nothing in the system produces or consumes `blockedQuantity`.

**Evidence:** verified asymmetry between `InventoryService.nextLotState`, `LotService.applyLotHold`, `QualityService` (clamps quarantine / hold / quality, not blocked), and `firestore.rules` (`validStockBalanceInvariant`). `blocked ≡ quarantined` in effect. Product type is undefined in all three services.

**Invariant affected:** availability must reflect every reason stock cannot be issued. Today two identical reasons are modelled separately while a third (`blocked`) is dead.

**Options:**
1. Delete `blockedQuantity`. One concept, one field; removes the dead term and the clamping asymmetry.
2. Define `blocked` as "administratively blocked, not quality-blocked" and give it a producer. Adds a real capability; requires specifying who blocks and why.
3. Keep as inert reserved-for-future. Zero cost; leaves the asymmetry documented and unenforced.

**Consequence:** Option 1 is a schema change touching every stock writer and the rules validator. Option 2 is a feature with no current requester — YAGNI risk. Option 3 keeps a landmine: the rules validate a term the service never maintains, so a future `blocked` write would pass validation and be silently ignored by every reader.

**Recommended:** **Option 3 for BD-1 (do not block the deploy on it), with Option 1 tracked as separate cleanup.** `blockedQuantity` has no producer today, so it cannot cause a live misstatement. It must be recorded in the schema as inert so nobody treats it as functional.

**Open question for the decision pass:** does any business process intend to use `blockedQuantity`? If yes → Option 2. If no → schedule Option 1.

**Tests required:** if Option 3 — a test asserting no service writes `blockedQuantity`, so its inertness is enforced rather than assumed.

---

## B.3 Decision #7 — do serials follow lot holds?

**Current behavior:** serial tracking and lot tracking are **completely independent**. `applyLotHold` writes lot status and sets `availableQuantity = 0` on the lot. It does **not** touch serials. `QualityService` is similarly lot-scoped. MRP/FEFO, `nextLotState` and traceability have no hold-aware serial behaviour.

**Evidence:** verified — no linkage exists in any direction.

**Invariant affected:** if a lot is held for quality reasons, every serial in that lot should be equally un-issuable. Today it is not, so a held lot's serials can still be issued through the serial path.

**Options:**
1. Document serials as out of scope for holds. Zero code; the gap is real and accepted.
2. Make `applyLotHold` cascade to the lot's serials. Correct-by-construction; requires a serial status field and a query per hold.
3. Add a shared "issue eligibility" concept both paths consult. Architecturally cleanest; largest change.

**Consequence:** Option 1 leaves a genuine traceability hole — a quality hold can be bypassed via serial issuance. Option 2 is a contained fix but must also handle hold **release** (un-blocking serials symmetrically), which is where such fixes usually leak. Option 3 touches every issuance path.

**Recommended:** **Option 1 for BD-1, Option 2 as a scoped follow-up.** BD-1 must not be held hostage to serial/lot unification. But the hole must be recorded explicitly as a known quality-control gap, because "a quality hold can be bypassed via the serial path" is the kind of finding that must not be lost by deferral.

**Tests required (Option 1):** a test asserting the current behaviour so the deferral is pinned — i.e. that a held lot's serials remain issuable — so the gap cannot silently change.

---

## B.4 Compounding findings (must be decided with B.1–B.3)

1. **`InventoryService.nextLotState` is policy-unaware.** It computes the next lot quantity without reference to the negative-stock policy. A service-side assertion (B.1 Option 3) must therefore either extend to `nextLotState` or be bypassed by it.
2. **FEFO excludes `availableQuantity <= 0`** — it filters rather than errors. If a negative balance is legitimately allowed, FEFO will silently skip that lot. Correct, but undocumented coupling.
3. **`availableQuantity = quantity − reserved − quarantined`** while the rules check a different three-term formula on `stock_levels`. The lot-level and stock-level availability models are **not the same formula**. This is the root cause of the clamping asymmetry in B.2 and must be reconciled.
4. **`postPurchaseReturn` negative-lot write** — the reachable defect that makes BD-1 a dead end.

**Recommendation:** decide B.1/B.2/B.3 first; findings 1–3 are consequences and should be resolved as part of whichever options are chosen, not separately.

---

# P0-C — P0-8 A2 completion atomicity (deliberately separate)

> Kept separate from P0-A. Both are costing correctness, but they are **different invariants** and must not be merged.

**Current behavior:** `ProductionService.completeProduction` runs one transaction at `:695`. Zero-cost events intentionally create no journal entry. Costing is computed *before* the transaction (`:600` "PRE-COMPUTATION PHASE").

**Evidence:** single transaction exists; the open question is whether a failure **after** the inventory/order writes rolls back all of them.

**Invariant affected:** completion is atomic — order status, inventory movements, journal entry and audit either all commit or none do.

**Options:**
1. Add fresh-state divergence assertion (post-commit read-back comparing expected vs actual).
2. Forced-retry proof (inject a failure at each write point; assert no partial state).
3. Both.

**Consequence:** these are **proof** obligations, not code changes — unless a failure is found, in which case the transaction must be restructured.

**Recommendation:** **Option 3** — the two together distinguish "the transaction works" from "the transaction works and we can prove it."

**Explicitly forbidden:** implementing `if (totalProductionCost <= 0) throw`. Zero-cost completions are intended behaviour.

**Tests required:** (1) fresh-state assertion after a normal completion; (2) forced failure injected at each write point in the transaction, asserting full rollback of order + stock + journal + audit; (3) a zero-cost completion test proving it succeeds and creates no journal entry.

---

# P0-D — BD-6 cost-source display (9 questions)

**Ledger status: correct.** There is exactly one authoritative production material cost — `BomItem.unitCost`, resolved from the order's frozen `bomSnapshot`.

Verified: `MaterialCostingService.ts:99` — `const unitCost = item.unitCost;`, no product read, `costSource` hard-coded `'bom_snapshot'`. Enforced in four independent places: the costing service, the shared `resolveOrderCostBasis`, `firestore.rules` write-once enforcement, and `BomRevisionService` now routing through `validateAndTotalBomItems`. **The `approveRevision` bypass is closed on every write path.**

**Correct and must not be undone:**
- `ProductionOrderService.create`: throws if the active BOM has no usable cost. Verified.
- `BomRevisionService.approveRevision`: validates every line. Verified.
- `MaterialCostingService`: throws when `unitCost` is undefined/null/non-finite/negative; explicit `0` passes. Verified.
- `ProductionService` writes the snapshot into `bomSnapshot` at creation. Verified.
- `Product.costPrice` does **not** reprice an existing BOM. Verified — the agent confirmed no such path.

**Correction to an earlier premise:** `BomForm.tsx:132-148` was previously described as built against the old precedence. **That was wrong.** It correctly frames the master cost as a *suggestion* (*"مقترحة من تكلفة المنتج"* :143, *"…ستُحفظ وتُستخدم كما هي"* :146) and names the formula cost as the one used (*"مستخدمة: تكلفة القائمة"* :147). This is precisely the legitimate authoring aid. `BomForm` is **correct**.

## D.1 — Cost-sheet annotation asserts the opposite of the truth (**highest severity in P0-D**)

**Current behavior:** `BomCostSheetDialog.tsx:182-183` renders, when the master cost differs from the line cost:
> tooltip: *"تكلفة المنتج في سجل المنتج تختلف عن التكلفة المحفوظة في البند، **والتكلفة المستخدمة في الاحتساب هي تكلفة المنتج**"*
> visible: *"الحالي (**يُستخدم عند الاحتساب**): X"*

while `MaterialCostingService.ts:99` books `item.unitCost`. The justification comment at `:154-156` asserts the false precedence, and **`BomCostSheetDialog.test.tsx:92-99` locks the claim in**.

Its sibling branch at `:187-188` says the opposite: *"لا يوجد تكلفة مسجلة في سجل المنتج — تُستخدم التكلفة المحفوظة في البند"* (*no product cost recorded — the line's stored cost is used*). **The dialog contradicts itself two lines apart.**

**Invariant affected:** a document the app presents as printable and signed must not misstate which figure will be booked. Severity is raised by print/signature use, not by financial effect — the ledger is correct.

**Options:**
1. **Delete the annotation entirely.** (User's stated preference.)
2. Reword to "differs from the master price" with no claim about which is used.
3. Keep and correct.

**Consequence:** Option 1 is cleanest — the master cost has no business meaning in a cost calculation, and removing it eliminates the ambiguity permanently. Option 2 preserves a useful drift signal. Option 3 preserves a claim that must be kept true forever.

**Recommended:** **Option 1 — delete.** Rationale: the annotation's only content is a false claim plus a drift hint; the drift hint is not needed for costing, and any surviving text risks re-introducing the confusion. **`BomCostSheetDialog.test.tsx:92-99` must change with it**, or the next refactor will restore the lie.

**Tests required:** cost sheet shows no `Product.costPrice`-derived text; sibling branches no longer contradict; the test asserting the false claim is replaced with one asserting absence.

## D.2 — Cost-sheet test locks the false claim

Included in D.1 because it is the same defect: any fix must update `BomCostSheetDialog.test.tsx:92-99` in the same commit, or the test will resist the fix.

## D.3 — `ProductionOrderForm` preview uses live BOM, not snapshot

**Current behavior:** `:263` previews `bom.totalCost × previewQty` from the **live** BOM, not the order's `bomSnapshot`.
**Invariant affected:** preview must reflect what will be booked.
**Consequence:** divergence if the BOM changes between order creation and completion. Mitigated — the label is self-described as "estimated".
**Options:** (1) leave as estimate with a clearer label; (2) switch to snapshot.
**Recommended:** **Option 1** — it is honestly labelled as an estimate; switching would imply a snapshot exists before production starts.
**Tests required:** label asserts estimate status; changing the live BOM does not silently change a labelled estimate.

## D.4 — MRP demand basis: current recipe or order snapshot?

**Current behavior:** `MrpService` explodes demand from the **live effective BOM**.
**Evidence:** the report establishes MRP is **planning-only** and never posted.
**Invariant affected:** none financial. This is a **policy decision**, not a defect.
**Options:** (1) MRP = planning against the *current* recipe (status quo); (2) MRP = against an existing order's frozen snapshot.
**Consequence:** Option 1 is correct for capacity and procurement planning — you plan with the recipe you intend to run. Option 2 would make MRP ignore recipe improvements, which defeats its purpose.
**Recommended:** **Option 1 — keep current behaviour, document it explicitly.** Not a bug. The two-file disagreement is an artefact of MRP and production answering different questions.
**Tests required:** a test pinning MRP to the current effective BOM so the intent is explicit rather than accidental.

## D.5 — MRP explosion and cost read different sources

**Current behavior:** MRP's demand explosion and its cost read are not guaranteed to come from the same BOM.
**Invariant affected:** internal consistency of a planning figure.
**Recommended:** align both to the current effective BOM, or document why they differ. **Sub-decision inside D.4.**
**Tests required:** explosion quantity and cost derive from the same resolved BOM in one run.

## D.6 — Confirm `Product.costPrice` is authoring-aid-only

**Decision:** confirm no reader treats `Product.costPrice` as a booked production cost. Verified true today. This decision exists to **prevent future drift**.
**Tests required:** a guard test asserting `MaterialCostingService` never reads `Product.costPrice`.

## D.7 — `bomSnapshot` completeness for legacy orders

**Open question:** orders created before snapshotting existed — what does `resolveOrderCostBasis` do?
**Consequence:** if it silently falls back to the live BOM, historical orders are re-priced by later cost edits — a silent accounting change.
**Recommended:** resolve fallback behaviour explicitly and make it visible.
**Tests required:** legacy order without snapshot resolves to a documented, asserted value.

## D.8 — Material consumption precision

**Folded into P0-A.** Listed here only to keep the numbering aligned with the original nine questions. **Decide in P0-A.**

## D.9 — Rounding-boundary consistency (line-by-line vs sum-then-round)

**Current behavior:** `MaterialCostingService:128` rounds after summing; `bomCostSheet` does not round at all; `ProductionService.bomTotalCost:187-192` rounds the sum once.
**Invariant affected:** ledger total must equal the sum of displayed line totals.
**Consequence:** sub-cent differences accumulate across lines. Low severity but it is the source of P0-A's ledger/document divergence.
**Recommended:** decide alongside P0-A option 2 — round money once, at the total, and make line display derive from the same rounded values.
**Tests required:** `Σ(displayed line totals)` equals posted `totalDebit` within 0.01 for a multi-line BOM.

---

# Consolidated decision register

| ID | Decision | Recommendation | Blocks |
|---|---|---|---|
| A.7 | UoM normalize before rounding (Option 7) | A2 first, then A1 | — |
| A.7b | Per-product stock precision | **UNRESOLVED — needs input** | A1 |
| B.1 | Service-side negative-stock guard | Option 3, after B.2/B.3 | BD-1 |
| B.2 | `blockedQuantity` | Option 3 (inert) now; Option 1 later | — |
| B.2b | Is `blockedQuantity` intended for use? | **UNRESOLVED — needs business input** | — |
| B.3 | Serials follow lot holds | Option 1 now; Option 2 later | — |
| C | P0-8 A2 proof | Option 3 | — |
| D.1 | Cost-sheet annotation | **Option 1 — delete** | — |
| D.3 | Preview basis | Option 1 (keep estimate label) | — |
| D.4 | MRP basis | **Option 1 — current recipe** | — |
| D.7 | Legacy order snapshots | **UNRESOLVED — needs decision** | — |

**Two questions cannot be answered from code:** per-product stock precision (A.7b) and whether `blockedQuantity` has an intended business use (B.2b). Both require business input.

---

# Explicitly not decided here

- No fix is implemented.
- No rules are published.
- No backfill is written.
- No commit or push.
- The five known emulator failures remain untouched.
- P0-A is not reduced to "remove rounding."