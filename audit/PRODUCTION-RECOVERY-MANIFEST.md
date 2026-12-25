# Production Recovery Manifest

**Project:** `elhamd-erp-b755a`
**Generated:** 2026-09-28
**Phase:** 1 - READ ONLY. No restore performed. No production write or delete of any kind was issued in this phase.

> **`RECOVERY MANIFEST READY - NO RESTORE PERFORMED`**

---

## 0a. CORRECTION (2026-09-28, later the same day) - the candidate list in section 4 is WRONG

Section 4 originally presented **305 candidates** as satisfying a "not a test fixture"
gate. **That gate was assumed, never verified, and it is false.** Authenticity analysis
of the backup content (`audit/data-authenticity.mts`, `audit/.data-authenticity.json`)
shows the master data is overwhelmingly **generated test fixtures**:

| Marker family | Examples |
|---|---|
| `UT####` / `IT####` prefixes | `UT1099 عميل-معدلة`, `UT1738 مكان`, `UT9308N منتج-حذف`, `IT0946@uitest.local` |
| `FIX*` ids and names | `FIX2WDFIX2N مخزن-حذف`, `FIX4WFIX4N مخزن` |
| `EVD*` / `PR0*` / `UXPO` | `EVD1N عميل-حذف`, `UT7463-UXPO` |
| Arabic suffix verbs | `-معدلة` (modified), `-حذف` (deleted) |
| `@uitest.local` emails | 63 `uitest` auth accounts created 2026-09-10..17 |

Verified totals across the 1031 backup documents:

| Class | Count |
|---|---|
| **REAL business records** | **6** |
| TEST FIXTURES | 289 |
| SYSTEM config (`accounts` 38, `fiscal_periods` 2, `accounting_settings` 1, `document_counters` 17) | 58 |
| UNCLASSIFIED (mostly the 632 `audit_logs` + transactional docs with no `name` field) | 678 |

**The correct restore set is therefore ~6 REAL records + 40 SYSTEM documents, not 305.**
Restoring the 305 list would have repopulated production with ~250 test fixtures. The
real-data restore set is enumerated in `audit/DATA-AUTHENTICITY-ANALYSIS.md`.

---

## 0. Incident scope

On 2026-09-28 a post-run "orphan fixture" verification script I wrote used the
predicate `where('__name__', '>=', TAG)`. Document IDs are compared
**lexicographically**, so that predicate matched **every document whose ID sorted
at or after the run tag** - not just fixtures - and the script deleted each match.
Pre-existing production data was destroyed. This was my error.

## 1. Method and its safety properties

`audit/prod-recovery-manifest.mts` performed **41 read operations** in total -
exactly **one bounded `limit(1000)` snapshot per collection** across the 41
collections present in the backup.

| Property | Status |
|---|---|
| Writes / deletes / updates | **none** - the comparator contains no `set`, `update`, `delete` or batch call |
| Lexicographic ID ranges | **none** - no range predicate of any kind |
| Collection-wide deletes | **none** |
| Snapshot truncation | **none** - no collection reached the 1000 limit |
| Backup format | raw Firestore REST typed values; document id taken from the `name` path segment |

Exhaustive per-document results: `audit/.recovery-manifest.json`.

## 2. Census - backup (2026-09-17) vs current production

**1031 backup documents. 1021 missing. 0 byte-identical. 10 present but different.
160 exist now that are not in the backup.**

