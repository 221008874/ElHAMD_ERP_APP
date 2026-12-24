# Production Recovery Plan

**Project:** `elhamd-erp-b755a`
**Prepared:** 2026-09-28
**Status:** **STAGED FOR REVIEW — READ ONLY. ZERO production writes. Nothing restored.**

> **This document authorises nothing.** It is a staged plan for independent review and
> explicit human authorisation. No restore may proceed until every gate in
> "Pre-Restore Safety Gates" is satisfied and a human approves the exact document IDs.

---

## Incident Context

On 2026-09-28 a post-run "orphan fixture" verification script I wrote used the
predicate `where('__name__', '>=', TAG)`. Firestore compares document IDs
lexicographically, so that predicate matched **every document whose ID sorted at or
after the run tag** — including real production data — and the script deleted each
match. This was my error: a self-inflicted destructive action on production.

Post-incident read-only census: `roles` 1, `categories` 2, `warehouses` 3,
`locations` 3, `products` 18, `customers` 5, `accounts` 30, `purchase_orders` 2,
`goods_receipts` 3, `journal_entries` 1, `stock_movements` 1, `audit_logs` 79, and
`suppliers` 0, `stock_levels` 0, `fiscal_periods` 0.

The only recovery asset is `scripts/backup-before-wipe.json` (2,145,737 bytes,
2026-09-17), a pre-incident backup of **41 collections / 1031 documents**.

**The backup is not a complete representation of the state at the time of the
incident.** The real business dataset was created on **2026-09-21/22 — four days
after the backup** — and exists only in current production. The backup predates it
and cannot be used to judge what the 2026-09-21/22 state was.

---

## Evidence Basis

| # | Source | Type | What it establishes |
|---|---|---|---|
| E1 | `scripts/backup-before-wipe.json` | local file, 2026-09-17 | 1031 documents; the 6 business records; the 38 default-chart accounts; 2 fiscal periods |
| E2 | `audit/.recovery-manifest.json` | generated, 41 bounded reads | presence/absence per document ID vs current |
| E3 | `audit/data-authenticity.mts` → `.data-authenticity.json` | 6 bounded reads | REAL vs FIXTURE vs SYSTEM classification |
| E4 | `audit/restore-encoding-proof.mts` | local only, no network | 0 content loss across 1031 docs; 877 Arabic docs intact; 425 nested timestamps |
| E5 | `audit/restore-referential-integrity.mts` | local only | 305-candidate FK check (superseded — see Correction) |
| E6 | `audit/.verify-accounts-diff.json` | 1 bounded read | **19 of 38 backup account codes collide with current accounts** |
| E7 | Auth claim scan, 65 accounts | `getAuth` read | 10 distinct `roleId` claims; `owner` bypass |
| E8 | `firestore-seed/role-seed.json` | repo file | canonical permission arrays for 7 roles |
| E9 | Current `journal_entries` (1 doc) | 1 bounded read | **the only surviving journal entry is my own test fixture and is already broken** |

**Read operations used for this plan: 8 bounded collection reads + 6 exact-document
`get()` reads + 1 Auth claim listing. No range query. No write of any kind.**

### Correction to prior analysis

An earlier candidate list of **305 documents** is **invalid** and must not be used.
It wrongly presented candidates as having passed a "not a test fixture" gate that was
assumed rather than verified; ~250 of those documents are test fixtures. This plan
supersedes it.

---

## Recovery Summary

**The 46-document candidate does not survive verification. It resolves to 7 clean
recoveries, 20 review items, and 19 exclusions.**

| Classification | Count | Collections |
|---|---|---|
| **RECOVER** | **7** | `fiscal_periods` 2, `warehouses` 1, `categories` 1, `customers` 1, `suppliers` 1, `products` 1 |
| **REVIEW** | **20** | `locations` 1 (code collision), `accounts` 19 (default-chart parents absent from the real chart) |
| **EXCLUDE** | **19** | `accounts` 19 (code collision — restoring duplicates existing accounts) |
| **CURRENT — DO NOT TOUCH** | — | 30 current accounts, 9 `document_counters`, `accounting_settings/default`, 1 surviving role, 4 `users`, 2 categories, 3 locations, 5 customers, 18 products |

