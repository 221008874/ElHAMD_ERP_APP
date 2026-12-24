# F4-01 External Verification Harness

Deterministic, production-safe harness that answers the five open F4-01
questions against a **disposable, non-production Firebase project** using the
current production `firestore.rules` snapshot.

Nothing here runs at import time. No Firebase operation occurs unless you invoke
the harness with an explicit disposable project.

---

## The five questions

| ID | Question | Expected on real Firestore |
|----|----------|------------------------------|
| Q1 | Unauthorized reservation CREATE | `CLEAN_DENY` |
| Q2 | Malformed reservation CREATE (negative qty) | `CLEAN_DENY` |
| Q3 | Valid reservation CREATE | `ALLOW` |
| Q4 | `confirmSalesOrder`'s reservation write (using the verbatim `salesOrderReservationId` derivation) | `ALLOW` |
| Q5 | Existing valid reservation UPDATE (only `reservedQuantity` + `consumedQuantity`) | `ALLOW` |

An **`EVAL_ERROR` is never treated as a clean deny.** The classifier marks any
message containing `evaluation error`, `Null value`, `undefined on object`,
`Type error`, or an expression-limit error as `EVAL_ERROR`, which fails the probe.

---

## Required environment variables

| Variable | Required | Meaning |
|----------|----------|---------|
| `F401_TEST_PROJECT_ID` | yes | The **disposable** Firebase project id. Hard-fails if missing or if it matches/contains `elhamd-erp-b755a`. |
| `F401_TEST_CREDENTIALS` | yes | Absolute or relative path to a service-account JSON **for that disposable project**. Hard-fails if missing. Never commit it. |
| `F401_RULESET` | yes | Path to the ruleset under test, e.g. `./firestore.rules`. Hard-fails if unset or the file is absent. |
| `F401_ALLOW_NON_DEMO` | no | Set to `1` to silence the "not a demo- project" warning. Does not bypass any safety check. |

Credentials are read from the path you supply. The harness never looks in
`~/.config/gcloud`, never assumes an ambient login, and never falls back to any
default project.

---

## Exact command (run later, from the repo root)

```powershell
$env:F401_TEST_PROJECT_ID  = "demo-f401-<something disposable>"
$env:F401_TEST_CREDENTIALS = "C:\secure\f401-demo-sa.json"
$env:F401_RULESET          = ".\firestore.rules"

# dry run against already-published rules (no deploy)
node audit/f401-external/verify.mjs

# or publish the ruleset first (explicit opt-in)
node audit/f401-external/verify.mjs --deploy
```

Exit codes: `0` all probes passed · `1` a probe failed (see JSON) · `2`
preflight refusal · `3` rules deployment failed (aborts before any data write) ·
`4` harness error.

---

## Safety checks (all hard failures, no silent fallback)

1. `F401_TEST_PROJECT_ID` missing → refuse.
2. `F401_TEST_CREDENTIALS` missing or file not found → refuse.
3. `F401_RULESET` missing or file not found → refuse.
4. Project id **equals** the known production project → refuse.
5. Project id **contains** the production project id → refuse.
6. Rules deployment is **never implicit** — requires `--deploy`, and a failed
   deploy aborts before any document is written.
7. Deployment is delegated to the Firebase CLI with an explicit `--project` and an
   explicit inline config, so no programmatic publish path can target the wrong
   project.
8. Every document the harness creates is recorded in `createdDocs` and cleanup
   deletes **only** those. It never issues a collection-wide or query-based
   delete.
9. All harness documents are namespaced with a `F401EXT-<timestamp>-<rand>` run
   id, so they are identifiable and separable from any other data.
10. A SHA-256 of the ruleset under test is recorded, and compared against the
    SHA-256 of the repo's `firestore.rules`, so results are provably tied to an
    exact rules revision.

---

## Determinism

- **Fresh documents.** Every probe writes to a document id namespaced by the run
  id. Q1/Q2/Q3/Q4 are all distinct documents; Q5 reuses the Q3 document as its
  precondition and reports `SKIPPED` if Q3 did not create it.