| Collection | Backup | Current | Missing | Present-differ | Current-only |
|---|---|---|---|---|---|
| `accounts` | 38 | 30 | **38** | 0 | 30 |
| `accounting_settings` | 1 | 1 | 0 | **1** | 0 |
| `assets` | 1 | 0 | 1 | 0 | 0 |
| `audit_logs` | 632 | 79 | 632 | 0 | 0 |
| `boms` | 1 | 0 | 1 | 0 | 0 |
| `capas` | 1 | 0 | 1 | 0 | 0 |
| `categories` | 28 | 2 | **28** | 0 | 2 |
| `cost_centers` | 1 | 0 | 1 | 0 | 0 |
| `customer_invoices` | 1 | 0 | 1 | 0 | 0 |
| `customers` | 49 | 5 | **49** | 0 | 5 |
| `deliveries` | 1 | 0 | 1 | 0 | 0 |
| `depreciation_runs` | 2 | 0 | 2 | 0 | 0 |
| `document_counters` | 17 | 12 | 0 | **9** | 12 |
| `documents` | 2 | 7 | 2 | 0 | 7 |
| `fiscal_periods` | 2 | 0 | **2** | 0 | 0 |
| `goods_receipts` | 6 | 3 | 6 | 0 | 3 |
| `journal_entries` | 13 | 1 | 13 | 0 | 1 |
| `locations` | 25 | 3 | **25** | 0 | 3 |
| `maintenance_work_orders` | 1 | 0 | 1 | 0 | 0 |
| `mrp_planned_orders` | 1 | 0 | 1 | 0 | 0 |
| `mrp_results` | 1 | 0 | 1 | 0 | 0 |
| `mrp_runs` | 1 | 1 | 1 | 0 | 1 |
| `ncrs` | 2 | 0 | 2 | 0 | 0 |
| `payments` | 2 | 0 | 2 | 0 | 0 |
| `production_orders` | 2 | 0 | 2 | 0 | 0 |
| `production_routings` | 1 | 0 | 1 | 0 | 0 |
| `products` | 55 | 18 | **55** | 0 | 18 |
| `purchase_orders` | 14 | 2 | 14 | 0 | 2 |
| `purchase_requisitions` | 6 | 0 | 6 | 0 | 0 |
| `quality_inspections` | 2 | 0 | 2 | 0 | 0 |
| `quotations` | 1 | 0 | 1 | 0 | 0 |
| `sales_orders` | 1 | 0 | 1 | 0 | 0 |
| `spare_part_usage` | 1 | 0 | 1 | 0 | 0 |
| `spare_parts` | 1 | 0 | 1 | 0 | 0 |
| `stock_levels` | 4 | 0 | **4** | 0 | 0 |
| `stock_lots` | 4 | 0 | **4** | 0 | 0 |
| `stock_movements` | 7 | 1 | 7 | 0 | 1 |
| `supplier_invoices` | 1 | 0 | 1 | 0 | 0 |
| `suppliers` | 49 | 0 | **49** | 0 | 0 |
| `warehouses` | 52 | 3 | **52** | 0 | 3 |
| `work_centers` | 1 | 0 | 1 | 0 | 0 |

Tally: `MISSING_FROM_CURRENT 1021` - `PRESENT_MATCH 0` - `PRESENT_DIFFERENT 10` -
`CURRENT_ONLY 160` - `STALE_BACKUP 0` - `UNRESOLVED 0` (mechanical count; see the
manual triage in sections 3-7, which reclassifies much of this as UNRESOLVED).

**`PRESENT_MATCH = 0` is itself significant.** Not one surviving document matches
the 2026-09-17 backup byte-for-byte, and the 10 that share an ID all differ. Two
readings are possible and I cannot distinguish them from local evidence: either 11
days of normal activity changed every touched document, or the current documents are
a different generation entirely. Treated as `UNRESOLVED`, never as safe to overwrite.

## 3. CRITICAL GAP - `roles` and `users` are NOT in the backup

The backup holds **41 collections and neither `roles` nor `users`**. Current state
(read-only):

| Collection | Now | Consequence |
|---|---|---|
| `roles` | **1 document** (id `EazDf0GJXA8uWUNc36uj`, 8 permissions) | **All system roles are gone.** No admin, owner, viewer, inventory-clerk, procurement-officer or equivalent. `AuthorizationService.resolveAuthContext()` reads the caller's role document; with no role document the app cannot authorize anyone. **Most urgent problem, and the backup cannot fix it.** |
| `users` | **4 documents** | Firestore user profiles largely gone |
| Firebase Auth | **65 accounts still present** | Sign-in credentials survived; only the Firestore profile/role linkage is missing |

`roles` restoration is **`UNRESOLVED - HUMAN REVIEW`**, and the evidence now shows it
**cannot be recovered by data restore.** Four independent sources were checked:

1. **The backup has no `roles` collection.** 41 collections, `roles` absent.
2. **`role_permission_index` is empty** (0 documents). This projection
   (`src/types/firebase/roles.ts:41`) mirrors each role's permission set, so it was
   the one automatic recovery path. It was emptied by the same delete.
3. **The 4 surviving `users` reference 4 mutually inconsistent, all-dangling roleIds:**

   | User | Email | `roleId` referenced | Role doc exists? |
   |---|---|---|---|
   | `5QpUZn3OL2UrnKYB4eJZ8tYEuMA3` | mahmoudhassan@gmail.com | `manager-role` | **no** |
   | `CRfdtRcyikTOpC9hYPjT37qjejj1` | ElhamdOwner@gmail.com | `owner` | **no** |
   | `WETCryBprOdcKUdrV6kr58pACbQ2` | approver@uitest.local | `admin-role` | **no** |
   | `1TjVxSFStKMnCVu8w8OZlj21azD2` | sarah@gmail.com | `QpWWjAnT3J1XpVlNMoOf` | **no** |

   The ids follow **at least three different conventions** (`owner`, `admin-role`,
   `manager-role`, plus an opaque auto-id), so there is no single role set to
   reconstruct. The permission sets of all four are **unknown**, and for
   `QpWWjAnT3J1XpVlNMoOf` even the role's *name* is unknown.
