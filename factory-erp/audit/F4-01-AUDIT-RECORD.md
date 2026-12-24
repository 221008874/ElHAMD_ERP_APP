# F4-01 — Final Audit Record

**Status: `NO-GO — REAL FIRESTORE SEMANTICS UNPROVEN`**

Date of record: 2026-09-27
Repo: `factory-erp` · HEAD `8be4c08` (all fix-pass changes uncommitted)

---

## 1. What F4-01 was

Sales order confirmation was blocked by a `Null value error` raised by
`firestore.rules` on the `inventory_reservations` create path.

**Root cause (proven):** `validInventoryReservationSchema()` contained
`&& data.id == reservationId` (`firestore.rules:532`). `reservationId` is a
`match` path wildcard and is **not in scope inside a named rules function**.

**Fix applied to production `firestore.rules` (unchanged since):**

```diff
-        && data.id == reservationId            (removed from the helper)

 allow create: … && validInventoryReservationSchema()
+        && request.resource.data.id == reservationId;
 allow update: … && immutableFields([...])
+        && request.resource.data.id == reservationId;
```

**Verified on the real write** (`audit/a99-diagnose.test.ts`):

```
docId(path)                = 20:<soId>:24:PRD-WIDGET-100_WH-SECOND
stored data.id             = 20:<soId>:24:PRD-WIDGET-100_WH-SECOND
MATCH data.id === docId   = true
OK confirmSalesOrder
```

The emulator's own rules compiler had independently flagged it:
`firestore.rules:532:23 - WARNING Invalid variable name: reservationId.`

---

## 2. Environment record

| Component | Version | How verified |
|---|---|---|
| Cloud Firestore Emulator | **v1.21.0** | live PID 17952 `--jar ...cloud-firestore-emulator-v1.21.0.jar` |
| Cloud Firestore Emulator (comparison) | **v1.22.0** | live PID 4480 `--jar ...cloud-firestore-emulator-v1.22.0.jar`, port 8181 |
| `firebase-tools` | **15.22.1** | global `package.json`; `firebase --version` |
| Node | **22.12.0** | `node -v` |
| `firebase` (client SDK) | **12.15.0** | `node_modules/firebase/package.json` |
| `@firebase/firestore` | **4.16.0** | `node_modules/@firebase/firestore/package.json` |
| `@firebase/rules-unit-testing` | **5.0.1** | `node_modules/@firebase/rules-unit-testing/package.json` |
| JDK | Adoptium 21.0.11.10-hotspot | process `ExecutablePath` |
| Firestore emulator flags | `--database-edition standard --single_project_mode true` | process command line |

v1.22.0 was obtained using the CLI's own documented override
`FIRESTORE_EMULATOR_VERSION=1.22.0` — **no CLI upgrade, no dependency install.**

---

## 3. Minimal reproduction

Ruleset (payload `{ id: "x", quantity: 10 }`, path `/test/<fresh>`, create only):

| Variant | `allow update` condition | v1.21.0 | v1.22.0 |
|---|---|---|---|
| A | *(absent)* | CLEAN DENY | CLEAN DENY |
| B | `true` | CLEAN DENY | CLEAN DENY |
| C | `request.resource.data.id == 'x'` | CLEAN DENY | CLEAN DENY |
| D | `resource == null` | **EVAL ERROR** | **EVAL ERROR** |
| E | `resource.data.id == 'x'` | **EVAL ERROR** | **EVAL ERROR** |

Raw errors, identical on both builds:

```
C: 7 PERMISSION_DENIED: false for 'create' @ L4, false for 'update' @ L5, false for 'create' @ L4
D/E: 7 PERMISSION_DENIED: false for 'create' @ L4, evaluation error at L5:24 for 'update' @ L5, false for 'create' @ L4
```

**Both client paths reproduce it identically:** `@firebase/rules-unit-testing`
`authenticatedContext(...)` **and** the real Firestore client SDK
(`initializeApp` + `connectFirestoreEmulator`, unauthenticated).

**Discriminator:** the emulator evaluates the sibling `allow update` rule during
a CREATE (the error text itself reports `for 'update'` on a create denial).
On a create `resource` does not exist, so any `resource.data` access throws.
No `&&` guard and no ternary prevents it, because the sibling rule is evaluated
regardless.

---

## 4. Behaviour stability

- **Build-independent:** v1.21.0 and v1.22.0 are identical across all variants and both client paths.
- **Not a test-harness artifact:** reproduced through the real client SDK.
- **Not expression-specific:** `diff()`, `&&` guards, ternaries, `keys()`, `size()`,
  `get()`, and the null-safe `resource == null` are all equally affected. The
  trigger is *referencing `resource` at all*.