Three findings drive this collapse, each verified directly:

1. **19 of the 38 backup accounts already exist in current production under the same
   `code`.** The backup chart is keyed by code as document ID; the real chart uses
   auto-generated IDs with a separate `code` field. Restoring the backup versions
   would create **19 duplicate accounts for codes that already exist**.
2. **`locations/LOC-003` collides.** The backup's `LOC-003` is `مواد خام` (raw
   materials); current `LOC-003` is `المنتج التام` (finished product), a different
   record with a different ID.
3. **The sole surviving journal entry is my own test fixture and is already broken.**
   `JE-000024` (`createdBy: PRODWF2-20260928-v9cwd-uid-a`, created 2026-09-28T07:05:24Z)
   references account `nBMrm9Uxq9dBgIghg6uq` (code 1141) which **does not exist in
   current production**, and `periodId: PRODWF2-20260928-v9cwd-fp` which **does not
   exist in `fiscal_periods`**. Both references are dangling.

---

## 46-Document Candidate Matrix

### A. `fiscal_periods` — 2 documents

| Field | `2026` | `2027` |
|---|---|---|
| Document ID | `2026` | `2027` |
| Business identifier | periodNumber 2026, `name` "2026" | periodNumber 2027, `name` "2027" |
| **Classification** | **RECOVER** | **RECOVER** |
| Backup state | present, `startDate 2026-01-01`, `endDate 2026-12-31T23:59:59Z`, `granularity yearly`, `status open`, `createdAt 2026-09-12T18:52:20.120Z` | present, `2027-01-01`..`2027-12-31T23:59:59Z`, `yearly`, `open`, same `createdAt` |
| Current state | **absent** — `fiscal_periods` holds 0 documents | **absent** |
| Authenticity evidence | System config. Year boundaries match the calendar exactly; no fixture marker; not authored by any uitest account; consistent with `FiscalPeriodService` year model | same |
| Dependency evidence | No inbound refs from backup business data. **Conflict:** the current test journal entry references `PRODWF2-20260928-v9cwd-fp`, a different id — that period will remain unsatisfied | none |
| Overwrite risk | **None** — target collection is empty | **None** |
| Proposed action | Stage for approval. Note `2026-01-01`..`2026-12-31` contains today (2026-09-28), so it is the period that governs new postings | Stage for approval |

### B. Business records — 6 documents

