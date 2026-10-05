import { defineConfig } from 'vitest/config';

const EMULATOR_TESTS = [
  'src/services/__tests__/SecurityRules.test.ts',
  'src/services/__tests__/SalesConfirm.rules.test.ts',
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
