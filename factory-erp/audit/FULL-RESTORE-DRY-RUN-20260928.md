# Full Restore — Dry Run (Phases 0-7)

**Project:** `elhamd-erp-b755a`  ·  **Date:** 2026-09-28
**Status:** **`FULL RESTORE DRY RUN READY — NO PRODUCTION WRITES`**

## Source of truth

| | |
|---|---|
| File | `backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json` |
| Snapshot taken | 2026-09-26T18:34:03.671Z |
| Collections / documents | **78** / **1294** |
| Pre-incident | yes — predates the 2026-09-28 deletion by 2 days |
| Test debris (`PRODWF2-`) | **none** — verified across all 78 collections |
| Decoder | `audit/firestore-dump-codec.mts` (dedicated; the REST codec and `toAdminData` are not used) |

## Phase 0 — fresh safety backup

| Check | Result |
|---|---|
| File | `audit/production-pre-full-restore-20260928T094323Z.json` |
| Bytes / collections / documents | 211,422 / 23 / 185 |
| Read operations | 24 |
| Page-size saturated | none — nothing truncated |
| Failed collections | none |
| Parseable / counts match / typed values kept | true / true / true |
| Source snapshot intact | true (1,520,195 bytes) |
| **Verdict** | **PHASE 0 PASS** |

## Phase 1 — decoder proof

| Test | Result |
|---|---|
| T1 encoding tags present | `string` 21,850 · `map` 4,864 · `$timestamp` 2,565 · `number` 2,062 · `boolean` 1,225 · `null` 961 · `array` 238 |
| T1 unhandled tags | **none** |
| T2 leaf round trips | **28,487 leaves, 0 failures** |
| T3 document round trips | **1,294 documents, 0 failures** |
| T4 negative controls | 2/2 rejected |
| T5 fidelity assertions | 13/13 PASS |

`$timestamp` decodes to native `Timestamp` (never `Date`); nanoseconds preserved;
null / map / array / GeoPoint / Reference / Bytes preserved; a `$double` tag survives via a
`DumpDouble` wrapper so the integer/double distinction is not lost.

**Four real defects were caught and fixed by this proof:**