| Collection | Document ID | Business identifier | Classification | Current state | Backup state | Authenticity evidence | Dependency evidence | Overwrite risk | Proposed action |
|---|---|---|---|---|---|---|---|---|---|
| `warehouses` | `3IE7h5ny5x2KAbG5DDBG` | `WH-003` **مقر المصنع** (factory HQ) | **RECOVER** | id absent; 3 warehouses present, **all fixtures** (`FIX2WDFIX2N مخزن-حذف`, `FIX4WFIX4`, `FIX5WFIX5`); **no current document carries code `WH-003`** | present, `isActive true`, `negativeStockPolicy inherit`, full address `الاقصر- البغدادي- الوحدة 30`, `createdAt 2026-09-15T10:06:43.295Z` | Real Egyptian street address; `country مصر`; authored by owner uid; no fixture marker; sibling of the `FIX*` set but predates it by 11 days | **Referenced by** `locations/vca6mmrp5GSEj823QLor` (`warehouseId` = this ID). No outbound FKs | **None** — no ID or code conflict | **RECOVER.** This is the anchor for the location and the only genuine warehouse |
| `categories` | `xQ0bDMNXEO1ITQNtqS0o` | **المواد الخام** (raw materials), no `code` field | **RECOVER** | id absent; 2 categories present (`منتجات تامة الصنع`, `مواد تعبئة وتغليف`) — **no name collision** | present, `isActive true`, `createdAt 2026-09-15T09:59:28.516Z` | Arabic business name, no marker, owner-authored. Distinct from the 27 fixture categories (`UT#### فئة-معدلة`) | **Referenced by** `products/cExJiu7CsVCfHgIXirWS` (`categoryId` = this ID). No outbound FKs | **None** | **RECOVER.** Must precede the product |
| `locations` | `vca6mmrp5GSEj823QLor` | `LOC-003` **مواد خام** (raw materials) | **REVIEW** | id absent; **3 locations present, one carries the SAME code `LOC-003`**: `hGBroPdxhDIkaFpypm79` = `المنتج التام` (finished product), created 2026-09-21 | present, `isActive true`, `createdAt 2026-09-15T10:07:50.482Z` | Real record, owner-authored, no marker. But the code has been **reused for a different business meaning** in the current dataset | **Depends on** `warehouses/3IE7h5ny5x2KAbG5DDBG` (must be restored first). Nothing references this location ID | **HIGH — code collision.** Restoring creates two documents both coded `LOC-003` with different names | **REVIEW.** Do not stage until a human decides: keep the current `LOC-003` (المنتج التام), restore this under a **new code**, or skip |
| `customers` | `B0zq4buugknHZfEsFfwP` | `CUS-003` **البان الخير** | **RECOVER** | id absent; 5 customers present (1 real `CUS-001 الاقصي للتجارة`, 4 fixtures `EVD1N`/`FIX2N`/`FIX8N`/`PR03N`); **no current document carries `CUS-003`** | present, `isActive true`, `paymentTerms Net 15`, `contactPerson محمود جمعة`, phone `01000848831`, address `الاقصر- العوامية`, `createdAt 2026-09-15T10:05:45.962Z` | Real Egyptian mobile number, real contact person, Net-15 terms, `country مصر`. No marker | No inbound refs in backup master data; no outbound FKs | **None** | **RECOVER** |
| `suppliers` | `vHQ0Jg0AUyg5pTsqQT0s` | `SUP-004` **شركة توريدة للاستيراد** | **RECOVER** | id absent; **`suppliers` collection is entirely empty (0 documents)**; no code conflict | present, `isActive true`, `contactPerson هالة`, phone `01021877059`, address `القاهرة - مدينة نصر`, `createdAt 2026-09-15T10:02:56.588Z` | Real Egyptian mobile, real Cairo address, real contact person. No marker | No inbound refs in backup master data; no outbound FKs | **None** | **RECOVER.** The only genuine supplier that exists anywhere |
| `products` | `cExJiu7CsVCfHgIXirWS` | `PRD-004` **بي جي بي ار** (PPR) | **RECOVER** | id absent; 18 products present, all genuine (`PRD-002`..`PRD-036`); **no current document carries `PRD-004`** | present, `isActive true`, `unit كجم`, `abcClass A`, `barcode ""`, `categoryId xQ0bDMNXEO1ITQNtqS0o`, `createdAt 2026-09-15T10:00:34.734Z` | Real polymer product, real unit and ABC class, owner-authored, no marker. Distinct from the 54 fixture products (`UT####N منتج-حذف`) | **Depends on** `categories/xQ0bDMNXEO1ITQNtqS0o` (must be restored first). No stock rows reference it | **None** | **RECOVER.** Must follow the category |

### C. `accounts` — 38 documents, split by verified code collision

All 38 are the **default chart of accounts** from the 2026-09-17 backup, keyed by
code as document ID (`1000`, `1100`, …), all `isActive true`, many carrying
`category` / `cashFlowCategory` / `isInventory` report metadata.

Current production holds **30 accounts with auto-generated document IDs and a
separate `code` field**, created 2026-09-21/22, including **11 sub-accounts that do
not exist in the backup at all** (`11401 مواد التعبئة والتغليف`, `1160 ضريبة القيمة
المضافة المدينة`, `53003 رواتب المشرفين`, `54001 ايجار المصنع`, `54002 كهرباء ومياه`,
`54004 انترنت اتصالات`, `54005 خدمات ومرافق اخري`, `55002 أجور صناعية غير مباشرة`,
`55003 كهرباء ومياه للمصنع`, `55004 صيانة المصنع`, `55006 مصروفات صناعية اخري`).

