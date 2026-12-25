# Data Authenticity Analysis — what is real, what is test

**Project:** `elhamd-erp-b755a`
**Date:** 2026-09-28
**Method:** backup-content analysis + 6 bounded production reads (master collections only). No writes.
**Artifacts:** `audit/data-authenticity.mts`, `audit/.data-authenticity.json`

> **No restore performed.** This document classifies data; it changes nothing.

---

## 1. Headline

**Of 1031 backup documents, only 6 are genuine business records.** 289 are generated
test fixtures, 58 are system configuration, and 678 are audit/transactional documents
that carry no `name` field.

This **overturns** the 305-candidate list in
[`PRODUCTION-RECOVERY-MANIFEST.md`](./PRODUCTION-RECOVERY-MANIFEST.md) section 4,
which wrongly presented those candidates as having passed a "not a test fixture" gate.
That gate was assumed rather than verified.

## 2. Timeline reconstructed from the data

| Date | What happened | Evidence |
|---|---|---|
| 2026-09-10 | `owner` account created | `ElhamdOwner@gmail.com`, uid `CRfdtRcyikTOpC9hYPjT37qjejj1`, createdAt `1789038674` |
| 2026-09-10..17 | 63 `uitest` accounts created, 5 role ids minted | Auth accounts, all `@uitest.local` |
| **2026-09-15** | **Owner creates the genuine setup data** — the 6 REAL records | all six have `createdAt` 2026-09-15, `createdBy` = owner |
| 2026-09-15..17 | Test fixtures generated (`UT####`, `IT####`) | 289 fixture docs |
| **2026-09-17** | **Backup taken** (`scripts/backup-before-wipe.json`) | file date |
| **2026-09-21..22** | **The real working dataset is built — AFTER the backup** | 18 products, 2 categories, 3 locations, 1 customer, all `createdAt` 2026-09-21/22 |
| 2026-09-26 | More fixtures (`FIX2W`, `FIX4`, `FIX5`) created | current warehouses |
| 2026-09-28 | Incident — lexicographic delete | see manifest |

**The single most important consequence: the real business data was created on
2026-09-21/22, four days AFTER the backup was taken.** It was therefore never in the
backup, and it cannot be "restored" from it. It survives today only because those
auto-generated ids happened to sort before the delete tag.

## 3. The real data that exists right now

| Collection | Current | Real | Fixtures |
|---|---|---|---|
| `products` | 18 | **18** | 0 |
| `categories` | 2 | **2** | 0 |
| `locations` | 3 | **3** | 0 |
| `customers` | 5 | 1 | 4 |
| `suppliers` | 0 | 0 | 0 |
| `warehouses` | 3 | **0** | **3** |

The 18 surviving products are genuine food-industry items with sequential codes
`PRD-002`..`PRD-036` and Arabic names — سكر (sugar), ملح طعام (table salt), ليسيثن
(lecithin), عجينة كاكاو (cocoa paste), فانيليا (بودر) (vanillin powder), ديمودان GMS
(aspartame), PGPR بلسجارد 4120, زيت اسبريد, عبوه زجاج 200/350 جرام, plus flavour
concentrates. **All 18 were created by `mahmoudhassan@gmail.com`**
(`5QpUZn3OL2UrnKYB4eJZ8tYEuMA3`) on 2026-09-21/22, together with the 2 categories.

## 4. The 6 REAL documents that are missing — the true restore set

| Collection | Document id | Code | Name | Authored |
|---|---|---|---|---|
| `warehouses` | `3IE7h5ny5x2KAbG5DDBG` | `WH-003` | **مقر المصنع** (factory HQ) | 2026-09-15 |
| `suppliers` | `vHQ0Jg0AUyg5pTsqQT0s` | `SUP-004` | **شركة توريدة للاستيراد** (import supply co.) | 2026-09-15 |
| `customers` | `B0zq4buugknHZfEsFfwP` | `CUS-003` | **البان الخير** | 2026-09-15 |
| `products` | `cExJiu7CsVCfHgIXirWS` | `PRD-004` | **بي جي بي ار** (PPR) | 2026-09-15 |
| `categories` | `xQ0bDMNXEO1ITQNtqS0o` | — | **المواد الخام** (raw materials) | 2026-09-15 |
| `locations` | `vca6mmrp5GSEj823QLor` | `LOC-003` | **مواد خام** (raw materials) | 2026-09-15 |

Plus 40 **SYSTEM** documents, which are configuration rather than business data and
are legitimately needed: `accounts` (38 — the chart of accounts, all missing) and
`fiscal_periods` (2 — `2026`, `2027`, both missing, and **no journal entry can be
posted without an open period**).

**Total justified restore set: 46 documents** (6 real + 40 system), versus the 305
originally proposed.

## 5. The operationally serious gap

**`warehouses` has zero real records.** The only genuine warehouse,
`WH-003 مقـر المصنع` (factory HQ), is missing, and all 3 warehouses currently present
are `FIX2W` / `FIX4` / `FIX5` test fixtures. Without a real warehouse, stock cannot
be located and the inventory module is unusable.

Note also that `suppliers` is **completely empty** — the one real supplier is in the
missing set — so procurement cannot function either.

## 6. Correction to an earlier statement of mine

I previously wrote that the four staff accounts are "pure consumers — they created and
touched nothing." **That was wrong**, and wrong in a way that matters.

It was true *of the backup window* (nothing attributed to them on 2026-09-17), but
**`mahmoudhassan@gmail.com` created 18 of the 18 surviving real products and both
real categories on 2026-09-21/22** — after the backup. He is an active, real data-entry
user, and the reason he appears to have done nothing is that the backup predates his
work by four days.

This is direct evidence that `manager-role` (34 permissions, including
`products:write` and `categories:write`) is the correct role for him — and it is
independently corroborated by `firestore-seed/role-seed.json`, which is the documented
source for that role's exact permission array.

`sarah@gmail.com` and `admin@elhamd123.com` still have no attributable activity, so
their roles remain a genuine open question.

## 7. Recommended restore set, in dependency order

1. `fiscal_periods` — 2 docs (`2026`, `2027`). Required before any posting.
2. `accounts` — 38 docs. Required before any posting.
3. `warehouses/3IE7h5ny5x2KAbG5DDBG` — the real factory HQ.
4. `categories/xQ0bDMNXEO1ITQNtqS0o`, `locations/vca6mmrp5GSEj823QLor`.
5. `customers/B0zq4buugknHZfEsFfwP`, `suppliers/vHQ0Jg0AUyg5pTsqQT0s`.
6. `products/cExJiu7CsVCfHgIXirWS`.

**Explicitly excluded:** all 289 fixtures, all 632 `audit_logs` (an append-only trail
must not be back-dated), all `uitest` auth accounts, and the 9 `document_counters`
plus `accounting_settings/default` (present and authoritative — restoring them would
re-issue consumed document numbers).

This set is referentially clean: every foreign key in these 6 documents resolves to
either another document in the set or a document that already exists. See
`audit/restore-referential-integrity.mts`.
