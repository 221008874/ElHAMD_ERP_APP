# Roles Decision Sheet — required input before any restore

**Status:** nothing has been written. No restore performed. This sheet exists so the
`roles` collection can be rebuilt deliberately instead of guessed.

All findings below are read-only observations. Evidence scripts were temporary and
have been deleted; the durable record is this sheet plus
[`PRODUCTION-RECOVERY-MANIFEST.md`](./PRODUCTION-RECOVERY-MANIFEST.md).

---

## 1. What actually gates authorization

`AuthorizationService.resolveAuthContext()` (`src/services/AuthorizationService.ts:46`):

1. Reads `roleId` from the **Firebase Auth custom claim** (line 53) — *not* from the
   Firestore `users` document. The `users.roleId` field is a mirror, not the gate.
2. If `roleId === 'owner'` it **returns `ALL_PERMISSIONS` immediately and never reads
   the `roles` collection at all** (lines 59-66).
3. Otherwise it reads `roles/{roleId}` (line 78) and throws
   `Role document '<roleId>' not found` if absent.

**Consequence: the `owner` accounts are not affected by the `roles` loss at all.**
Two of them can sign in and work fully today.

## 2. The full roleId population (all 65 auth accounts, all have a claim)

| `roleId` | Accounts | Kind | Needs a `roles` doc? |
|---|---|---|---|
| `3R7DJeJj1Sq9mEpyHf7I` | 32 (all `uitest`) | opaque auto-id | only if you keep the test accounts |
| `viewer-role` | 21 (all `uitest`) | semantic | only if you keep the test accounts |
| `manager-role` | 2 — `mahmoudhassan@gmail.com`, `finacialdepartment@elhamd.com` | semantic | **YES — real staff** |
| `owner` | 2 — `elhamdowner@gmail.com`, `admin@elhamd.com` | semantic | **NO — code grants all permissions** |
| `HJWeJhschxWF45GRU4a6` | 2 (both `uitest`) | opaque auto-id | only if you keep the test accounts |
| `admin-role` | 2 — `approver@uitest.local`, `ut0913u@uitest.local` | semantic | only if you keep the test accounts |
| `QpWWjAnT3J1XpVlNMoOf` | 1 — `sarah@gmail.com` | opaque auto-id | **YES — real staff** |
| `inventory-clerk-role` | 1 — `admin@elhamd123.com` | semantic | **YES — real staff** |
| `OoGMODkwCKWo4brLk34V` | 1 (`uitest`) | opaque auto-id | only if you keep the test accounts |
| `HMwJpgRqhygoBiRVPyY6` | 1 (`uitest`) | opaque auto-id | only if you keep the test accounts |

**Minimum to restore access for real staff: 3 role documents.**

- `manager-role` — 2 people
- `inventory-clerk-role` — 1 person
- `QpWWjAnT3J1XpVlNMoOf` — 1 person (`sarah@gmail.com`)

`owner` needs nothing. `elhamdowner@gmail.com` already has full access.

**Caveat on `QpWWjAnT3J1XpVlNMoOf`:** the id is an auto-generated Firestore id. Both
its *name* and its *permission list* are unrecoverable — nothing in the backup, the
empty `role_permission_index`, or the code refers to it. You are choosing this role's
permissions from scratch, not restoring them.

## 3. Orphaned role document

One `roles` document survives: id `EazDf0GJXA8uWUNc36uj`, name `المحاسب` (accountant),
8 permissions:

```
assets:read, assets:write, accounting:read, accounting:write,
accounting:post, sales:approve, reports:read, reports:export
```

**No account's `roleId` claim references it.** It is an orphan — no one holds it. It
survived only because its auto-generated id sorts before the delete tag. Decide
whether to keep it, rename it, or retire it.

## 4. Permission vocabulary — the complete list of 50 (`src/constants/permissions.ts`)

A role's `permissions` array may contain only these strings:

```
accounting:post    accounting:read     accounting:write
admin:read         admin:write
assets:read        assets:write
audit:read
categories:read    categories:write
customers:delete   customers:read      customers:write
documents:read     documents:write
inventory:read     inventory:transfer  inventory:write
locations:read     locations:write
maintenance:read   maintenance:write
procurement:approve procurement:read    procurement:write
production:approve production:read      production:write
products:delete    products:read       products:write
quality:read       quality:write
reports:export     reports:read
roles:read         roles:write
sales:approve      sales:read          sales:write
settings:read      settings:write
suppliers:delete   suppliers:read      suppliers:write
users:delete       users:read          users:write
warehouses:read    warehouses:write
```

## 5. Required document shape

`Role` (`src/types/firebase/roles.ts:17`):

```ts
{
  name: string;          // required
  description: string;   // required
  permissions: Permission[];  // required, from the list above
  isActive?: boolean;    // optional
  // plus Timestamps: createdAt / updatedAt
}
```

Two operational requirements that are easy to miss:

- **`roles/{roleId}/permissions` must be non-empty and the role `isActive`.** The
  resolver throws `ROLE_INACTIVE` for a deactivated role.
- **`role_permission_index/{roleId}`** is a projection consumed by callers that lack
  `roles:read` (`src/types/firebase/roles.ts:41`). It is currently empty. If any
  screen resolves permissions through the index rather than the role document, each
  role needs its index entry too. Tell me if you want it populated.

## 8. Pattern analysis of the Firebase data (2026-09-28)

### 8.1 A canonical role definition exists in the repo

**`firestore-seed/role-seed.json`** defines **7 roles with exact permission arrays**:

| Role id | Permissions | Intent |
|---|---|---|
| `admin-role` | 42 | everything except `admin:*` |
| `manager-role` | **34** | "Read everything, write most, no delete, no approve on procurement/production" |
| `viewer-role` | 15 | read-only across all modules |
| `inventory-clerk-role` | **8** | "Full inventory management — stock levels, movements, transfers" |
| `procurement-officer-role` | 11 | full procurement lifecycle incl. approvals |
| `production-supervisor-role` | 9 | BOMs and production orders incl. approvals |
| `sales-rep-role` | 10 | quotations, sales orders, deliveries, customers |

Machine-verified: **no duplicate permissions** in any array, and all **42 distinct
seeded permissions exist in the 50-permission vocabulary** in
`src/constants/permissions.ts`. Counts above are measured, not hand-counted.

> Note: the seed file's `description` fields contain a mojibake em-dash
> ("access ??"). Cosmetic, and it will be preserved verbatim if you restore the
> `description` fields as-is. Worth fixing in the seed separately.

This file is the **documented provisioning source**, not a guess:

- `first-admin-setup.md:123` — "Full permission arrays for each role are in
  `firestore-seed/role-seed.json`."
- `first-admin-setup.md:171-173` — the procedure is literally "copy each role's data
  into the Firebase Console Firestore `roles` collection", with **document ids set to
  match the custom claims**.
- `go-live-checklist.md:63` — "Add 7 documents using the data in
  `firestore-seed/role-seed.json`."
- `docs/deployment-verification.md:58` — "7 roles with full permissions".
- `permission-validation-report.md:37,189` — validates these arrays, no duplicates.

### 8.2 Why the role ids were inconsistent

`final-build-report.md:59` — **"No automated role-seed mechanism — roles must be
created manually in Firebase console."**

That is the root cause of the mixed conventions. Roles copied from the seed kept
semantic ids (`manager-role`, `inventory-clerk-role`, `admin-role`, `viewer-role`);
roles invented ad hoc in the console got Firestore auto-ids
(`QpWWjAnT3J1XpVlNMoOf`, `3R7DJeJj1Sq9mEpyHf7I`, and the other uitest ones).

### 8.3 `manager-role` and `inventory-clerk-role` are recoverable verbatim

The two semantic roles held by real staff **are both in the seed** — `manager-role`
(34 permissions) and `inventory-clerk-role` (8). They can be restored as exact copies
of the canonical arrays. This is recovery from the documented source, not invention.

This is also consistent with the API's own grant rule: `api/_lib/roles.ts:53-57`
requires a new role's permissions to be a **subset of the creator's** effective
permissions, and `owner` holds `ALL_PERMISSIONS` (`roleGrants` short-circuits at
line 41 via `isOwnerRole`). So the seed arrays were always grantable by the owner.