4. **The code holds the permission vocabulary but no role mapping.**
   `ALL_PERMISSIONS` (`src/types/firebase/roles.ts:13`, from
   `src/constants/permissions.ts`) lists every permission a role may hold, and there
   is **no** `roleId -> permissions` preset anywhere in `src/`. Roles were configured
   in the database, not in code, which is precisely why they are unrecoverable.

The single surviving role is `EazDf0GJXA8uWUNc36uj`, named `المحاسب` (accountant),
8 permissions (`assets:read`, `assets:write`, `accounting:read`, `accounting:write`,
`accounting:post`, `sales:approve`, `reports:read`, `reports:export`). It is
referenced by **none** of the surviving users, and its id is not one any user points
at.

**Consequence: restoring master data alone will NOT make this application usable.**
`AuthorizationService.resolveAuthContext()` resolves the caller's `roleId` against a
`roles` document; with the role set undefined, every user is unauthorized. Defining
the role set is an **operator decision** - a business choice about who may do what -
and I will not invent it or guess the permission sets.

## 4. Recovery candidates - identity and configuration first

Every row satisfies the four gates: **in backup AND absent now AND not a test
fixture AND identifiable as legitimate pre-existing data.** These are *candidates
for approval only*. Nothing has been written.

| Priority | Collection | Candidates | Note |
|---|---|---|---|
| P0 | `accounts` | **38** (ids `1000`, `1100`, `1110`, ...) | Seeded chart of accounts; **prerequisite for any posting**. All absent. |
| P0 | `fiscal_periods` | **2** (`2026`, `2027`) | Without an open period **no journal entry can be posted** |
| P0 | `categories` | **28** | Master data |
| P0 | `warehouses` | **52** | Master data |
| P0 | `locations` | **25** | Master data; warehouses reference them |
| P0 | `suppliers` | **49** | Currently **0** - blocks all procurement |
| P0 | `customers` | **49** | Currently 5 |
| P0 | `products` | **55** | Currently 18 |
| P1 | `stock_levels` | **4** | Currently **0**; only restorable after the referenced product and warehouse IDs are restored |
| P1 | `stock_lots` | **3 of 4** | `f7SaGkRCCXAvd1PuCKvw` is **excluded** - see section 4a |
| P1 | `roles` | **0 candidates - UNRESOLVED** | Not in backup; see section 3 |
| P1 | `users` | **0 candidates - UNRESOLVED** | Not in backup |

Ordering constraint for any approved restore:
`accounts` + `fiscal_periods` then `categories` / `warehouses` / `locations`, then
`suppliers` / `customers` / `products`, then `stock_levels` / `stock_lots`, then
transactional documents. Restoring stock before its product and warehouse parents
would re-create dangling references.

### 4a. Referential-integrity pre-flight - 305 of 306 candidates are clean

`audit/restore-referential-integrity.mts` (local only, no network) resolves every
foreign key in the candidate set against both the restorable set and the documents
that still exist in production.

| Checked | Count |
|---|---|
| `locations.warehouseId` -> `warehouses` | 25 |
| `products.categoryId` -> `categories` | 55 |
| `stock_levels.productId` / `.warehouseId` | 4 / 4 |
| `stock_lots.productId` / `.warehouseId` | 4 / 4 |
| **Dangling references** | **2** |

Both dangling references are in the single document `stock_lots/f7SaGkRCCXAvd1PuCKvw`,
which points at `productId RkkERRJLsw4ynnkQpQAj` and `warehouseId ZQMsqhi9lPZnQQJ2CjQN`.

**These two ids exist nowhere in the backup as document ids** - they appear only
inside `audit_logs` entries and in this one `stock_lot`. The referenced product and
warehouse were therefore **already deleted before the 2026-09-17 backup was taken**.
This document was orphaned *before* the incident, and restoring it would propagate a
pre-existing dangling reference. It is **excluded** from the candidate set, leaving
**305 candidates, all referentially clean**.

## 5. Transactional collections - stronger evidence required

`purchase_orders` (12), `purchase_requisitions` (6), `goods_receipts` (6),
`journal_entries` (13), `audit_logs` (632), `payments` (2), `production_orders` (2),
`quality_inspections` (2), `depreciation_runs` (2) and the single-document
collections.