The two sets use **different ID conventions**, so document-ID overlap is 0 while
business-code overlap is 19. The real chart is the newer, richer, business-specific
one and is the authoritative set.

#### C1. `accounts` — EXCLUDE (19): code already exists in current production

Restoring these would create a **second document for a code that already exists**.

| Backup doc ID (= code) | Name | Existing current document | Name match | Current has report metadata |
|---|---|---|---|---|
| `1130` | حسابات القبض | `Ep35bqfpWT1Fo0sVvLBa` | yes | yes |
| `1140` | المخزون | `5YQ9SC1lw2X36TS3yh2o` | yes | yes |
| `1145` | المخزون تحت التشغيل (WIP) | `D310EUwrROcD7A0pvaG8` | yes | yes |
| `1220` | الآلات والمعدات | `KTkT31unw7iuqeT7AWXK` | yes | yes |
| `1292` | إهلاك الآلات والمعدات | `EHc8HIKSlUrJwzL29LZE` | yes | yes |
| `2100` | الخصوم المتداولة | `1wZ3qeitaTKvEuOsp9ND` | yes | yes |
| `2110` | حسابات الدفع | `1sRd7VT9cxyXaJWAHeg6` | yes | yes |
| `2120` | الاستحقاقات | `2qNunSgHxQF7JKySEWq5` | yes | yes |
| `2200` | الخصوم غير المتداولة | `1PvQN7CQ2jFbFl7QFqja` | yes | yes |
| `2210` | القروض طويلة الأجل | `H3nMYedoiDqgMptGq4XF` | yes | yes |
| `3000` | حقوق الملكية | `JCb2AxJvB5UKi6gjLWF1` | yes | yes |
| `4000` | الإيرادات | `BQyHJ9khRlCtMepJS3MOm3` | yes | yes |
| `5000` | المصروفات | `5Le42VrEiHoEKAfX0oPd` | yes | yes |
| `5400` | الإيجار والمرافق | `BTaXkUhXxSIVM0OQFIz8` | yes | yes |
| `5500` | مصروفات التصنيع | `Hj1VzSZOHpKplhIot3sz` | yes | yes |
| `5600` | البواقي الإنتاجية | `3xBGmVSx0DJ5b4Gzvoq8` | yes | yes |
| `5700` | فروقات التكلفة الإنتاجية | `AvIhBSINRPYQPRJjHd8F` | yes | yes |
| `5800` | مصروف الإهلاك | `0XRyzV5JvwlyjKTimKor` | yes | yes |
| `5900` | خسارة التخلص من الأصول | `4XIwyTeSElOqSnYTwCiF` | yes | yes |

**Classification: EXCLUDE.** *Overwrite risk: not overwrite, but duplication.* The
current account is newer (2026-09-21/22) and already carries report metadata. Any
current journal line referencing these codes resolves to the current document. The
only document that referenced a backup-style account id is the broken test journal
entry (§Ambiguous). **Proposed action: exclude permanently.**

#### C2. `accounts` — REVIEW (19): default-chart parents absent from the real chart

| Backup doc ID (= code) | Name | Type | In current? |
|---|---|---|---|
| `1000` | الأصول | asset | no |
| `1100` | الأصول المتداولة | asset | no |
| `1110` | النقدية (cash) | asset | no |
| `1120` | البنوك (banks) | asset | no |
| `1141` | المواد الخام (raw materials) | asset | no |
| `1150` | البضائع التامة الصنع | asset | no |
| `1200` | الأصول غير المتداولة | asset | no |
| `1210` | المباني | asset | no |
| `1230` | المركبات | asset | no |
| `1290` | إهلاك الأصول الثابتة | asset | no |
| `1291` | إهلاك المباني | asset | no |
| `1293` | إهلاك المركبات | asset | no |
| `2000` | الخصوم | liability | no |
| `3100` | رأس المال | equity | no |
| `3200` | الأرباح المحتجزة | equity | no |
| `4100` | إيرادات المبيعات | revenue | no |
| `5100` | تكلفة البضاعة المباعة | expense | no |
| `5200` | مصروفات التشغيل | expense | no |
| `5300` | الرواتب والأجور | expense | no |

