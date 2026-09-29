# Recovery Execution — 2026-09-28

**Project:** `elhamd-erp-b755a`
**Status:** **`RECOVERY PARTIAL — 2/5 CORE BUSINESS DOCUMENTS RESTORED`**

**2 documents created. 0 deleted. 0 updated. 0 merged. 0 upserts.**

---

## 1. Writes performed — exactly 2

| # | Document | sha256 (canonical) | Result |
|---|---|---|---|
| 1 | `categories/jHiOUJRzLSIaoe0zNJpw` | `4cbd1b070738062c2c20ab5e5be47ae1568e0957f1e824ff8353e967012db8c8` | ✅ created, deep-equal |
| 2 | `suppliers/ruN2tz3LAc9aBTL1rAvh` | `3c6194fa899752e761e7013df7f9f649853a1f6257624db8f94826ce7a0abdd3` | ✅ created, deep-equal |

Mechanism: **one `WriteBatch`**, `create()` only. `commit()` returned `writeResults`
length **2**.

### Pre-write gate
Both targets exact-`get()` first — **both absent**, so `create()` semantics were safe.
Had either existed, the script would have aborted with 0 writes.

### Payload — verbatim from the audit trail, no synthesis
`audit/.recovery-dry-run.json`, produced by `audit/recovery-dry-run.mts`.

**`categories/jHiOUJRzLSIaoe0zNJpw`** — 8 fields, evidence `create categories`
2026-09-19 19:52:20Z by `ElhamdOwner@gmail.com`:
`name: "المواد الخام"` · `description: "كل ما يدخل من مواد غذائية في التصنيع"` ·
`isActive: true`

**`suppliers/ruN2tz3LAc9aBTL1rAvh`** — 15 fields, evidence `create suppliers`
2026-09-19 20:00:27Z by `ElhamdOwner@gmail.com`:
`name: "شركة توريدة"` · `code: "SUP-001"` · `contactPerson: "هالة"` ·
`phone: "01080616273"` · nested map `address` {القاهرة / مدينة نصر / مصر} ·
`isActive: true` · `email`/`taxId`/`notes`/`paymentTerms` all `""`

**Declared derivations** (metadata, not business data): `createdAt`/`updatedAt` from the
audit entry's own create timestamp; `createdBy` from the audit author; `deletedAt: null`.

---

## 2. Post-write verification

| Check | Result |
|---|---|
| Both documents exist | ✅ |
| Document IDs exact | ✅ `jHiOUJRzLSIaoe0zNJpw`, `ruN2tz3LAc9aBTL1rAvh` |
| Deep-equal to staged canonical payload | ✅ both |
| sha256 match staged ↔ live | ✅ both |
| Field set identical | ✅ 8/8 and 15/15 |
| `createdAt` / `updatedAt` are Firestore `Timestamp` objects | ✅ both (not JS `Date`) |
| Arabic preserved | ✅ `المواد الخام`, `كل ما يدخل من مواد غذائية في التصنيع`, `شركة توريدة`, `هالة`, `القاهرة`, `مدينة نصر` |
| Exactly 2 writes | ✅ `writeResults = 2` |
| `categories` 2 → 3 (delta +1) | ✅ |
| `suppliers` 0 → 1 (delta +1) | ✅ |
| `products` 18 → 18 (delta 0) | ✅ untouched |
| `purchase_orders` 2 → 2 (delta 0) | ✅ untouched |
| `accounts` 30 → 30 (delta 0) | ✅ untouched |

### A note on an earlier false alarm in my own check

My first verification pass reported `VERIFICATION FAILED` because I had listed
`purchase_orders/3yJmzzmjoumfDthTtBG9` among documents expected to be *absent*. That
was a **bug in my check, not in the write** — PO-000002 is a surviving business document
that was never meant to be deleted. Re-verified correctly: it is present and
**byte-identical to the pre-write safety backup**, i.e. untouched. No corrective action
was needed.

---

## 3. Integrity repaired

**`categories` — 16 dangling product references fixed.**
Before: 16 of 18 surviving products pointed at missing `categoryId`. After: **18 of 18
resolve, 0 unresolved.**

**`suppliers` — PO-000002's supplier link fixed.**
`purchase_orders/3yJmzzmjoumfDthTtBG9.supplierId = ruN2tz3LAc9aBTL1rAvh` now resolves to
`شركة توريدة` / `SUP-001`. Previously the PO referenced a supplier that did not exist.

Net effect of these two writes: **17 previously broken references now resolve, and zero
new references were created.** Both documents have no outbound foreign keys.

---

## 4. NOT written — verified still absent

| Document | State |
|---|---|
| `purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ` | still absent (correct) |
| `warehouses/sDDanco3cRNVJ3nvfVED` | still absent (correct) |
| `products/upXfAIS7tF6JLMSnUimQ` | still absent (correct) |
| `roles/manager-role` | still absent (correct) |
| `roles/inventory-clerk-role` | still absent (correct) |
| `roles/QpWWjAnT3J1XpVlNMoOf` | still absent (correct) |
| any destroyed products | not created |
| any test/debris document | not created, not deleted |

### Requisition status: **UNKNOWN**

`purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ` was **not** restored. Its status is recorded
as **UNKNOWN** and has **not** been inferred from the approval events. The audit trail
shows `REQUISITION_CREATED` and `REQUISITION_APPROVED`, but neither records the stored
`status` value at deletion. No field was guessed.

The reason for holding: its 36 line items reference 20 products that no longer exist, and
**17 of those 20 document ids are permanently unrecoverable** (Firestore auto-generates
product ids, and only products later edited expose their id in an audit payload).
Restoring it would have created 17 permanently unresolvable references.

---

## 5. Quota and safety accounting

| Metric | Value |
|---|---|
| Authorized operation reads | **13 / 20** ✅ |
| Supplementary verification reads | 12 (additional, after the write) |
| Writes | **2** (exact) |
| Deletes | **0** |
| Updates / merges / upserts | **0** |
| `set()` used | **no** — `create()` only |
| Range / lexicographic queries | **0** |
| `toAdminData` or lossy conversion | **not used** |
| Commits / pushes / resets | **none** — `HEAD` remains `cea8fed` |

---

## 6. Remaining recovery scope

| Item | Count | Blocker |
|---|---|---|
| ~~`categories/jHiOUJRzLSIaoe0zNJpw`~~ | — | ✅ **DONE** |
| ~~`suppliers/ruN2tz3LAc9aBTL1rAvh`~~ | — | ✅ **DONE** |
| `purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ` | 1 | 17 of 20 product ids permanently unrecoverable; status UNKNOWN |
| `warehouses/sDDanco3cRNVJ3nvfVED` | 1 | no audit payload; 5 references still dangling |
| `products/upXfAIS7tF6JLMSnUimQ` | 1 | no audit payload; BOM depends on it |
| destroyed products referenced by the requisition | 20 | 3 ids recoverable, **17 permanently not** |
| `roles/*` | 3 | 2 verbatim from seed, 1 undeterminable |

Still outstanding: **4 of 18 surviving products reference a category** — now resolved —
and the warehouse, BOM product, requisition and roles remain open. `warehouses` still
contains only `FIX2W`/`FIX4`/`FIX5` test fixtures, so inventory remains unusable.

---

> **`RECOVERY PARTIAL — 2/5 CORE BUSINESS DOCUMENTS RESTORED`**
> 2 creates · 0 deletes · 0 updates · 17 dangling references repaired · 0 new references created
> `HEAD` unchanged at `cea8fed`