- **Not a production data issue:** reproduced with minimal standalone rules and
  a demo project.

---

## 5. Rejected lines of investigation

Recorded so they are not retried:

| Hypothesis | Verdict | Evidence |
|---|---|---|
| 1000-expression budget | **Real, fixed** | eliminated by `validInventoryUpdateMetadataWith` + dead `immutableFields` removals |
| `roleId()` claim-shape mismatch in the audit probe | **Eliminated** | claim probe: `request.auth.token.roleId == 'auditor'` → ALLOW |
| `roleDoc()` missing-role null deref | **Eliminated as primary** | `exists()` guard proven ineffective; `isRoleUsable(roleDoc())` clean |
| L1096 update rule / 43-call-site helper restructure | **Rejected** | would not remove behaviour; no expression-level guard works |
| "make every `resource.data` access null-safe" | **Rejected** | direct field access already proven safe; the issue is rule *evaluation*, not access |

---

## 6. §3 requirement status

| # | Requirement | Verdict | Evidence |
|---|---|---|---|
| 1 | Valid confirmation succeeds | **PASS** | `a99` `OK confirmSalesOrder`; `a96` `order status=approved so=SO-000001`; `a91` `CONFIRM OK status=approved reservations=1 reserved=10 available=90` |
| 2 | Unauthorized → clean rules denial | **UNPROVEN against Real Firestore** | emulator returns `EVAL_ERROR`; expected `CLEAN_DENY` not reproducible here |
| 3 | Malformed → clean denial | **UNPROVEN against Real Firestore** | same cause as Req 2 |
| 4 | No partial writes on denial | **PASS** | `res 1→1, mv 1→1, je 0→0, reserved 10→10` |
| 5 | Exact reservation + stock effects | **PASS** | `res 0→1, qty 0→10, reserved 0→10, available 100→90, quantity 100→100, movements 1→1` |

**Reqs 2 and 3 are NOT converted to PASS.** The emulator behaviour is believed
to be an artifact, but belief is not proof.

---

## 7. Why no production-rule change is justified

The denied-create `EVAL_ERROR` originates from the emulator evaluating
`allow update` during a CREATE. Both tested emulator builds do this; the real
Firestore client SDK reproduces it against them, confirming the behaviour lives
in the emulator, not the test wrapper. There is **no evidence that production
Firestore behaves the same**, because no disposable non-production Firebase
project exists — the only configured project, `elhamd-erp-b755a`, is production
and must not be written to.

Changing 39 call sites or restructuring shared validators on the basis of an
unverified emulator artifact would degrade a working ruleset for a defect that
may not exist in production.

**No production-rule remediation is justified by the current evidence.**

---

## 8. To reopen Reqs 2 and 3

Provide a **disposable non-production Firebase project**, then run the §3
minimal reproduction (ruleset variants A–E, identical payload/path/auth)
against real Firestore and record the server responses.

- If real Firestore returns **CLEAN DENY** for D and E → the behaviour is
  emulator-only; Reqs 2/3 become testable by asserting `CLEAN DENY`, and F4-01
  can close with no further rules change.
- If real Firestore also returns an **evaluation error** → a genuine rules
  defect, and the remediation scope must be re-derived against real semantics
  before any edit.

---

## 9. Integrity record

- `firestore.rules` diff: **+58 / −11** — F4-01 change plus prior-pass changes
  (`validInventoryUpdateMetadataWith`, two dead `immutableFields` removals,
  `users` subset rule). **No unrelated RULES-1 changes.**
- **No Firebase deployment** of any kind.
- **No production data** created, modified, or deleted.
- **No dependency installation or upgrade**; global CLI untouched.
- `cloud-firestore-emulator-v1.21.0.jar` intact (138,093,843 bytes, original
  timestamp 2026-09-25).
- Production-project emulator on port 8081 left running.
- Scratch v1.22.0 emulator on port 8181 (project `demo-f401-v122`) stopped at
  closeout.

## 10. Audit artifacts preserved

`a91` expression budget · `a96` §3 battery · `a97` decisive probe · `a98`
scratch bisect (+ `gen-f401-scratch.mjs`, `audit/f401-scratch.rules`) · `a99`
real-write diagnosis · `a100` root cause (+ `gen-f401-variants.mjs`,
`audit/.scratch-rules/`) · `a101` claim matrix · `a102` CREATE-condition bisect
(+ `gen-f401-bisect.mjs`, `audit/.scratch-bisect/`) · `a103` guard patterns ·
`a104` `diff()` primitives · `a105` expression surface · `a106` constant-context
probe · `a107` origin (unit-testing vs client SDK) · `a108` port-parameterised
repro · `audit/lib/harness.ts` `loadProductionRules()` / `rulesEnvHandle()`.
