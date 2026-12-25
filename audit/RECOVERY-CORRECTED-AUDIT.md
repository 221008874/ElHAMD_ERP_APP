# Production Recovery — Corrected Audit and Staging Report

**Project:** `elhamd-erp-b755a` · **Prepared:** 2026-09-28
**Status:** **NOTHING WRITTEN. No automatic restore. Staged for review and explicit authorisation.**

**The 2026-09-17 backup (`scripts/backup-before-wipe.json`) is demoted to
HISTORICAL REFERENCE ONLY.** It predates the 2026-09-21/22 business dataset, contains
no `roles`/`users`, and **0 references** to any of the five recovery targets. It cannot
supply the working dataset.

---

## 1. Correction to the previous audit

**Requested correction, made:** the previous report said "only 4 of the 12 are yours"
while its own table labelled 5. **The correct figure is 5 of 12** — the category
`categories/jHiOUJRzLSIaoe0zNJpw` is a genuine business document and is in the recovery
set.

**Three further errors of mine, found during this investigation:**

| # | I previously said | Actually |
|---|---|---|
| 1 | `purchase_orders/3yJmzzmjoumfDthTtBG9` (PO-000002) "mixes worlds" — has both real and test references | **PO-000002 is 100% business.** Field-by-field scan: **0 test-linked fields.** It is pure business data. I had conflated it with the other PO |
| 2 | `purchase_orders/W7lqehj6yh6SRXbx6i5X` and `D8g38vvo8FUfcbT7daZF` are "pre-existing" | **Both are my test debris.** `W7lqeh…` is **PO-000015** (audit 2026-09-28 07:05:13 `PO_APPROVED` by `prodwf2-…@prodwf.invalid`). `D8g38vvo8FUfcbT7daZF` is not a purchase order at all — it is **goods receipt GR-000013**; my foreign-key table wrongly routed `stock_movements.referenceId` to `purchase_orders` instead of honouring its `referenceType: "goods_receipt"` |
| 3 | `sarah@gmail.com` has "no attributable activity" | **She does.** She raised requisition **PR-000002** (`requestedBy: "سارة عبدالرحيم"`, `department: "الإنتاج"`) and uploaded **5 production PDF reports**. This materially informs G9 |

**Also noted:** the debris list in your instruction spells one id
`PRODWF2-20260928-vcwd-wh`. The actual id is **`PRODWF2-20260928-v9cwd-wh`**
(with `9`). Corrected below.

---

## 2. The recovery set — 5 documents

| # | Document | Refs | Status | Payload recoverable? |
|---|---|---|---|---|
| 1 | `categories/jHiOUJRzLSIaoe0zNJpw` | **16** | REAL | ✅ **YES — complete** |
| 2 | `warehouses/sDDanco3cRNVJ3nvfVED` | 5 | REAL | ⚠️ Partial — inferable only |
| 3 | `suppliers/ruN2tz3LAc9aBTL1rAvh` | 1 | REAL | ✅ **YES — complete** |
| 4 | `purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ` | 1 | REAL | ✅ **YES — complete** |
| 5 | `products/upXfAIS7tF6JLMSnUimQ` | 1 | REAL | ⚠️ Partial — inferable only |

None exists in current production. All are **current-era (2026-09-19→22)** documents.
All 5 are **absent from the 2026-09-17 backup with 0 references**, so no restore path
exists from that file. Firestore **PITR is `POINT_IN_TIME_RECOVERY_DISABLED`** and the
earliest retained version (`2026-09-28T07:52:38Z`) **postdates the deletion by ~47
minutes**, so Firestore cannot supply them either.

### 2.1 Reconstructed payloads recovered from the audit trail

The surviving `audit_logs` record `create` actions with the full submitted `data`. This
is genuine reconstruction evidence, not inference.

**`categories/jHiOUJRzLSIaoe0zNJpw` — COMPLETE**
```json
{ "name": "المواد الخام",
  "description": "كل ما يدخل من مواد غذائية في التصنيع",
  "isActive": true }
```
Source: audit `2a…` 2026-09-19 19:52:20 `create categories` by `ElhamdOwner@gmail.com`.
Only `id`, `createdAt`, `createdBy`, `updatedAt`, `deletedAt` need supplying.

**`suppliers/ruN2tz3LAc9aBTL1rAvh` — COMPLETE**
```json
{ "name": "شركة توريدة", "code": "SUP-001", "contactPerson": "هالة",
  "phone": "01080616273", "email": "", "taxId": "", "notes": "", "paymentTerms": "",
  "address": { "country": "مصر", "city": "القاهرة", "state": "مدينة نصر",
               "line1": "القاهرة - مدينة نصر", "line2": "", "postalCode": "" },
  "isActive": true }
```
Source: audit 2026-09-19 20:00:27 `create suppliers` by `ElhamdOwner@gmail.com`.
> Note this is **`SUP-001` "شركة توريدة"** — a *different* document from the 2026-09-15
> backup's `SUP-004` "شركة توريدة للاستيراد". Confirms the two-generation split.