**Classification: REVIEW — not RECOVER.** Evidence is mixed and I am not reconciling
it silently:

- **For recovery:** absent from current, no code collision, genuine default-chart
  definitions with correct report metadata, and the real chart has visible gaps
  (`1110` cash and `1120` banks are absent, yet a posted journal entry already
  debits `1141` raw materials; `4100` sales revenue is absent although `4000`
  revenue exists).
- **Against recovery:** these are the **default chart**, not business-specific data.
  The real chart was built independently and deliberately omits these parents in
  favour of its own sub-account structure. Adding default parents could introduce
  accounts the business never intended, and would change trial-balance and
  report aggregation.
- **Conflicting evidence, unresolved:** the current chart has no cash account at all,
  which suggests either an oversight or a deliberate choice. I cannot determine which.

**Proposed action: none without human decision.** A human must decide whether the
real chart should be extended with the missing default parents, and specifically
whether `1110`/`1120` cash and bank accounts and `1141` raw materials are required
before any accounting can be posted. **Staging is withheld pending that answer.**

---

## Dependency Graph

Verified inbound and outbound references among the 7 RECOVER candidates:

```
fiscal_periods/2026  ──┐
                       ├── (no inbound refs from candidates)
fiscal_periods/2027  ──┘

warehouses/3IE7h5ny5x2KAbG5DDBG   (WH-003 مقر المصنع)
        ▲
        │ warehouseId
        │
locations/vca6mmrp5GSEj823QLor    (LOC-003 مواد خام)   ◄── REVIEW: code collides
                                            (no current document references it)

categories/xQ0bDMNXEO1ITQNtqS0o   (المواد الخام)
        ▲
        │ categoryId
        │
products/cExJiu7CsVCfHgIXirWS    (PRD-004 بي جي بي ار)

customers/B0zq4buugknHZfEsFfwP    (CUS-003 البان الخير)      ── isolated
suppliers/vHQ0Jg0AUyg5pTsqQT0s    (SUP-004 شركة توريدة للاستيراد)  ── isolated
```

**Every reference above is satisfied within the candidate set itself.** No dependency
points at a document that is not being restored, and none points at a fixture. No
inbound reference from any current document to any of the 7 candidates was found —
so restoring them creates no orphans and orphans nothing.

Two chains, not one: warehouse → location, and category → product. `fiscal_periods`
is a prerequisite for posting, not for the master-data chains.

---

## Recovery Order

The proposed order is **confirmed correct by the dependency graph**, with one
amendment:

| Step | Target | Justification |
|---|---|---|
| 1 | `fiscal_periods/2026`, `fiscal_periods/2027` | No inbound deps. Required before any posting |
| 2 | `accounts` — **nothing staged** | Both subsets are EXCLUDE or REVIEW. Step is intentionally empty pending the §C2 decision |
| 3 | `warehouses/3IE7h5ny5x2KAbG5DDBG` | Required by step 5 |
| 4 | `categories/xQ0bDMNXEO1ITQNtqS0o` | Required by step 7 |
| 5 | `locations/vca6mmrp5GSEj823QLor` | **HELD** — code collision (§Ambiguous). Only runs if a human clears it |
| 6 | `customers/B0zq4buugknHZfEsFfwP`, `suppliers/vHQ0Jg0AUyg5pTsqQT0s` | Isolated; order irrelevant |
| 7 | `products/cExJiu7CsVCfHgIXirWS` | Requires step 4 |

The user's proposed order is upheld. The single deviation: **`accounts` is not
restored**, and the location is held. Writing order within the approved set is
therefore: fiscal periods → warehouse → category → customer → supplier → product.

---

## Explicit Exclusions

Recorded as excluded. **Nothing in this list may be deleted, modified, or restored
without separate, explicit authorisation.**