### 8.4 `QpWWjAnT3J1XpVlNMoOf` (sarah@gmail.com) remains unrecoverable

Every possible source was checked and is exhausted:

| Source | Result |
|---|---|
| Backup `roles` collection | absent |
| `role_permission_index` | empty (0 docs) |
| Repository | the id and `sarah@gmail` appear **only** in these audit documents |
| Audit log | **0** entries with `resource` = role/user, **0** entries mentioning "permission" — role changes are **not audited** |
| `users` document | only `roleId`; no `jobTitle`, `department` or permission hint |
| Auth custom claims | `{"roleId":"..."}` only — no additional claims |
| Timestamp ordering | role `المحاسب` created `…786072`, mahmoudhassan `…786507`, sarah `…786851` — a manual console provisioning sequence, with no payload recorded |

**Conclusion: it is a brand-new role, not a restoration.** But the seed now provides
7 documented patterns to choose from, or you can specify a custom set.

### 8.5 The surviving orphan role is *not* one of the seeded roles

`EazDf0GJXA8uWUNc36uj` / `المحاسب` (8 permissions: `assets:read/write`,
`accounting:read/write/post`, `sales:approve`, `reports:read/export`,
`isSystem: false`) is a **custom Arabic-named role the owner created by hand**,
narrower than any seeded role. No account's claim references it. It is a useful
template if you want a focused accountant role, and it is the only role document
whose real permission set is known.

### 8.6 Two security observations

1. **Role and permission changes are not audited.** 632 backup audit entries cover 30
   resource types, none of them `role` or `user`. A role grant is therefore invisible
   in the audit trail. Worth closing independently of this recovery.
2. **63 of 65 accounts are `uitest` fixtures** carrying claims for 5 role ids that
   have no role document. They are unauthorized today. Decide explicitly whether to
   define those 5 roles or retire the accounts.

## 9. Revised ask

Two of the three roles are now evidence-backed and need only approval:

1. **Approve `manager-role` and `inventory-clerk-role` verbatim from
   `firestore-seed/role-seed.json`** (34 and 8 permissions respectively)?
2. **For sarah's `QpWWjAnT3J1XpVlNMoOf`**: pick one of the 7 seeded patterns, or give
   me a custom permission list? If you are unsure, `viewer-role` (15, read-only) is
   the safest default for an unknown function.
3. Optionally: define the 5 uitest role ids, or retire those 63 accounts.

## 7. Scope finding: the four staff accounts own no data in the backup

Asked to "restore all data related to those users", I scanned every backup document
for references to the six real accounts' uids. Result:

| Account | uid | Documents in backup referencing them |
|---|---|---|
| `mahmoudhassan@gmail.com` | `5QpUZn3OL2UrnKYB4eJZ8tYEuMA3` | **none** |
| `finacialdepartment@elhamd.com` | `U12FL5lp4CZQur8rcUfFQ9HHrku1` | **none** |
| `admin@elhamd123.com` | `2kllpgTKgXM7O1r86IrVQDyHsMi2` | **none** |
| `sarah@gmail.com` | `1TjVxSFStKMnCVu8w8OZlj21azD2` | **none** |
| `admin@elhamd.com` | `NhbwocCSrFTIFsYRKuKMbMu69d53` | 1 — `accounting_settings/default.createdBy` |
| `elhamdowner@gmail.com` (`owner`) | `CRfdtRcyikTOpC9hYPjT37qjejj1` | **1208 field refs across 35 collections** |

**The four accounts whose roles need creating are pure consumers — they created and
touched nothing.** There is no per-user data of theirs to restore: their `users`
documents already exist in production, and the backup contains no documents
attributed to them. The **only** thing missing for them is the role document that
authorizes them.

**All the missing data belongs to the `owner` account**, and that account already has
full access through the code bypass in `AuthorizationService.ts:59-66`. So "restore
the owner's data" is the 305-candidate master-data restore that is still **on hold**,
and it is a separate decision from the roles decision.

Practical consequence: granting these four people their roles without restoring the
master data gives them a working login over an **empty** system — 0 suppliers,
0 stock levels, 0 fiscal periods, 2 categories, 18 products. If the goal is a usable
application, both decisions are needed.