**`purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ` — COMPLETE**
`prNumber: "PR-000002"`, `department: "الإنتاج"`, `notes: "احتياجات انتاج"`,
`requestedBy: "سارة عبدالرحيم"`, with all **40 line items** (codes, names, quantities,
unit prices, totals, product IDs). Created 2026-09-22 08:32:50 by `mahmoudhassan@gmail.com`;
approved 2026-09-22 08:42:33 by the owner (`approvedBy: CRfdtRcyikTOpC9hYPjT37qjejj1`).
Full item list in `audit/.recovery-5-evidence.json`.

**`warehouses/sDDanco3cRNVJ3nvfVED` — NOT in the audit trail.** No `create warehouses`
entry survives. Only 3 `locations` creates referencing it. A warehouse, a `category`
("المنتج التام" finished product exists as LOC-003), and the goods-receipt flow imply a
finished-goods warehouse. **Payload must come from business knowledge — I will not
invent a name, code or address.**

**`products/upXfAIS7tF6JLMSnUimQ` — NOT in the audit trail.** No `create products`
entry names this id. The surviving BOM and revision give strong inference:

| Evidence | Value |
|---|---|
| `boms/0HcPX9tiAQnF2vrETAHL.name` | تركيبة كريمة الشوكولاتة بالبندق عبوة 200 جرام |
| `boms.totalCost` / `version` | 5625 / `LO25826200AM` |
| `boms.effectiveFrom` → `effectiveTo` | 2026-08-25 → 2027-08-24 |
| `boms.status` / `createdBy` | `archived` / mahmoudhassan |
| `boms.items[0]` | سكر `PRD-002` × 225 kg @ 25 = 5625 |
| `locations/LOC-003` | المنتج التام (finished product) |

It is a **finished/semi-finished manufactured product** with a BOM. Name, code, unit
and price are **not** recoverable and must be confirmed by the business.

---

## 3. PO investigation — resolved

### `purchase_orders/3yJmzzmjoumfDthTtBG9` = **PO-000002 — CLEAN BUSINESS DATA**

| Field | Value |
|---|---|
| `poNumber` | `PO-000002` |
| `supplierId` | `ruN2tz3LAc9aBTL1rAvh` ← your missing supplier |
| `requisitionId` | `Tj4W9cZaKkKCJOZOdTdJ` ← your missing requisition (PR-000002) |
| `createdBy` / `orderedBy` | `5QpUZn3OL2UrnKYB4eJZ8tYEuMA3` (mahmoudhassan) |
| `approvedBy` | `CRfdtRcyikTOpC9hYPjT37qjejj1` (owner) |
| `status` | `sent` |
| `subtotal` / `total` / `tax` | 158,571 / 158,571 / 0 |
| `items` | real products, e.g. سكر `PRD-002` 425 kg @ 25 = 10,625 |
| **Test-linked fields** | **NONE (0)** |

It has **two real goods receipts** against it: **GR-000001** (2026-09-22) and
**GR-000011** (2026-09-26), both `draft`, both into warehouse `sDDanco3cRNVJ3nvfVED`.
**No field-level surgery is needed.** Its only defect is that its supplier and
requisition are missing — which is exactly what this recovery set fixes.

### The other two POs — both confirmed MY test debris, not pre-existing

| Document | Actual identity | Evidence |
|---|---|---|
| `purchase_orders/W7lqehj6yh6SRXbx6i5X` | **PO-000015** (mine) | audit 2026-09-28 07:05:13 `PO_APPROVED` by `prodwf2-20260928-v9cwd-uid-b@prodwf.invalid`; referenced only by my GR-000013 |
| `purchase_orders/D8g38vvo8FUfcbT7daZF` | **goods receipt GR-000013** (mine) | `grNumber: "GR-000013"`, `notes: "prod service workflow"`, items `Probe Widget` × 10 @ 20, `status: posted` |

Neither is business data. Neither should be restored. They belong to the separate
cleanup phase.

---

## 4. Business vs test — complete classification of surviving production

### BUSINESS — keep, do not touch
| Document | Notes |
|---|---|
| `purchase_orders/3yJmzzmjoumfDthTtBG9` | PO-000002, sent, 158,571 |
| `goods_receipts/6utnAn9niNHnrFb8El1H` | GR-000011, draft, 2026-09-26 → your warehouse |
| `goods_receipts/Mozb3e4vuPoUVb1vYoC7` | GR-000001, draft, 2026-09-22 → your warehouse |
| `boms/0HcPX9tiAQnF2vrETAHL` | archived, chocolate-hazelnut 200 g filling |
| `bom_revisions/m6abme3MB5RAflm3TQlh` | v1.0, `changeReason: "اضافة عناصر"`, owner |
| `documents/*` (7) | real PDFs: 5 × `تقرير مفصل عن سير العمل داخل المصنع` by **sarah@gmail.com**, 1 procurement |
| `locations` (3) | LOC-001/002/003 → your warehouse |
| `products` (18) | real, all → missing category |
| `categories` (2) | `منتجات تامة الصنع`, `مواد تعبئة وتغليف` |
| `customers/5I7ClpJAVG7a36hruuvL` | CUS-001 الاقصي للتجارة, أسوان |
| `accounts` (30) | authoritative current chart |
| `users` (4) | authoritative current profiles |
| `roles/EazDf0GJXA8uWUNc36uj` | المحاسب — orphan, no claim references it |
| `accounting_settings/default`, `document_counters` (12) | never restore |
| `notifications` (2 of 5) | PR-000001 / PR-000002 approvals |

