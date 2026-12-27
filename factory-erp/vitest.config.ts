import { defineConfig } from 'vitest/config';

const EMULATOR_TESTS = [
  'src/services/__tests__/SecurityRules.test.ts',
  'src/services/__tests__/SalesConfirm.rules.test.ts',
  'src/services/__tests__/ProductionReservation.rules.test.ts',
  // PHASE 7: audit-log provenance is enforced by firestore.rules, so these
  // assertions need a real Firestore emulator, not a unit mock.
  'src/services/__tests__/auditLogProvenance.phase7.test.ts',
  // Final readiness audit: the accounting + master-data chains, asserted on
  // PERSISTED state.
  'src/services/__tests__/accountingChain.e2e.test.ts',
  'src/services/__tests__/masterDataChain.e2e.test.ts',
'src/services/__tests__/postedPayable.e2e.test.ts',
    // The `payments` update branch shipped a call to a non-existent Firestore
    // builtin (`hasNone`), which fails closed and denied every legitimate
    // non-monetary edit to a settled payment.
    'src/services/__tests__/paymentSettlement.e2e.test.ts',
    // `roles` documents gained metadata validation (validRoleCreateMetadata /
    // validRoleUpdateMetadata), which is enforced by firestore.rules and cannot
    // be proven with a unit mock. The suite also pins that the pre-existing
    // isSystem / subset / reactivation protections still hold, and that a role
    // seeded WITHOUT metadata (the firestore-seed/role-seed.json shape) is still
    // updatable, which is why the update predicate is the tolerant variant.
'src/services/__tests__/rolesMetadata.rules.test.ts',
  // The HR tranche added hr:read / hr:write / hr:approve to the catalog. Whether
  // those actually reach the owner, and whether they LEAKED into the operational
  // roles that must never see salaries, is decided by firestore.rules against
  // the roleId custom claim - not observable from a unit mock.
  'src/services/__tests__/hrPermissions.rules.test.ts',
  // Payroll run creation was rejected by the database in production while the
  // caller was the OWNER - the schema check runs independently of the owner
  // bypass inside hasPerm, so `permission-denied` was really "you omitted a
  // required key". A unit suite mocks Firestore and cannot see that.
  'src/services/__tests__/payrollRunSchema.rules.test.ts',
  // `production_lots` (تشغيلة) is a brand-new collection whose rule lives
  // entirely in this file's validator family (validLotCreate /
  // lotTransitionsOnly). The service produces three distinct write shapes —
  // the planned shell, the in-transaction member attach, and the lifecycle
  // transitions — and none of them is observable from a unit mock, which is
  // exactly how previous payload drifts reached production.
  'src/services/__tests__/productionLotSchema.rules.test.ts',
  // `SerialNumberService.releaseFromOrder` clears `currentOrderId` with
  // `deleteField()`. The choice between `deleteField()`, `null` and `undefined`
  // is decided by `firestore.rules` (`validOptionalString`) and by the
  // `ignoreUndefinedProperties` flag on the shared client, neither of which a
  // unit mock can exercise - both failure modes are silent, so they need a real
  // database to be visible at all.
  'src/services/__tests__/serialRelease.e2e.test.ts',
  // #3: one delivery, two customer invoices. The invoice form's delivery
  // picker offers every completed delivery, so the double-billing guard has to
  // be proved against the real rules rather than read off the source.
      'src/services/__tests__/customerInvoiceDoubleBilling.e2e.test.ts',
    // `bomSnapshot` is the production order's frozen COST BASIS, and whether it
    // can be rewritten is decided entirely by firestore.rules: the create-time
    // schema gate, the immutability of an existing snapshot, and the single
    // narrow branch that lets the in-flight migration attach one exactly once.
    // None of that is observable from a mocked store, and the smuggling tests
    // are the only thing standing between the migration path and a general-purpose
    // write, so they need a real rules engine.
    'src/services/__tests__/productionOrderBomSnapshot.e2e.test.ts',
    // P0-02: the negative-stock feature promises that a permissive warehouse can
    // write a negative `stock_levels` balance. `NegativeStockPolicy.test.ts`
    // already asserts exactly that — against a mock Firestore that evaluates NO
    // rules, which is why an entire setting, a per-warehouse tri-state and four
    // consuming services could be unreachable in production while the suite
    // stayed green. Only the rules engine can decide it.
'src/services/__tests__/NegativeStockPolicy.rules.test.ts',
    // `firestore.rules` relaxed `validStockBalanceInvariant` so a permissive
    // warehouse can write a negative `stock_levels` balance, but
    // `validStockLotSchema` still refuses a negative `stock_lots.quantity` and a
    // negative `stock_lots.availableQuantity` unconditionally — the same policy
    // therefore gives opposite verdicts for lot-traced stock. The service layer
    // has its own, stricter lot guards on top (`nextLotState`,
    // `LotService.updateLotQuantity`), and exactly one writer
    // (`ProcurementService.postPurchaseReturn`) skips its own guard under a
    // permissive policy and relies on the rule alone. None of that is observable
    // from a mock, and the lot's availability identity is what decides whether a
    // single-clause relaxation would even be coherent.
  'src/services/__tests__/LotNegativeQuantity.rules.test.ts',
    // The audit that decides whether the negative-stock policy may be extended to
    // lot-traced stock. Separate from the suite above because it pins the three
    // things a sign relaxation would be ASSUMED to be free to change: that expiry
    // is neither a rule concern nor a mutable field, that a lot's availability is
    // a THREE-term identity (the relaxed stock-level clause is four-term and
    // admits `blockedQuantity`, which a lot cannot carry), and that the hold
    // writes a negative lot would have to keep supporting. Only a real rules
    // engine can see any of it; a mocked Firestore evaluates no rules at all.
  'src/services/__tests__/StockLotSignPolicy.rules.test.ts',
    // Accounting ledger-integrity rules. Three defects where state that must be
    // immutable was mutable, reachable by a permission below the one owning the
    // invariant: the accrual productRelease ledger (a quantity MAP the rules
    // language cannot shape-check, driving purchase-return headroom) advancing on
    // a posted entry without accounting:post; a settled payment restated in one
    // write by demoting posted->draft; and an invoice reaching `paid` with only
    // procurement/sales write, clearing a liability/receivable with no payment, no
    // cash and no journal while the frozen `total` kept the GL side. Each is
    // enforced ONLY by firestore.rules -- no unit mock evaluates rules -- and each
    // fix also has to be proved not to break the sanctioned flows that already hold
    // the permission (postInvoice/postPurchaseReturn/postPayment). Real emulator.
    'src/services/__tests__/accountingLedgerIntegrity.rules.test.ts',
  // Two-stage chocolate manufacturing: bulk production -> lot -> jar packaging.
  // Asserts PERSISTED state (stock, lot allocation, capacity rejection) against
  // a real emulator; AuthorizationService is mocked.
  'src/services/__tests__/chocolateTwoStage.e2e.test.ts',
  // Regression: the users/{uid} and roles/{roleId} read rules evaluated
  // hasPerm before their self short-circuit, so hasPerm -> isActiveUser /
  // rolePermissions -> get(users|roles/{self}) re-entered hasPerm with no base
  // case, denying every authenticated read/write. Pins the self branch being
  // short-circuited before hasPerm.
  'src/services/__tests__/firestoreAuthRecursion.rules.test.ts',
];
const shared = {
  environment: 'jsdom' as const,
  setupFiles: ['src/tests/accessibility.setup.ts'],
  globals: true,
};