These reference master data, and their 11-day-old totals may no longer agree with
current stock or accounts. **`audit_logs` (632) is explicitly excluded**: an
append-only audit trail must not be back-dated. The loss should be recorded, not
rewritten. All transactional rows remain **`UNRESOLVED - HUMAN REVIEW`** until the
master-data restore is decided and referential integrity can be checked.

## 6. Must NOT be overwritten

| Collection | ID | Classification | Reason |
|---|---|---|---|
| `accounting_settings` | `default` | `PRESENT_DIFFERENT` | A **singleton** holding live posting configuration. It exists and differs from the 17 Sep backup; current is authoritative. **Never overwrite.** |
| `document_counters` | `GR`, `JE`, `MRP`, `PR`, `QTE`, `SI`, `SO`, `purchase_orders`, `production_orders` | `PRESENT_DIFFERENT` | Monotonic counters. Restoring the September values would **re-issue already-consumed document numbers**. **Never restore.** |

## 7. Ambiguous records

- **The 160 `CURRENT_ONLY` documents.** Created after 2026-09-17 so absent from the
  backup. Many are plausibly seed or demo data (`scripts/seed-emulator.ts`) or
  artifacts of my own probes. None is a restore target, and none may be deleted
  without a separate decision. **`UNRESOLVED - HUMAN REVIEW`**
- **`PRESENT_DIFFERENT` (10 documents).** Existed under the same ID with different
  content; provenance unknown. **`UNRESOLVED - HUMAN REVIEW`**
- **Encoding fidelity: VERIFIED, no content loss.** `audit/restore-encoding-proof.mts`
  (local only, imports no Firebase SDK, makes no network call) round-trips all 1031
  backup documents:
  - **877 documents contain non-ASCII (Arabic) text and all survive decoding
    byte-for-byte** (e.g. `accounts/1000.name = "الأصول"`). **0** encoding corruptions.
  - **0** content-loss mismatches. **0** `PRESENT_MATCH`-hiding differences.
  - 34 documents differ only by **sub-millisecond timestamp precision** - the same
    instant written as `2027-01-01T00:00:00.000Z` instead of `2027-01-01T00:00:00Z`.
    Semantically identical; disclosed rather than hidden.
  - The backup's timestamp-shape heuristic (`toAdminData`,
    `audit/prod-recovery-manifest.mts:49`) produces **0 misclassifications** on this
    data: no genuine `stringValue` field is mistaken for a timestamp.
  - **Hazard for whoever writes the restore:** the backup holds **2050 timestamp
    fields, of which 425 are nested inside `mapValue`/`arrayValue` up to 5 levels
    deep.** `toAdminData` converts **only top-level** strings to `Date`. A writer that
    reuses it as-is will flatten those timestamps into plain strings and corrupt all
    1031 documents. The restore writer **must** convert timestamps **recursively**,
    driven by the original typed value rather than by the string's shape.
- **`STALE_BACKUP` - none identified.** The backup is 11 days old; any document
  changed after 2026-09-17 would be restored at a stale revision if it were missing
  now. Given every present document differs, staleness must be re-examined per
  document at approval time.

## 8. Pre-flight verification completed (all local, zero production writes)

Three offline checks now stand between this manifest and a safe restore. All three
import no Firebase SDK and issue no network request, except where a bounded read is
explicitly noted.

| Check | Script | Result |
|---|---|---|
| Encoding fidelity | `restore-encoding-proof.mts` | **PASS** - 0 content loss across 1031 documents; 877 Arabic-bearing documents decode intact; 34 documents differ only by sub-ms timestamp precision |
| Referential integrity | `restore-referential-integrity.mts` | **PASS after 1 exclusion** - 305 candidates clean; `stock_lots/f7SaGkRCCXAvd1PuCKvw` excluded as pre-existing orphan |
| Document classification | `prod-recovery-manifest.mts` | **41 bounded reads**; no writes, no ranges |

**Not verified, and blocking:** the `roles` set (section 3). It cannot be recovered by
any of the three checks above, and it must be decided by the operator before the
application is usable again.

## 9. Status

- **No restore performed.** No production write, update or delete was issued in this
  phase. The only production operations were 41 bounded reads plus one bounded read
  each of `roles`, `users` and a Firebase Auth user listing.
- **No lexicographic ranges, collection-wide deletes, broad writes or blind backup
  replacement were used**, in this phase or in the manifest generator.
- Any future restoration must target an **exact document ID**, be approved
  explicitly, and restore in the ordering given in section 4.

> **`RECOVERY MANIFEST READY - NO RESTORE PERFORMED`**
