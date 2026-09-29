# Roles Decision Package

**Project:** `elhamd-erp-b755a`
**Prepared:** 2026-09-28
**Status:** **DECISION REQUIRED — NO ROLE CREATED OR MODIFIED.**
Evidence: `audit/ROLES-DECISION-SHEET.md`, `firestore-seed/role-seed.json`,
Auth claim scan (65 accounts), `src/services/AuthorizationService.ts`,
`api/_lib/roles.ts`.

`owner` is **untouched**.

---

## 0. Why this is a decision, not a recovery

`AuthorizationService.resolveAuthContext()` reads `roleId` from the **Firebase Auth
custom claim** (`src/services/AuthorizationService.ts:53`), then reads
`roles/{roleId}` (line 78). Four independent recovery paths were checked and all are
exhausted:

| Source | Result |
|---|---|
| Backup `roles` collection | **absent** — the 41-collection backup has no `roles` |
| `role_permission_index` projection | **empty (0 documents)** — emptied by the same delete |
| Repository | the 3 roleIds appear **only** in audit documents |
| Audit log | **0** entries with `resource` = role/user; **0** mentioning "permission". Role changes are **not audited** |

`manager-role` and `inventory-clerk-role` are nevertheless recoverable **verbatim**
from a trusted in-repo source. `QpWWjAnT3J1XpVlNMoOf` is not, and never was.

---

## 1. `manager-role`

| | |
|---|---|
| **roleId** | `manager-role` |
| **Affected users** | `mahmoudhassan@gmail.com` (`5QpUZn3OL2UrnKYB4eJZ8tYEuMA3`)<br>`finacialdepartment@elhamd.com` (`U12FL5lp4CZQur8rcUfFQ9HHrku1`) |
| **Claim evidence** | Both hold `{"roleId":"manager-role"}`; neither is disabled |
| **Profile evidence** | `displayName "Mahmoud hassan"`, `phone +20 10 70242104`, `isActive true` |
| **Activity evidence** | **mahmoudhassan authored all 18 surviving real products and both real categories** (2026-09-21/22). The backup shows no activity for him only because it predates that work by 4 days |
| **Known source** | `firestore-seed/role-seed.json` → `manager-role`: `name "Manager"`, `description "Read everything, write most, no delete, no approve on procurement/production"`, `isSystem true`, **34 permissions** |
| **Candidate set** | **The 34-permission array from `firestore-seed/role-seed.json`, verbatim.** No alternative needed |
| **Validation** | Machine-verified: 0 duplicate permissions; all values exist in the 50-permission vocabulary (`src/constants/permissions.ts`); the array is grantable by `owner` under the subset rule in `api/_lib/roles.ts:53-57` |
| **Unknown** | Whether production's `manager-role` was in fact identical to the seed. The document is gone, and role edits are not audited, so the *deployed* variant cannot be confirmed. The seed is the documented intended definition |
| **DECISION REQUIRED** | Approve restoring `manager-role` verbatim from `firestore-seed/role-seed.json` (34 permissions), **or** supply a different permission list |

The activity evidence is a strong independent corroboration: this role needs
`products:write` and `categories:write`, which is precisely what that user was doing.

---

## 2. `inventory-clerk-role`

| | |
|---|---|
| **roleId** | `inventory-clerk-role` |
| **Affected users** | `admin@elhamd123.com` (`2kllpgTKgXM7O1r86IrVQDyHsMi2`) |
| **Claim evidence** | Holds `{"roleId":"inventory-clerk-role"}`; not disabled |
| **Profile evidence** | 4 Firestore `users` documents survive; this account's role document does not |
| **Activity evidence** | **None.** No document in the backup is attributed to this uid, and no audit entry carries this email. There is no evidence of what this person actually did |
| **Known source** | `firestore-seed/role-seed.json` → `inventory-clerk-role`: `name "Inventory Clerk"`, `description "Full inventory management — stock levels, movements, transfers"`, `isSystem true`, **8 permissions** |
| **Candidate set** | The 8-permission seed array: `products:read`, `warehouses:read`, `locations:read`, `inventory:read`, `inventory:write`, `inventory:transfer`, `reports:read`, `documents:read` |
| **Validation** | 0 duplicates; all valid in the vocabulary; grantable by `owner` |
| **Unknown** | Whether this is the right role for this person. The account name suggests an administrator, while `inventory-clerk-role` is a narrow stock-movement role. **The mismatch between the account's apparent purpose and the role it holds is unexplained** |
| **DECISION REQUIRED** | (a) Approve `inventory-clerk-role` verbatim from the seed, **and** (b) confirm that this account is genuinely an inventory clerk rather than an administrator who should hold `admin-role`. If (b) is uncertain, granting the narrow role is the safe default — it cannot over-authorize |

---

## 3. `QpWWjAnT3J1XpVlNMoOf`