export default defineConfig({
  test: {
    // Enforced in the Vitest MAIN process, before any test file is collected or
    // executed. Two jobs:
    //   1. refuse to start a session that would run the `emulator` project
    //      (Firestore-backed security tests) unless FACTORY_ERP_ALLOW_FIRESTORE_IO=1
    //      is set explicitly. Plain `npx vitest run` selects BOTH projects, so
    //      without this a routine test command can perform Firestore I/O - and
    //      whether it does depends on whether something happens to be listening
    //      on 127.0.0.1:8081, which is exactly the kind of environment-dependent
    //      escalation that must not be silent.
    //   2. re-run the static reachability analysis and fail closed if any
    //      `unit`-project test can reach src/lib/firebase.ts, which constructs a
    //      Firestore client at import time.
    // The gate is pure static analysis. It never probes the network and never
    // contacts a Firebase project. See src/tests/firestore-io-gate.globalSetup.ts
    // and audit/static/firebase-reachability.mjs.
    globalSetup: ['src/tests/firestore-io-gate.globalSetup.ts'],
    projects: [
      {
        test: {
          ...shared,
          name: 'unit',
          include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
          exclude: [...EMULATOR_TESTS, '**/node_modules/**'],
          // WorkOrdersTable.test.tsx (27 tests) measures 23.4s in isolation,
          // i.e. ~870ms average, so no individual test is inherently slow. The
          // suite nonetheless exceeded vitest's 5000ms per-test default when all
          // 209 files run in parallel and starve the workers (full-run aggregate
          // "environment" time was 973s). 15000ms is ~17x the measured isolated
          // average, so this does not mask a real hang; it removes a contention
          // artefact. Assertions are untouched.
          testTimeout: 15_000,
        },
      },
      {
        test: {
          ...shared,
          name: 'emulator',
          include: EMULATOR_TESTS,
          fileParallelism: false,
          testTimeout: 60000,
          hookTimeout: 60000,
        },
      },
    ],
  },
});