1. Zero-nanosecond timestamps were rewritten as `...:00.000Z` where the dump has `...:00Z` — 41 values.
2. Impossible dates such as `2026-13-99T99:99:99Z` were accepted and silently rolled over by `Date.UTC` instead of being rejected.
3. `$double` collapsed to a plain number, losing the tag the dump was preserving.
4. A source scan for `toAdminData` false-positived on the codec`'s own doc comment.

1309

| Classification | Count |
|---|---:|
| EXCLUDED_TEST | 794 |
| AMBIGUOUS | 304 |
| PRESENT_CURRENT | 157 |
| MISSING_PREINCIDENT_BUSINESS | 26 |
| CURRENT_ONLY | 15 |
| EXCLUDED_MONOTONIC_COUNTER | 12 |
| EXCLUDED_LIVE_SINGLETON | 1 |

Total source documents **1294** · total current documents **185**

## Phase 3 — protected and excluded

| Set | Count | Reason |
|---|---:|---|
| `accounting_settings/default` | 1 | `EXCLUDED_LIVE_SINGLETON` |
| `document_counters/*` | 12 | `EXCLUDED_MONOTONIC_COUNTER` — restoring would re-issue consumed document numbers |
| Test fixtures | 794 | uitest-era markers in business fields |
| Present in current production | 157 | never overwritten |
| **AMBIGUOUS** | **304** | legitimate-looking but **not authorized** — excluded pending a human decision |

The two documents restored in the earlier approved run are **protected and untouched** by this run:
`categories/jHiOUJRzLSIaoe0zNJpw` and `suppliers/ruN2tz3LAc9aBTL1rAvh`.

### AMBIGUOUS breakdown (excluded — needs an explicit decision)

| Collection | Count |
|---|---:|
| `audit_logs` | 190 |
| `accounts` | 32 |
| `stock_movements` | 13 |
| `products` | 8 |
| `stock_levels` | 8 |
| `production_orders` | 6 |
| `roles` | 5 |
| `serial_numbers` | 5 |
| `stock_lots` | 5 |
| `warehouses` | 5 |
| `fiscal_periods` | 3 |
| `warehouse_zones` | 3 |
| `account_balances` | 2 |
| `boms` | 2 |
| `customer_credit_reservations` | 2 |
| `goods_receipts` | 2 |
| `locations` | 2 |
| `purchase_orders` | 2 |
| `purchase_requisitions` | 2 |
| `quotations` | 2 |
| `stock_transfers` | 2 |
| `bom_activation_claims` | 1 |
| `categories` | 1 |
| `work_centers` | 1 |

## Phases 4-6 — required recovery, referential validation, collisions

### Required documents — all present in the write set

| Document | In dump | Absent now | In write set |
|---|---|---|---|
| `warehouses/sDDanco3cRNVJ3nvfVED` | yes | yes | **yes** |
| `products/upXfAIS7tF6JLMSnUimQ` | yes | yes | **yes** |
| `purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ` | yes | yes | **yes** |
| `roles/manager-role` | yes | yes | **yes** |
| `roles/inventory-clerk-role` | yes | yes | **yes** |
| `roles/QpWWjAnT3J1XpVlNMoOf` | yes | yes | **yes** |
| the 20 destroyed PR-000002 products | 20/20 | yes | **20/20** |

> **Document id correction.** The requisition id is `Tj4W9cZaKkKCJOZOdTdJ` (**KCJ**).
> The run brief first wrote `Tj4W9cZaKkWCJOZOdTdJ`; that id does not exist in the dump.
> The real id was confirmed against `purchase_orders/3yJmzzmjoumfDthTtBG9.requisitionId`, which matches exactly.

### Referential validation — 57 references checked, 0 unresolved

| Special check | Result |
|---|---|
| A_all36ProductIdsResolve | **true** |
| B_warehouseDependentsResolve | **true** |
| C_bomResolves | **true** |
| D_poSupplierResolves | **true** |
| D_poRequisitionResolves | **true** |
| E_restoredProductCategoriesResolve | **true** |
| F_roleIdsCoverSurvivingUsers | **true** |

## Phase 7 — write set

**26 documents, `create()` only, 0 deletes, 0 updates, 0 merges, 0 upserts.**

| Collection | Count |
|---|---:|
| `products` | 21 |
| `roles` | 3 |
| `purchase_requisitions` | 1 |
| `warehouses` | 1 |

### Exact document IDs and payload hashes

| # | Document | SHA-256 |
|---:|---|---|
| 1 | `products/UKXLeiXsKzxsyWOYWhXt` | `fbfd50b50a19321e6a91fd0d18697f6b1b509b7a7a6fdb554091c9b51f96af58` |
| 2 | `products/XHOAHIkcmlJ4qedJyWHk` | `709fb07b74fc6197382bf7bf63331245d4fdbd7aefe563d1ddf72c4eb2b31e37` |
| 3 | `products/YHqssgQxhUEh29uqcC8D` | `627321dc2192f7731854363969b6195fd20346e6dec51c25c9aff445714619a1` |
| 4 | `products/ZCfQYk4iKPMlnlKemklQ` | `9686dec21aae1d979d964d0704814b3e37c940177bfea246c0f35cef04527de0` |
| 5 | `products/bivq9dmVEDhOZfL1rsrM` | `de7495e66bca172652e36d5b89324673ec61743d05900b662b00d4963549e925` |
| 6 | `products/fFgDqceyI6sCfOj9Yy5r` | `ab8219b8c2ab5be78b425d59c2c7ecc9cce914e3607823e91aed550118d80488` |
| 7 | `products/gXGdFyQfSXfUqSBsN6jD` | `212dd4943e7fe040282c169db41fdfa66a2882c7252a55215f52039df991b146` |
| 8 | `products/i6pgpANzG5zBDWVSRoOb` | `0d8ae33204548b1a7003dfba84d00e05cb3d7a8358a70171d4aa1160e6048844` |
| 9 | `products/igaHggHyHKZm7f7r5t2n` | `23ea3f0d562b6407f622c3c8a067e1c3b864f4b87e15671efd089858ab6063e0` |
| 10 | `products/jbFmOp5YLjaxBezXIf7W` | `7d5782bdb0221a8f56d36bc2440369ac26e1e98c414035b92e303cfb4ba859f0` |
| 11 | `products/jwm3XPB6882dKPuS3qpK` | `72671756d2c3d308a76768610cf6a6d2eaa4ca076a30e10d7bfcb0bb7a8f41ae` |
| 12 | `products/mDjMTd1wLvpOU4Sl2BaZ` | `69575f356f0153116f02c1628450e2b92950af7ea95dc7b1a39832c33e92c59b` |
| 13 | `products/mqjK6TKUnQV8Kga691j6` | `f6d1835dd412c11f7ebfc7fa7fb7a6084911f449c47f8b68f4ae210ec0689000` |
| 14 | `products/pDNzKhSP0Z8MzwQrPP2O` | `84c0e9e88a86ea01c4bd1ed2171a903272fcc1601b9c167f218a9e84421ea380` |
| 15 | `products/qRgKkUXI6FCHESwcJgpy` | `65747449a2425238594a9fb7a088451231e9d7e29e2377e912587d9a4ac2c19c` |
| 16 | `products/upXfAIS7tF6JLMSnUimQ` | `d39b6ada2d1f9ac9e1220386be08e8c40dfaf707a367f2251b7137f919717aa0` |
| 17 | `products/vIlSHJzH3afC0DinN609` | `043fe1edbb87ceb894be6de598be4bf8d32d8de4a48a44ed148e2ea70f5afaba` |
| 18 | `products/x77NEqE5tqTQDJ2UxyRN` | `0b60c129bd86e2d16668ba8842f2deaa5b454ba9d5c1157fa45fc4ac1c8b1b3d` |
| 19 | `products/xnzHfe7Sq6np2W6Kqruk` | `2d28f2c06c12b5e5a7f7f0541de93e7f7b8b1d10d5a4df4f33e429a7ee3d5d87` |
| 20 | `products/yal7l9wkAnXrkLgwfwMH` | `e8aa7d862c85640ea9641c81f39cd6ca04d5b51c5490252802830c5b75b2de8e` |
| 21 | `products/zNDlSRpE1bLQgVATomlQ` | `0759e620e487c315be56af8d2542e8b2c6b436284bebb244725ed5eb014cafc9` |
| 22 | `purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ` | `7da7fdc5f0c39a885fd5a67f0a9c00ef7a0dd0d4067bcf6d4006526e68497d2e` |
| 23 | `roles/QpWWjAnT3J1XpVlNMoOf` | `1f11526917f338b26f83acfed430828a91023a8a84979487a110de0bbf648ef6` |
| 24 | `roles/inventory-clerk-role` | `df98e7d212a779656d04e3c2aa0f8f61df2c50002ffdce6a491e7f6b965b08d7` |
| 25 | `roles/manager-role` | `d537e85f55aa1c475519baba6782378669272d50b79ee845f74b40c26c7441a9` |
| 26 | `warehouses/sDDanco3cRNVJ3nvfVED` | `7d10c5dc64224ffafb104657442be0a5e8d168cef5b014868defb3b2208b9c8e` |

## Phase 8 — execution gate

| Gate | Result |
|---|---|
| freshSafetyBackup | **PASS** |
| decoderTestsPass | **PASS** |
| noAmbiguousInWriteSet | **PASS** |
| everyStagedFkResolves | **PASS** |
| everyTargetAbsent | **PASS** |
| noProtectedDocInWriteSet | **PASS** |
| allRequiredRecoveryIncluded | **PASS** |
| payloadHashesStable | **PASS** |

## Not done in this run

- No test-debris cleanup.
- No feature or workflow testing.
- No commit, push, reset or git history modification.
- No production write of any kind — these two files are the only outputs.

> **`FULL RESTORE DRY RUN READY — NO PRODUCTION WRITES`**