| | |
|---|---|
| **roleId** | `QpWWjAnT3J1XpVlNMoOf` (Firestore auto-generated id) |
| **Affected users** | `sarah@gmail.com` (`1TjVxSFStKMnCVu8w8OZlj21azD2`) |
| **Claim evidence** | Holds `{"roleId":"QpWWjAnT3J1XpVlNMoOf"}`; not disabled |
| **Profile evidence** | `displayName "sarah"`, `phone +20 11 47925507`, `isActive true`, `roleId QpWWjAnT3J1XpVlNMoOf`. **No `jobTitle`, no `department`, no permission field** |
| **Activity evidence** | **None.** No backup document references this uid; no audit entry carries this email |
| **Provenance** | Created by hand in the Firebase console on 2026-09-19 (`createdAt 1789846851`), between the `المحاسب` role (`…786072`) and this user's own record. `final-build-report.md:59` confirms roles were created manually because there is no automated role-seed mechanism |
| **Known source** | **NONE.** Not in `firestore-seed/role-seed.json`, not in any fixture, not in the backup, not in the empty `role_permission_index`, not in the code |
| **Candidate set** | Only *analogous* patterns exist — this is a **new role, not a restoration**:<br>• `viewer-role` (15 perms, read-only across all modules) — **safest default for an unknown function**<br>• `inventory-clerk-role` (8)<br>• `sales-rep-role` (10)<br>• `procurement-officer-role` (11)<br>• `production-supervisor-role` (9)<br>• `manager-role` (34)<br>• `admin-role` (42) — **not recommended**: it would grant this person broad authority on the strength of nothing |
| **Unknown** | **The role's name, its purpose, and its entire permission set.** The id is opaque, so not even a label survives. Nothing can be inferred about this person's responsibilities |
| **DECISION REQUIRED** | **What does Sarah do?** Supply either (a) one of the 7 seeded permission arrays, or (b) an explicit permission list, or (c) confirmation to grant `viewer-role` as a least-privilege placeholder. **I will not choose this** — it is a statement about a real person's authority, and no evidence exists to support any particular answer |

---

## 4. Cross-cutting facts a decision-maker should know

1. **`owner` needs no role document.** `AuthorizationService.ts:59-66` returns
   `ALL_PERMISSIONS` for `roleId === 'owner'` without reading the `roles` collection.
   `elhamdowner@gmail.com` and `admin@elhamd.com` can already sign in and work fully.
   **The application is not locked out.**
2. **The real blocking defect is data, not roles.** `warehouses` contains **only**
   `FIX2W` / `FIX4` / `FIX5` test fixtures; the sole genuine warehouse `WH-003` is
   missing. `suppliers` is **empty**. `fiscal_periods` is **empty**, and no journal
   entry can be posted without an open period. Restoring roles over this state gives
   people a working login onto an empty system.
3. **One orphan role survives and is referenced by nobody**:
   `EazDf0GJXA8uWUNc36uj`, name `المحاسب` (accountant), 8 permissions
   (`assets:read/write`, `accounting:read/write/post`, `sales:approve`,
   `reports:read/export`), `isSystem false`. It survived only because its
   auto-generated id sorts before the delete tag. Decide whether to keep, rename or
   retire it. It is the **only role document whose real permission set is known**.
4. **63 of 65 accounts are `uitest` fixtures** holding claims for 5 further role ids
   that have no role document (`3R7DJeJj1Sq9mEpyHf7I` ×32, `viewer-role` ×21,
   `HJWeJhschxWF45GRU4a6` ×2, `admin-role` ×2, `OoGMODkwCKWo4brLk34V`,
   `HMwJpgRqhygoBiRVPyY6`). They are unauthorized today. Define their roles or retire
   the accounts — explicitly, not by default.
5. **Role changes are not audited.** 632 backup audit entries cover 30 resource types,
   none of them `role` or `user`. A role grant is currently invisible in the audit
   trail. Worth closing independently of this recovery.
6. **Granting is subset-constrained.** `api/_lib/roles.ts:53-57` requires a new role's
   permissions to be a subset of the creator's. `owner` holds all permissions, so all 7
   seeded arrays are grantable by `owner`.

---

## 5. Decisions requested

| # | Question | Answer |
|---|---|---|
| D1 | Restore `manager-role` verbatim from `firestore-seed/role-seed.json` (34 permissions)? | |
| D2 | Restore `inventory-clerk-role` verbatim from the seed (8 permissions)? | |
| D3 | Is `admin@elhamd123.com` genuinely an inventory clerk, or an administrator who should hold `admin-role`? | |
| D4 | **What permissions should `QpWWjAnT3J1XpVlNMoOf` (sarah@gmail.com) have?** Name a seeded array, or supply a list, or confirm `viewer-role` as a least-privilege placeholder | |
| D5 | Keep, rename or retire the orphan `المحاسب` role? | |
| D6 | Define the 5 uitest role ids, or retire the 63 uitest accounts? | |
| D7 | Should role and permission changes be added to the audit trail? | |

> **NO ROLE HAS BEEN CREATED OR MODIFIED. AWAITING G9 DECISION.**
