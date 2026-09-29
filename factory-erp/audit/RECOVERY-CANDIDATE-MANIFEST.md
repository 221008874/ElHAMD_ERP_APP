# Recovery Candidate Manifest — the 7 documents

**Project:** `elhamd-erp-b755a`
**Prepared:** 2026-09-28
**Status:** **STAGED — READ ONLY. NOTHING WRITTEN. AWAITING G2 APPROVAL.**

Source: `scripts/backup-before-wipe.json` (2026-09-17) — the historical recovery
source, unmodified.
Serialization: `audit/firestore-typed-codec.mts`, proven exact by
`audit/restore-codec-proof.mts`.
Generated payloads: `audit/.recovery-7-payloads.json` (all 7 byte-exact).

---

## The 7 documents

| # | Collection | Document ID | Business identifier | Byte-exact | Absent by ID | Absent by code |
|---|---|---|---|---|---|---|
| 1 | `fiscal_periods` | `2026` | period 2026, `granularity yearly`, `status open` | ✅ | ✅ | n/a |
| 2 | `fiscal_periods` | `2027` | period 2027, `granularity yearly`, `status open` | ✅ | ✅ | n/a |
| 3 | `warehouses` | `3IE7h5ny5x2KAbG5DDBG` | `WH-003` **مقر المصنع** | ✅ | ✅ | ✅ no current doc has `WH-003` |
| 4 | `categories` | `xQ0bDMNXEO1ITQNtqS0o` | **المواد الخام** (raw materials) | ✅ | ✅ | ✅ no name collision |
| 5 | `customers` | `B0zq4buugknHZfEsFfwP` | `CUS-003` **البان الخير** | ✅ | ✅ | ✅ |
| 6 | `suppliers` | `vHQ0Jg0AUyg5pTsqQT0s` | `SUP-004` **شركة توريدة للاستيراد** | ✅ | ✅ | ✅ `suppliers` is empty |
| 7 | `products` | `cExJiu7CsVCfHgIXirWS` | `PRD-004` **بي جي بي ار** (PPR) | ✅ | ✅ | ✅ |

**No target exists in current production by document ID or by business code, so
none of the 7 can overwrite anything.** Verified against the fresh safety backup
`audit/production-pre-restore-backup-20260928T082419Z.json`.

## Field inventory (proof of what would be written)

| Collection | Fields | Notable typed values |
|---|---|---|
| `fiscal_periods/2026` | 8 | 4 × `Timestamp` (`startDate` `2026-01-01`, `endDate` `2026-12-31T23:59:59`) |
| `fiscal_periods/2027` | 8 | 4 × `Timestamp` |
| `warehouses/3IE7…` | 10 | 2 × `Timestamp`; `address` is a nested **Map** (6 keys, Arabic: `الاقصر- البغدادي- الوحدة 30`, `country مصر`) |
| `categories/xQ0b…` | 7 | 2 × `Timestamp` |
| `customers/B0zq…` | 14 | 2 × `Timestamp`; `address` nested Map; `contactPerson محمود جمعة`; `paymentTerms Net 15`; `phone 01000848831` |
| `suppliers/vHQ0…` | 14 | 2 × `Timestamp`; `address` nested Map; `contactPerson هالة`; `phone 01021877059` |
| `products/cExJ…` | 13 | 2 × `Timestamp`; `categoryId → xQ0bDMNXEO1ITQNtqS0o`; `unit كجم`; `abcClass A` |

Nesting depth observed: 2–3. All timestamps are **top-level**; the 2050 timestamp
fields in the backup contain **0 nested timestamps** (an earlier claim of 425 nested
was a counter bug — see `audit/.restore-codec-proof.json`).

## Dependency order (verified)

```
1. fiscal_periods/2026, fiscal_periods/2027     no inbound refs
2. (accounts — nothing staged)                   both subsets EXCLUDE/REVIEW
3. warehouses/3IE7h5ny5x2KAbG5DDBG               no outbound refs
4. categories/xQ0bDMNXEO1ITQNtqS0o               no outbound refs
5. customers/B0zq4buugknHZfEsFfwP                isolated
6. suppliers/vHQ0Jg0AUyg5pTsqQT0s                isolated
7. products/cExJiu7CsVCfHgIXirWS                 requires step 4 (categoryId)
```

`locations/vca6mmrp5GSEj823QLor` is **HELD** — it would require step 3 and is
blocked by the `LOC-003` code collision.

## Held, excluded, never-restore

| Item | Status |
|---|---|
| `locations/vca6mmrp5GSEj823QLor` (`LOC-003` مواد خام) | **REVIEW — HELD.** Current `LOC-003` is `المنتج التام`; restoring both duplicates the code |
| `accounts` × 19 (code collides with current) | **EXCLUDE** — would duplicate existing accounts |
| `accounts` × 19 (default-chart parents absent) | **REVIEW** — extending the real chart is a business decision |
| `document_counters` × 9 | **NEVER RESTORE** — monotonic; would re-issue consumed document numbers |
| `accounting_settings/default` | **NEVER RESTORE** — live singleton, current is authoritative |
| `audit_logs` (79 current / 632 in backup) | **NEVER RESTORE** — append-only trail must not be back-dated |
| `journal_entries/29q9k0EnWGnFZToBaHSE` (`JE-000024`) | **EXCLUDE** — my test fixture, 2 dangling refs, flagged not removed |
| 289 test fixtures | **NEVER RESTORE** |
| 63 `uitest` auth accounts | **EXCLUDE** — Auth is outside Firestore scope |
| `roles`, `users` | **UNRESOLVED** — see `audit/ROLES-DECISION-PACKAGE.md` |
| 3 `FIX*` warehouses, 4 `FIX*`/`EVD*`/`PR0*` customers | left in place — **not deleted** |

The recovery set is **not expanded** beyond these 7.

## Write plan (NOT EXECUTED — for review only)

A future approved restore must, per document: resolve an **exact** document path
`projects/elhamd-erp-b755a/databases/(default)/documents/{collection}/{id}`, re-read
the target to confirm it is still absent, deserialize with
`documentToWritePayload`, then a single `set()` with **no merge mask** (never `update`,
which would not create a missing document). It must never issue a range query, a
collection-wide write, or a delete. It must use `firestore-typed-codec.mts` and
**must not** use `toAdminData` — that heuristic corrupts 397 of 1031 backup documents.

## Gates

| Gate | State |
|---|---|
| G1 fresh safety backup | ✅ **MET** — `audit/production-pre-restore-backup-20260928T082419Z.json`, 22 collections / 183 documents, verified complete and readable, 0 truncations |
| G2 human approval | ❌ **UNMET** |
| G9 roles decision | ❌ **UNMET** |
| G3 no destructive ops | ✅ met by design |
| G4 no fixture restoration | ✅ met |
| G5 no overwrite | ✅ met — all 7 absent by ID and code |
| G6 dependency validation | ✅ met |
| G8 encoding-safe path | ✅ **MET** — codec proven byte-exact on all 7 targets |

> **STAGED — NOTHING WRITTEN — AWAITING G2 APPROVAL**
