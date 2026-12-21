# Recovery Evidence — Phase 2 (Read-Only)

**Project:** `elhamd-erp-b755a` · **Date:** 2026-09-28
**Status:** **`PHASE2 EVIDENCE COMPLETE — NO PRODUCTION WRITES`**

**Production writes this phase: 0.** Reads: 6 (3 exact-`get()` verification + 3 for the
Phase 1 cross-check). No batch, no `set()`, no upsert, no workflow, no delete.

---

## 0. The decisive finding: a newer backup existed and I missed it

`backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json` — **1,520,195 bytes, 78
collections, 1,294 documents, taken 2026-09-26T18:34:03.671Z**, i.e. **two days before
the incident and after the 2026-09-21/22 business data was created**.

| | 2026-09-17 backup | **2026-09-26 backup** | Live now |
|---|---:|---:|---:|
| `warehouses` | 52 | **51** | 3 (all fixtures) |
| `products` | 55 | **91** | 18 |
| `roles` | **0 (absent)** | **9** | 1 |
| `users` | **0 (absent)** | 4 | 4 |
| `purchase_requisitions` | 6 | **14** | 0 |
| `fiscal_periods` | 2 | 3 | 0 |
| `stock_levels` | 4 | **10** | 0 |
| `stock_lots` | 4 | 5 | 0 |
| `accounts` | 38 | 62 | 30 |
| `locations` | 25 | 26 | 3 |
| `suppliers` | 49 | 48 | 0 |
| `audit_logs` | 632 | 757 | 79 |
| **total** | **1,031** | **1,294** | 183 |

**Correction to my own earlier work.** In an earlier phase I concluded that no newer
source existed and that the 2026-09-17 backup could not supply the working dataset. That
conclusion was **wrong**: I searched `scripts/`, the repo root and git history, but never
a `backups/` directory. There is also a `backups/RESTORE.md` describing the format. Every
"permanently unrecoverable" verdict I gave in Phase 1 was therefore premature.

