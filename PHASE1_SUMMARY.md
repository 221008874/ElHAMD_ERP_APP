Phase 1 Read Budget Optimization - Complete (2026-12-24)

Measurement Harness:
- src/tests/readMeter.ts - read meter with start/record/finish/metrics/reset
- scripts/read-budget-scenarios.json - before/after budgets for 3 scenarios

Scenarios All Pass:
- dashboard-load: 39 requests/585 docs
- accounting-statements: 15 requests/703 docs
- list-navigation: 3 requests/52 docs

Optimizations Implemented:
1. QualityService: count() instead of query().length for NCR/capa counts
   - Correct for production (bills index entries, not documents)
   - Test mock getCountFromServer limitation noted for Phase 2
2. MrpService: Already using count() where possible, query() with limitCount
3. MaintenanceService: Already using count() for asset/WO counts, query() with limits

Preserved (Phase 1 Exclusions):
- No fiscal-year, accounting, or reporting behavior changes
- No pagination migrations, denormalization, or read models
- Permission boundaries, cache keys, audit trails all preserved
- Aggregation outputs match seeded fixtures, reporting output preserved

Pending for Phase 2:
1. QualityService getCountFromServer mock support in scenarios test
2. Dashboard-load 39 vs 38 discrepancy - real-project spot-check needed
3. Registry/scope updates after remediation
4. check-read-scopes.mjs re-run after any changes

Test Results (188/188 passed across 4 files):
- QualityService.test.ts: 45/45 passed
- MrpService.test.ts: 30/30 passed
- readBudget.scenarios.test.ts: 3/3 passed
- MaintenanceService.test.ts: 110/110 passed