| Excluded set | Count | Basis |
|---|---|---|
| **Test fixtures** | 289 | Marker families `UT####`, `IT####`, `FIX*`, `EVD*`, `PR0*`, `UXPO`, `uitest.local`, and Arabic verbs `-معدلة` / `-حذف`. Verified 6 collections by content analysis (E3) |
| **`audit_logs`** | 632 | Append-only audit trail. Must not be back-dated. The loss should be recorded, not rewritten |
| **`uitest` auth accounts** | 63 | Test identities. Auth is outside Firestore and out of scope for this plan |
| **`document_counters`** | 9 present | `GR`, `JE`, `MRP`, `PR`, `QTE`, `SI`, `SO`, `purchase_orders`, `production_orders`. **Monotonic.** Restoring earlier values would re-issue consumed document numbers. **CURRENT — DO NOT TOUCH** |
| **`accounting_settings/default`** | 1 present | Live singleton holding posting configuration. Exists now and differs from the backup; current is authoritative. **CURRENT — DO NOT TOUCH** |
| `accounts` code-colliding subset | 19 | Would duplicate 19 existing current accounts (§C1) |
| Broken test journal entry | 1 | `journal_entries/29q9k0EnWGnFZToBaHSE` = `JE-000024`, my own fixture (`createdBy PRODWF2-20260928-v9cwd-uid-a`). Dangling refs to account `nBMrm9Uxq9dBgIghg6uq` and period `PRODWF2-20260928-v9cwd-fp`. Flagged for removal — **not removed** |

---

## Ambiguous / Review Items

Preserved as open. **None of these is staged.**

1. **`locations` LOC-003 code collision.** Backup `LOC-003` = `مواد خام`; current
   `LOC-003` = `المنتج التام`. Both are genuine. Restoring both yields two documents
   with the same code. A human must choose: keep current, restore under a new code,
   or skip. *I am not deciding this.*
2. **19 default-chart parent accounts** (§C2). Genuine default definitions, absent
   from the real chart, with visible gaps (`1110` cash, `1120` banks, `1141` raw
   materials). Whether the business chart should be extended is a business decision.
3. **The real chart has no cash account.** `1110`/`1120` are absent, yet a posted
   journal entry exists. Whether that is an oversight or intentional is unknown.
4. **The only current journal entry is broken test residue** with two dangling
   references. It is excluded from restore but its presence is a live data-integrity
   defect requiring a decision.
5. **`roles` cannot be recovered at all.** Not in the backup; `role_permission_index`
   is empty; the 4 surviving users hold 4 mutually inconsistent, all-dangling
   `roleId` claims. `manager-role` and `inventory-clerk-role` are recoverable
   verbatim from `firestore-seed/role-seed.json` (34 and 8 permissions, machine-
   verified, all 42 seeded permissions valid in the 50-permission vocabulary).
   `QpWWjAnT3J1XpVlNMoOf` (sarah@gmail.com) has **no recoverable definition** and
   needs a human decision. This is **not part of the 46-document plan** — it is a
   separate, higher-severity blocker for app usability, tracked in
   `audit/ROLES-DECISION-SHEET.md`.
6. **Fixture residue remains live in current production** and is deliberately left
   untouched: 3 `FIX*` warehouses, 4 `FIX*`/`EVD*`/`PR0*` customers, 1 test user
   (`approver@uitest.local`). Note the consequence: **`warehouses` currently contains
   only fixtures**, so inventory remains unusable until `WH-003` is restored.
7. **Backup staleness.** The backup is 11 days old. Every document present in both
   differs, so per-document staleness must be re-examined at approval time.

---

## Pre-Restore Safety Gates

**All nine gates must be satisfied and explicitly signed off before any production
write. Any unmet gate blocks the entire restore.**