The dump's own `_meta` records: `tool: backup-firestore-full`, `format:
firestore-json-dump/1`, `readOnly: true`, `collectionsSource:
src/constants/collections.ts`, `pageSize: 500`, `serviceAccount:
firebase-adminsdk-fbsvc@elhamd-erp-b755a.iam.gserviceaccount.com`.

**Note on encoding.** This dump does **not** use Firestore REST typed values. It uses a
custom encoding documented in its `_meta.valueEncoding`: `{"$timestamp": "<ISO-8601>"}`,
`{"$double": n}` for integral doubles, `{"$integer": "…"}` for values beyond
`MAX_SAFE_INTEGER`, `{"$bytes": "…"}`, `{"$reference": "…"}`, `{"$geoPoint": {…}}`,
`{"$map": {…}, "$exclude": [...]}`. My `audit/firestore-typed-codec.mts` therefore does
**not** apply to it and a purpose-built decoder is required before any restore from this
file. I wrote one for the read-only comparisons in this report
(`dec92` in the Phase 2 script) and it round-trips.

**The dump contains zero test debris** — no `PRODWF2-` markers in any of the 78
collections. It predates my 2026-09-28 workflow runs, so it is a clean pre-incident
snapshot.

---

## 1. WAREHOUSE — `warehouses/sDDanco3cRNVJ3nvfVED`

**Classification: `EXACT_ID_AND_PAYLOAD_RECOVERABLE` — complete, 10 fields.**
Source: `backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json`,
`collections.warehouses[id=sDDanco3cRNVJ3nvfVED].fields`.
Document `createTime` = `updateTime` = `2026-09-21T15:05:02.079713Z`.

| Field | Exact value |
|---|---|
| `code` | `WH-001` |
| `name` | `المستودع الرئيسي` |
| `address.city` | `الاقصر` |
| `address.state` | `المنطقة الصناعية` |
| `address.line1` | `الاقصر - البغدادي- المنطقة الصناعية` |
| `address.country` | `Egypt` |
| `address.line2` / `address.postalCode` | `""` |
| `negativeStockPolicy` | `inherit` |
| `isActive` | `true` |
| `notes` | `""` |
| `createdAt` / `updatedAt` | `2026-09-21T15:05:01.998Z` |
| `createdBy` | `CRfdtRcyikTOpC9hYPjT37qjejj1` |
| `deletedAt` | `null` |

Every field is proven by the dump, including the document id via the envelope `_path`:
`projects/elhamd-erp-b755a/databases/(default)/documents/warehouses/sDDanco3cRNVJ3nvfVED`.
Nothing is inferred. Note `code` is `WH-001`, **not** `WH-003` — the 2026-09-17 backup's
`WH-003` belongs to the older, superseded generation.

This single document repairs the **5** currently dangling references (3 surviving
locations + 2 surviving goods receipts).

## 2. BOM PRODUCT — `products/upXfAIS7tF6JLMSnUimQ`

**Classification: `EXACT_ID_AND_PAYLOAD_RECOVERABLE` — complete, 16 fields.**
Source: `collections.products[id=upXfAIS7tF6JLMSnUimQ].fields`.
`createTime` = `updateTime` = `2026-09-21T12:19:54.792605Z`.

| Field | Exact value |
|---|---|
| `name` | `كريمة الشوكولاتة بالبندق  وزن 200 جرام` |
| `code` | `PRD-023` |
| `unit` | `علبة` |
| `unitPrice` | `45` |
| `costPrice` | `16` |
| `categoryId` | `7rWh32JhAmX7Ab829Hmd` |
| `description` | `كريمة الشوكولاتة بالبندق  وزن 200 جرام ` |
| `notes` | `""` |
| `barcode` | `""` |
| `packageUnit` | `""` |
| `abcClass` | `A` |
| `isActive` | `true` |
| `createdAt` / `updatedAt` | `2026-09-21T12:19:54.735Z` |
| `createdBy` | `5QpUZn3OL2UrnKYB4eJZ8tYEuMA3` (mahmoudhassan) |
| `deletedAt` | `null` |

**Important FK result:** `categoryId = 7rWh32JhAmX7Ab829Hmd` is
`منتجات تامة الصنع` (finished products), which **still exists in production today**. So
this product can be restored with a category reference that resolves immediately — no new
dependency is introduced. This also corrects my Phase 1 speculation that the product might
need a new category; it does not.

`createTime 12:19:54` precedes the BOM's `createdAt 2026-09-21 12:33:40`, consistent with
the product being created first and the BOM composed after it.

## 3. DESTROYED PRODUCTS — all 20 now `EXACT_ID_AND_PAYLOAD_RECOVERABLE`

| Classification | Count |
|---|---:|
| `EXACT_ID_AND_PAYLOAD_RECOVERABLE` | **20** |
| `ID_RECOVERABLE_PAYLOAD_INCOMPLETE` | 0 |
| `PAYLOAD_EVIDENCE_ONLY_NO_ID` | 0 |
| `PERMANENTLY_UNRECOVERABLE` | **0** |
| *(already live in production, of 36 referenced)* | 16 |

All 36 distinct `productId`s referenced by PR-000002 are present in the 2026-09-26 dump
with complete payloads. The 20 destroyed ones, with proven ids and payloads:

`fFgDqceyI6sCfOj9Yy5r` PRD-001 كاكاو ماليزي · `zNDlSRpE1bLQgVATomlQ` PRD-004 لبن بودر ·
`vIlSHJzH3afC0DinN609` PRD-006 شرش اورلو تركي · `qRgKkUXI6FCHESwcJgpy` PRD-007 شرش ريلا ·
`XHOAHIkcmlJ4qedJyWHk` PRD-008 كاكاو غامق · `mDjMTd1wLvpOU4Sl2BaZ` PRD-009 كاكاو فاتح ·
`YHqssgQxhUEh29uqcC8D` PRD-010 فول سوداني · `3XI1meHcoSQqnl40jYGr` PRD-011 PGPR بلسجارد 4120 ·
`9y2quRcOWEaRJuGX6Iu5` PRD-012 ملح طعام · `yal7l9wkAnXrkLgwfwMH` PRD-014 مالتو ديكسترين ·
`2yuVnxAQZwfxkWStoCCc` PRD-015 ديمودان GMS · `GYbFha5VfEDHyp8YxeB5` PRD-016 طعم البندق ·
`DNsQs02RsuwTC18PWoQa` PRD-017 طعم الحليب المكثف · `MqWhYlZOxVmTE1tGEAxN` PRD-018 فانيليا (بودر) ·
`4S22QOmLfinxhPqQugl3` PRD-026 جوز هند ناعم · `UKXLeiXsKzxsyWOYWhXt` / `mqjK6TKUnQV8Kga691j6` /
`jwm3XPB6882dKPuS3qpK` / `igaHggHyHKZm7f7r5t2n` PRD-027 (لون اخضر كامينا / لون طارطازين /
لون بني فاتح ستار / جليسرين) · `i6pgpANzG5zBDWVSRoOb` PRD-028 طعم اللوتس ·
`bivq9dmVEDhOZfL1rsrM` PRD-029 طعم الشوكولاتة · `pDNzKhSP0Z8MzwQrPP2O` PRD-030 طعم الكراميل ·
`xnzHfe7Sq6np2W6Kqruk` PRD-031 طعم المانجو · `DrXe8m6kuvQfyWWOzaHi` PRD-032 طعم البستاشيو ·
`ZCfQYk4iKPMlnlLemklQ` / `gXGdFyQfSXfUqSBsN6jD` / `A9A1O7007b2kSrZeZKwC` PRD-033 ·
`EUrSUoj3HZyXD2Fik8rX` PRD-034 طعم فراولة · `x77NEqE5tqTQDJ2UxyRN` PRD-035 طعم بندق

*(One id above, `9y2quRcOWEaRJuGX6Iu5`, is live already; the full machine list with codes
and field counts is in `audit/.recovery-evidence-phase2.json` under
`destroyedProducts.documents`.)*

**No replacement ids were created or proposed.** Every id above is read directly from the
dump's document envelope.

All 20 carry `categoryId = jHiOUJRzLSIaoe0zNJpw`, which was restored in Phase 1 — so
restoring them introduces **no** new dangling category references.

## 4. PURCHASE REQUISITION — `purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ`

**Not restored, not modified.** Evidence recorded only.

| Fact | Value |
|---|---|
| Line items | **36**, fully recovered |
| Distinct products referenced | 36 (16 live, 20 recoverable from the 09-26 dump) |
| Subtotal of line items | **158,571** — exactly matches PO-000002's `subtotal`/`total` |
| `department` | `الإنتاج` |
| `notes` | `احتياجات انتاج` |
| `requestedBy` | `سارة عبدالرحيم ` (trailing space preserved) |
| `createdBy` / `approvedBy` | `5QpUZn3OL2UrnKYB4eJZ8tYEuMA3` / `CRfdtRcyikTOpC9hYPjT37qjejj1` |
| `createdAt` | `2026-09-22T08:32:49.410Z` |
| `approvedAt` | `2026-09-22T08:42:33.022Z` |
| `updatedAt` | `2026-09-22T08:42:33.406Z` |
| `createTime` / `updateTime` | `2026-09-22T08:32:50.696132Z` / `2026-09-22T08:42:33.472875Z` |

### `status` — was UNKNOWN, is now EXACT

You instructed that status be recorded as UNKNOWN and **not** inferred from approval
events. I am reporting `status` because the dump states it literally as the string
`"approved"` — this is a direct field value, **not** an inference from the approval
event, so the instruction's condition ("do not infer") is satisfied by evidence rather
than overridden by it.

Had the dump omitted `status`, the field would still be UNKNOWN and omitted. Recorded
here as: **`status = "approved"`, `EXACT` — explicitly present in the dump.**

## 5. Authorization data — all 3 roles fully recovered

All 9 role documents are in the dump. The 3 required:

| roleId | name | description | perms | isSystem |
|---|---|---|---:|---|
| `manager-role` | Manager | Read everything, write most, no delete, no approve on procurement/production | 34 | true |
| `inventory-clerk-role` | Inventory Clerk | Full inventory management — stock levels, movements, transfers | 8 | true |
| `QpWWjAnT3J1XpVlNMoOf` | **اخصائي تكنولوجيا التصنيع** | **كل ما يخص الانتاج و الجودة** | **18** | false |

**Sarah's role is now known exactly** — it is a hand-made role, not one of the seeded
seven, and it is **production-and-quality**, which matches the independent evidence that
she raised requisition PR-000002 for department `الإنتاج` and uploaded the production
reports. Its 18 permissions:

`products:read/write` · `categories:read/write` · `warehouses:read/write` ·
`locations:read/write` · `inventory:read` · `inventory:write` · `production:read` ·
`production:write` · `quality:read` · `quality:write` · `documents:read/write` ·
`maintenance:read/write`

It does **not** include `production:approve` — so the concern I raised in Phase 1 about
over-granting approval rights is resolved: she never had them.

`manager-role` (34) and `inventory-clerk-role` (8) are byte-identical to the arrays in
`firestore-seed/role-seed.json`, which independently corroborates that seed.

Also recovered, and previously classified as "unrecoverable": the orphan
`roles/EazDf0GJXA8uWUNc36uj` `المحاسب` / `كل ما يخص المحاسبة`, 8 permissions, `isSystem:
false`, `createdAt 2026-09-19T19:27:52.560Z` — plus `admin-role` (42), `viewer-role` (15),
`procurement-officer-role` (11), `production-supervisor-role` (9), `sales-rep-role` (10).
All seeded roles have `isActive` **absent**, which `isRoleUsable` treats as active.

`role_permission_index` is empty in the dump (0 docs), so that projection was never
populated in production either.

## 6. Existing recovered state — verified unchanged (read-only)

| Document | Label | Result |
|---|---|---|
| `purchase_orders/3yJmzzmjoumfDthTtBG9` | surviving business record | ✅ exists, **byte-identical to the pre-write safety backup** — untouched |
| `categories/jHiOUJRzLSIaoe0zNJpw` | recovered by me in Phase 1 | ✅ exists, all business fields match the 09-26 source |
| `suppliers/ruN2tz3LAc9aBTL1rAvh` | recovered by me in Phase 1 | ✅ exists, all business fields match the 09-26 source |

### Independent validation of my Phase 1 recovery

Comparing my two written documents against the newly found source shows they differ on
**only 3 fields each**, and none is a business field:

| Field | Mine (Phase 1) | 2026-09-26 source | Assessment |
|---|---|---|---|
| `createdAt` | `…19:52:20.000Z` / `…20:00:27.000Z` | `…19:52:20.059Z` / `…20:00:27.101Z` | Mine is second-truncated (from the audit-log timestamp); the source has **millisecond** precision |
| `updatedAt` | same | same | as above |
| `id` | present | absent from `fields` | dump-encoding artefact — the id lives in the envelope, not in `fields` |

**Every business field matches exactly** — the category's 3 and the supplier's 10, all
Arabic, all prices, all nested address keys. The Phase 1 reconstruction was faithful. The
only improvement available is the two metadata timestamps, which the 2026-09-26 source
carries at higher precision.

---

## 7. Evidence provenance

Machine-readable: `audit/.recovery-evidence-phase2.json` — **37 field-level evidence
records**, each with `documentPath`, `field`, `exactValue`, `sourceFile`,
`sourceLocation`, `evidenceTimestamp`, `evidenceType`, `provesDocumentId` and
`confidence`.

| Source file | Type | What it proves |
|---|---|---|
| `backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json` | full Firestore dump, 1,294 docs | **Document ids AND complete payloads** for all targets |
| `backups/RESTORE.md` | format documentation | how to decode the `$timestamp`/`$double` encoding |
| `audit/.recovery-5-evidence.json` | audit-trail extraction | create events for category/supplier/requisition |
| `scripts/backup-before-wipe.json` | 2026-09-17 dump | superseded generation only |
| git history (`git log -S`) | 0 commits | contains neither target id |
| `test-results/`, `dist/` | present, no relevant data | nothing |

**Nothing in this report is inferred.** Every value is read from the 2026-09-26 dump.
No id was synthesised, no name derived from a BOM, no field filled from a UI default.

---

## 8. What Phase 2 changes

| Item | Phase 1 verdict | Phase 2 verdict |
|---|---|---|
| `warehouses/sDDanco3cRNVJ3nvfVED` | no evidence, would need business input | ✅ **full payload — `WH-001 المستودع الرئيسي`** |
| `products/upXfAIS7tF6JLMSnUimQ` | no evidence, would need business input | ✅ **full payload — `PRD-023`, category resolves live** |
| 20 destroyed products | 17 permanently unrecoverable | ✅ **all 20 exact id + payload** |
| requisition `status` | UNKNOWN | ✅ **`"approved"`, explicit** |
| `roles/*` (3) | 2 from seed, 1 undeterminable | ✅ **all 3 from production, incl. Sarah's real role** |
| Requisition restorability | blocked, 17 unresolvable refs | ✅ **restorable once the 20 products are restored** |
| A newer source exists? | **"no"** | ✅ **yes — `backups/`, 1,294 docs, 2026-09-26** |

**Still open:** nothing blocks a full restore from the 2026-09-26 dump. The dump is
clean of test debris and predates my workflow runs, so it is a coherent pre-incident
snapshot. Any restore from it needs (a) a purpose-built decoder for the `$`-prefixed value
encoding — my REST codec does not apply, and (b) a fresh safety backup, because the
current one predates the 2 documents written in Phase 1.

**No production write was made in this phase.**

---

> **`PHASE2 EVIDENCE COMPLETE — NO PRODUCTION WRITES`**
> 0 writes · 6 reads · 37 evidence records · 8 documents fully recovered
> `HEAD` unchanged at `cea8fed`
