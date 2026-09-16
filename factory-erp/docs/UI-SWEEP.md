# UI Sweep — Role-Based UX Verification Runner

`scripts/real-ui-ops.mjs --modules=ux --role=<role>` drives real UI interactions
(purchase, warehouse, production, sales, quality, maintenance, finance) against
the **live** dev server + real Firestore backend and verifies the domain effect
via the Firestore Admin REST API — not by trusting that the UI "did something".

Purpose: expose UX/parity/optionality defects that component tests cannot (real
permissions, real validation, real backend rejects, real list ordering), and
group them by root cause so fixes land at the cause, not at the symptom.

## Setup

1. Start the dev server: `npm run dev` (Vite on http://localhost:5173).
2. Sign in the sweep user once in the same browser profile the run uses
   (`PROFILE`); the harness keeps the profile so the session survives reruns.
   `ERP_EMAIL`/`ERP_PASSWORD` env vars avoid the manual sign-in.
3. An **approver account** must exist for PO approve (self-approval is rejected
   by the backend, by design). Provide it via `--approver-email`/`--approver-pass`
   or env vars; the run opens a second browser context for the approver.
4. Master fixtures (supplier/product/customer/warehouse) are auto-scaffolded
   when `--modules=master` is not also requested (`uxEnsureRunScaffold`).

## Run

```bash
# one role
node scripts/real-ui-ops.mjs --modules=ux --role=purchasing

# all roles (master scaffolded for you)
node scripts/real-ui-ops.mjs --modules=ux

# full sweep with report
node scripts/real-ui-ops.mjs --modules=master,ux --tag=SWEEP-1
node scripts/sweep-report.mjs --file scripts/.work/results.jsonl
```

Results accumulate as JSONL in `scripts/.work/results.jsonl` (set `SWEEP_RESULTS_FILE`
to redirect). `scripts/sweep-report.mjs` prints a per-role table, a root-cause
histogram and per-FAIL evidence; exit code is 1 when any op FAILs.

## Roles and what each verifies

| role | ops | verifies |
|---|---|---|
| `purchasing` | `setup.costCenter`, `po.createCostCenter`, `po.approve`, `po.send`, `po.receive`, `gr.post`, `si.createWithInheritedGR`, `si.post` | Cost Center on PO → stays on doc → GR **inherits** it from PO (read `Cost Center` field + `Inherited from PO` badge) → GR **posting** writes cost-centered journal lines (per-LINE dimension, verified from `journal_entries` REST) → SI links the run's GR by checkbox → SI **inherits** CC from GR (`Inherited from GR` badge) → SI posting writes cost-centered lines |
| `warehouse` | `putAway` | guided Put Away overlay: bin pick, quantity, Confirm → `putAway` map on the GR doc advanced by exactly the PO quantity and the bin occupancy increased; after a full put-away the action disappears |
| `production` | `production.setup.bom`, `production.order.costCenter` | BOM create + activate (self-scaffolded when missing), then a production order with a Cost Center → order doc carries it and the new order is the top row |
| `sales` | `quote.convertCostCenter` | quote create → convert to sales order with a Cost Center → SO doc carries it; toast exposes the order number |
| `quality` | `grNcrBadge` | expected-negative: a freshly posted GR (zero NCR) renders the NCR column as `—`, never a fake chip |
| `maintenance` | `workOrder.scan` | Work Order create dialog exposes the two `Scan` buttons (asset + spare part); no scan needed — manual entry always available |
| `finance` | `reports.render` | accounting reports page renders (h1 `التقارير المحاسبية`); the run's posted SI journal entry number appears in the default general-ledger table |

## Semantics

- One verdict per op: `PASS` (verified), `FAIL` (assert or exception),
  `SKIP` (action legitimately absent — no permission or precondition),
  `BLOCKED` (business rule or missing prerequisite fixture), `WARN`
  (PASS with page/console errors, e.g. a missing Firestore composite index).
- FAILs bundle evidence: screenshot (actual page), page/console errors, failing
  Firestore REST requests, toast, and a `rootCause` from the fixed taxonomy:
  `selector-missing`, `permission-denied`, `validation-reject`, `guard-block`,
  `backend-4xx`, `backend-5xx`, `timeout`, `data-missing`, `auth-lost`,
  `unexpected`.
- **No loops.** Safe recovery (`Escape` dialogs, `goto`) + a single retry per op,
  then the sweep continues regardless. Every poll is deadline-bounded
  (`OP_TIMEOUT_DEFAULT_MS=90000`, heartbeat 30s, `Promise.race` hang backstop).
- Ops that open dialogs close them before verdict; the harness also force-dismisses
  any open modal before the next op so state never leaks between ops.
- Scoped run state (run cost center `{SERVER_ID}UXC`, PO qty 1 @ 5, GR/SI inherit;
  quantities are kept equal across PO → GR → put-away → SI so no over-receipt and
  no partial-remaining ambiguity).

## Hygiene

- **TAG** prefixes every created entity (`${TAG}-UXPO`, `${TAG}-UXSINV`,
  `${TAG} BOM`, `${TAG}-UXQ`...) so a sweep never collides with other runs or
  seeded data, and `scripts/cleanup-test-data.mjs` can remove a sweep wholesale.
- The run-scoped cost center is idempotent per name — reruns reuse it, they never
  create duplicates.
- Keep this tooling **separate from ERP business logic**: a sweep may expose a
  product defect, but the fix belongs in the product code; sweep tooling stays in
  `scripts/` + this doc.