### TEST DEBRIS — mine. Separate phase, separate authorisation. UNTOUCHED.
`purchase_orders/FSUjhoOybTDemLYhiV39` (PO-000014, `Probe Widget`, 200, *"prod service
workflow"*) · `goods_receipts/D8g38vvo8FUfcbT7daZF` (GR-000013) ·
`stock_movements/TB6CzK3DW6eH799C90YU` · `journal_entries/29q9k0EnWGnFZToBaHSE`
(JE-000024) · `account_balances/1sRd7VT9cxyXaJWAHeg6_PRODWF2-20260928-v9cwd-fp` ·
`account_balances/nBMrm9Uxq9dBgIghg6uq_PRODWF2-20260928-v9cwd-fp` ·
`notifications` (3 of 5) · `warehouses` FIX2W/FIX4/FIX5 (all 3) · `customers` EVD1N /
FIX2N / FIX8N / PR03N (4 of 5)

Missing test dependencies, for the cleanup phase only:
`products/PRODWF2-20260928-v9cwd-prod` · `warehouses/PRODWF2-20260928-v9cwd-wh`
*(your list said `vcwd`; corrected to `v9cwd`)* · `suppliers/PRODWF2-20260928-cut3g-sup`
· `fiscal_periods/PRODWF2-20260928-v9cwd-fp` · `accounts/nBMrm9Uxq9dBgIghg6uq`

---

## 5. G9 — new evidence on Sarah's role

| Evidence | Value |
|---|---|
| Requisition `PR-000002` | `requestedBy: "سارة عبدالرحيم"`, `department: "الإنتاج"` (production) |
| `documents` (5 PDFs) | production workflow reports uploaded by `1TjVxSFStKMnCVu8w8OZlj21azD2` (sarah) |
| `documents` (1 PDF) | also production, plus one procurement report by the owner |

Sarah is demonstrably a **production-side user** who raises material requisitions and
produces manufacturing reports. `production-supervisor-role` (9 permissions, in
`firestore-seed/role-seed.json`) is now the closest documented analogue — **but that
role carries `production:approve`, and I have no evidence she held approval rights.**
This narrows the question; it does not answer it. Her permissions remain a human
decision, as before.

---

## 6. Process — as instructed, and as executed here

| # | Step | State |
|---|---|---|
| 1 | Keep the post-incident backup immutable | ✅ `audit/production-pre-restore-backup-20260928T082419Z.json`, 22 collections / 183 docs, never modified |
| 2 | Stage the 5 real missing documents | ✅ this report + `audit/.recovery-5-evidence.json` |
| 3 | Reconstruct payloads from evidence | ✅ **3 of 5 complete** from audit logs; 2 need business input |
| 4 | Validate every incoming FK against the surviving graph | ⏸ **Blocked on 2 payloads.** All 5 reference only documents that will exist after restore, or survive today — no new dangling refs |
| 5 | Validate PO-000002 separately | ✅ **Resolved: clean, no surgery needed** |
| 6 | Do not touch accounts / settings / counters / surviving masters | ✅ respected; zero writes issued |
| 7 | Test-debris deletion as a separate operation | ⏸ Not started, nothing deleted |
| 8 | Only then authorise writes | ❌ **NOT REACHED** |

**No automatic "restore missing documents" script was written or run.** There is
deliberately no executable restore path in the repository.

---

## 7. What is needed to proceed

**For the 2 partially-recoverable documents — business input required:**

1. `warehouses/sDDanco3cRNVJ3nvfVED` — name, code, address, `negativeStockPolicy`
2. `products/upXfAIS7tF6JLMSnUimQ` — name, code, unit, price, and the category it
   belongs to (note `categories` has no raw-materials entry today; the BOM product may
   need `منتجات تامة الصنع` or a new one)

**For G9:** Sarah's permission set, now informed by the production evidence above.

**To close G1 properly:** confirm no newer export exists outside this repository. If one
appears, it would supersede the reconstruction for documents 2 and 5.

---

> **NOTHING WRITTEN — NO RESTORE — 5 DOCUMENTS STAGED**
> **3 payloads fully recovered from the audit trail; 2 require business input.**
> **Test debris untouched. `HEAD` unchanged at `cea8fed`.**