- **Deterministic identities.** Two users are created with explicit uids and
  custom claims of exactly `{ roleId }` — the same claim key the rules read via
  `roleId()`.
- **Explicit role documents.** `…-authorized` carries
  `sales:read, sales:write, sales:approve, inventory:read, inventory:write`;
  `…-unauthorized` carries only `sales:read, reports:read, reports:export`. Both
  exist, both `isActive: true`, so authorization can only fail on the permission
  check, never on a missing role document.
- **Identical payload across environments.** `reservationPayload()` produces the
  same document shape used by the emulator probes `a96`/`a99`.

---

## Expected output

Console:

```
=== F4-01 EXTERNAL VERIFICATION ===
  project            : demo-f401-…
  ruleset            : C:\…\factory-erp\firestore.rules
  ruleset sha256     : <64 hex chars>
  identical to prod  : true
  deploy             : no (rules assumed already published)
  run id             : F401EXT-1756…-ab12cd
  [PASS] Q1 Unauthorized reservation CREATE -> CLEAN DENY?
         expected=CLEAN_DENY observed=CLEAN_DENY
  [PASS] Q2 Malformed reservation CREATE (negative qty) -> CLEAN DENY?
         expected=CLEAN_DENY observed=CLEAN_DENY
  [PASS] Q3 Valid reservation CREATE -> ALLOW?
         expected=ALLOW observed=ALLOW
  [PASS] Q4 confirmSalesOrder reservation write … -> accepted?
         expected=ALLOW observed=ALLOW
  [PASS] Q5 Existing valid reservation UPDATE … -> succeeds?
         expected=ALLOW observed=ALLOW

  VERDICT: REAL FIRESTORE DOES NOT REPRODUCE THE EMULATOR EVAL_ERROR — F4-01 reqs 2 and 3 are PROVEN.
  allPass=true
  cleanup: 5/5 harness documents deleted
  result JSON: …\audit\f401-external\results\F401EXT-….json
```

On failure the `observed` value and the complete `rawError` string are printed and
stored, so an `EVAL_ERROR` is never mistaken for a deny.

JSON (`results/<runId>.json`):

```jsonc
{
  "meta": {
    "runId": "F401EXT-…",
    "projectId": "demo-f401-…",
    "rulesetPath": "…", "rulesetSha256": "…", "rulesetBytes": 0, "rulesetLines": 0,
    "comparedToProduction": true,
    "productionRulesSha256": "…",
    "identicalToProduction": true,
    "deployed": false
  },
  "probes": [
    { "id": "Q1", "question": "…", "expected": "CLEAN_DENY", "observed": "CLEAN_DENY",
      "pass": true, "rawError": "", "identity": { "uid": "…", "roleId": "…", "roleDocExists": true } }
  ],
  "verdict": { "allPass": true, "cleanDenyProven": true, "conclusion": "…" },
  "cleanup": [ { "col": "roles", "id": "…", "deleted": true } ]
}
```

---

## Interpreting the result

| `Q1 observed` | Meaning |
|---------------|---------|
| `CLEAN_DENY` | Real Firestore does **not** reproduce the emulator behaviour. F4-01 reqs 2 and 3 are **PROVEN**, and the emulator behaviour is an emulator artifact. No rules change is needed. |
| `EVAL_ERROR` | Real Firestore behaves the same. This is a **genuine** rules defect. Remediation scope must be re-derived against real semantics — do **not** apply the previously rejected 39-call-site restructure without re-analysis. |
| `ALLOW` | **Authorization bypass.** Treat as a P0 security incident: an unauthorized role could create a reservation. |
| `OTHER` | Inconclusive — read `rawError`. |

---

## Scope note on Q4

Q4 reproduces the reservation document that `SalesService.confirmSalesOrder`
writes, using the `salesOrderReservationId()` derivation copied verbatim from
`src/services/SalesService.ts:195-197`. It validates the **rules layer** of the
confirmation write, not the end-to-end business flow (which additionally needs
stock levels, orders, and seeded master data). The JSON records this explicitly
in `scopeNote` so the result cannot be over-read as a full flow test.