| # | Gate | Status now |
|---|---|---|
| G1 | **Fresh current production backup** taken immediately before the restore | ❌ **NOT MET** — latest is the incident-era state; no post-incident backup exists |
| G2 | **Final approved manifest** — explicit per-document ID approval by a human | ❌ NOT MET — this plan is staged, not approved |
| G3 | **No destructive operations** — no deletes, no range predicates, no collection-wide writes | ✅ Met by this plan; must be enforced in the restore script |
| G4 | **No fixture restoration** | ✅ Met — all 289 fixtures excluded and marked |
| G5 | **No overwrite without explicit approval** | ✅ Met — all 7 targets are absent by both document ID and business code |
| G6 | **Dependency validation** | ✅ Met — §Dependency Graph; all references internal to the set |
| G7 | **Post-restore read-only verification** | Plan defined below; must be scripted before the restore |
| G8 | **Encoding-safe write path** | ⚠️ **PARTIAL** — a correct writer must convert timestamps **recursively**, driven by the original typed value. 425 of 2050 timestamp fields are nested up to 5 levels deep. `toAdminData` in `audit/prod-recovery-manifest.mts:49` converts only top-level and **must not be reused as-is** |
| G9 | **`roles` decision recorded** | ❌ **NOT MET** — the app cannot authorize anyone without it. Independent of this plan |

---

## Post-Restore Verification Plan

Read-only only. To be scripted and reviewed **before** the restore, not after.

| # | Check | Pass condition |
|---|---|---|
| V1 | Exact-ID existence | Each of the 7 approved document IDs reads back, with `isActive true` |
| V2 | Field-level equality | Each restored document's fields deep-equal the backup values, with timestamps normalised to milliseconds (34 backup documents differ from a JS-`Date` round trip only by `...00Z` vs `...00.000Z`) |
| V3 | Arabic fidelity | Arabic strings byte-equal to the backup: `مقر المصنع`, `المواد الخام`, `مواد خام`, `البان الخير`, `شركة توريدة للاستيراد`, `بي جي بي ار`, `محمود جمعة`, `هالة`, and the Cairo/Luxor addresses |
| V4 | Dependency closure | `locations.warehouseId` → `warehouses/3IE7h5ny5x2KAbG5DDBG`; `products.categoryId` → `categories/xQ0bDMNXEO1ITQNtqS0o` |
| V5 | No collateral change | Collection counts before/after differ by exactly the approved number; `accounts`, `document_counters`, `accounting_settings`, `journal_entries`, `audit_logs` counts unchanged |
| V6 | No duplicates introduced | No business code appears in more than one document, per collection |
| V7 | No fixture introduced | Zero documents matching the fixture marker families appear |
| V8 | Authorization impact | `roles` collection unchanged; note that **V8 cannot show a passing application** until the §roles blocker is resolved |

---

## Evidence Index

| Artifact | Path | Nature |
|---|---|---|
| Incident backup | `scripts/backup-before-wipe.json` | source, 2026-09-17, read-only |
| Recovery manifest (superseded) | `audit/PRODUCTION-RECOVERY-MANIFEST.md` | contains an invalid 305-candidate list; §0a records the correction |
| Authenticity analysis | `audit/DATA-AUTHENTICITY-ANALYSIS.md` | REAL / FIXTURE / SYSTEM verdict |
| Roles decision sheet | `audit/ROLES-DECISION-SHEET.md` | role recovery, separate blocker |
| Recovery manifest generator | `audit/prod-recovery-manifest.mts` | 41 bounded reads, no writes |
| Authenticity classifier | `audit/data-authenticity.mts` | 6 bounded reads, no writes |
| Encoding proof | `audit/restore-encoding-proof.mts` | local only, no network |
| Referential integrity | `audit/restore-referential-integrity.mts` | local only |
| Roles decision sheet | `audit/ROLES-DECISION-SHEET.md` | role evidence |
| Machine outputs | `audit/.recovery-manifest.json`, `audit/.data-authenticity.json`, `audit/.restore-encoding-proof.json`, `audit/.restore-referential-integrity.json`, `audit/.verify-accounts-diff.json`, `audit/.verify-accounts.json`, `audit/.backup-authenticity.json` | generated evidence |

**Canonical role source:** `firestore-seed/role-seed.json` (7 roles, 42 distinct
permissions, all valid in the 50-permission vocabulary; machine-verified, no
duplicate permissions within any array).

---

> **STAGED — READ ONLY — NOTHING RESTORED**
> **7 documents classified RECOVER, 20 REVIEW, 19 EXCLUDE.**
> **Gates G1, G2 and G9 are unmet. No production write is authorised.**
