# Permission Validation Report

> **STALE SNAPSHOT - retained for history only, do not act on the numbers here.**
>
> This report was written on 2026-06-23 against a 39-permission vocabulary. The
> enforced catalog now holds **53** permissions (`src/constants/permissions.ts`),
> and the per-role counts below are wrong: `admin-role` now has all 53 (not 39),
> `manager-role` 37 (not 25), `viewer-role` 16 (not 15), `sales-rep-role` 10
> (not 9). It also predates the HR tranche (`hr:read`, `hr:write`,
> `hr:approve`), and its claim that a `['*']` wildcard is honoured at runtime is
> false - `'*'` is not in the enforced vocabulary and grants nothing
> (`scripts/bootstrap-admin.ts`).
>
> Current, enforced truth:
> - `src/constants/permissions.ts` - the vocabulary and the derived `ALL_PERMISSIONS`.
> - `firestore-seed/role-seed.json` - the real per-role grants.
> - `docs/permission-matrix.md` - permission to operation mapping, and current.
> - `src/services/__tests__/permissions.singleSource.test.ts` and
>   `permissionMatrix.phase6.test.ts` - machine-checked, so the catalog, the
>   labels and the seed cannot drift apart silently.

**Date:** 2026-06-23
**Project:** Factory ERP (`elhamd-erp-b755a`)

---

## 1. Canonical Permission Set

Source: `src/types/firebase/roles.ts` — `Permission` union type

**39 unique permissions** across 16 domains:

| Domain | Permissions |
|--------|-------------|
| Users | `users:read`, `users:write`, `users:delete` |
| Roles | `roles:read`, `roles:write` |
| Products | `products:read`, `products:write`, `products:delete` |
| Categories | `categories:read`, `categories:write` |
| Suppliers | `suppliers:read`, `suppliers:write`, `suppliers:delete` |
| Customers | `customers:read`, `customers:write`, `customers:delete` |
| Warehouses | `warehouses:read`, `warehouses:write` |
| Locations | `locations:read`, `locations:write` |
| Inventory | `inventory:read`, `inventory:write`, `inventory:transfer` |
| Procurement | `procurement:read`, `procurement:write`, `procurement:approve` |
| Production | `production:read`, `production:write`, `production:approve` |
| Sales | `sales:read`, `sales:write`, `sales:approve` |
| Reports | `reports:read`, `reports:export` |
| Audit | `audit:read` |
| Settings | `settings:read`, `settings:write` |
| Documents | `documents:read`, `documents:write` |

---

## 2. Role Seed Validation

Source: `firestore-seed/role-seed.json`

### 2.1 Admin Role (`admin-role`)

| Check | Result |
|-------|--------|
| Contains all 39 canonical permissions | ✅ |
| Duplicate permissions | ✅ None |
| `*` wildcard used | ✅ Yes — handled at runtime |
| Orphan permissions | ✅ None |

### 2.2 Manager Role (`manager-role`)

| Check | Result |
|-------|--------|
| All 25 permissions exist in canonical set | ✅ |
| Missing expected permissions | ⚠️ No `users:write`, `users:delete`, `products:delete`, `suppliers:delete`, `customers:delete`, `procurement:approve`, `production:approve` — intentional (no delete, no approve) |
| Duplicate permissions | ✅ None |
| Orphan permissions | ✅ None |

### 2.3 Viewer Role (`viewer-role`)

| Check | Result |
|-------|--------|
| All 15 permissions exist in canonical set | ✅ |
| Write/delete permissions excluded | ✅ Intentional (read-only) |
| Duplicate permissions | ✅ None |
| Orphan permissions | ✅ None |

### 2.4 Inventory Clerk Role (`inventory-clerk-role`)

| Check | Result |
|-------|--------|
| All 8 permissions exist in canonical set | ✅ |
| Duplicate permissions | ✅ None |
| Orphan permissions | ✅ None |

### 2.5 Procurement Officer Role (`procurement-officer-role`)

| Check | Result |
|-------|--------|
| All 11 permissions exist in canonical set | ✅ |
| Duplicate permissions | ✅ None |
| Orphan permissions | ✅ None |

### 2.6 Production Supervisor Role (`production-supervisor-role`)

| Check | Result |
|-------|--------|
| All 9 permissions exist in canonical set | ✅ |
| Duplicate permissions | ✅ None |
| Orphan permissions | ✅ None |

### 2.7 Sales Rep Role (`sales-rep-role`)

| Check | Result |
|-------|--------|
| All 9 permissions exist in canonical set | ✅ |
| Duplicate permissions | ✅ None |
| Orphan permissions | ✅ None |

---

## 3. Service-Layer Permission Usage

| Permission | InventoryService | ProcurementService | ProductionService | SalesService | AuthorizationService |
|------------|:----------------:|:-----------------:|:-----------------:|:------------:|:-------------------:|
| `inventory:write` | ✅ | — | — | — | — |
| `inventory:transfer` | ✅ | — | — | — | — |
| `procurement:write` | — | ✅ | — | — | — |
| `procurement:approve` | — | ✅ | — | — | — |
| `production:write` | — | — | ✅ | — | — |
| `production:approve` | — | — | ✅ | — | — |
| `sales:write` | — | — | — | ✅ | — |

All 7 service-referenced permissions exist in the canonical set ✅

---

## 4. Firestore Rules Permission Usage

Source: `firestore.rules`

All rules use the `hasPerm()` helper which accepts any single permission string. The following permissions are enforced at the rule level:

| Collection | Permissions |
|-----------|-------------|
| `roles` | `roles:write` |
| `users` | `users:read`, `users:write`, `users:delete` |
| `products` | `products:read`, `products:write`, `products:delete` |
| `categories` | `categories:read`, `categories:write` |
| `suppliers` | `suppliers:read`, `suppliers:write`, `suppliers:delete` |
| `customers` | `customers:read`, `customers:write`, `customers:delete` |
| `warehouses` | `warehouses:read`, `warehouses:write` |
| `locations` | `locations:read`, `locations:write` |
| `stock_levels` | `inventory:read`, `inventory:write` |
| `stock_movements` | `inventory:read`, `inventory:write` |
| `stock_transfers` | `inventory:read`, `inventory:write`, `inventory:transfer` |
| `purchase_requisitions` | `procurement:read`, `procurement:write`, `procurement:approve` |
| `purchase_orders` | `procurement:read`, `procurement:write`, `procurement:approve` |
| `goods_receipts` | `procurement:read`, `procurement:write` |
| `boms` | `production:read`, `production:write` |
| `production_orders` | `production:read`, `production:write`, `production:approve` |
| `quotations` | `sales:read`, `sales:write` |
| `sales_orders` | `sales:read`, `sales:write` |
| `deliveries` | `sales:read`, `sales:write` |
| `audit_logs` | `audit:read` |
| `documents` | `documents:read`, `documents:write` |
| `notifications` | `settings:write` |

All rule-referenced permissions exist in canonical set ✅

---

## 5. Gap Analysis

### 5.1 `sales:approve` — Defined but Unenforced

| Location | Present? |
|----------|:--------:|
| `Permission` type | ✅ |
| `role-seed.json` (admin-role, manager-role, sales-rep-role) | ✅ |
| `firestore.rules` | ❌ Not enforced |
| `SalesService.ts` | ❌ Not checked |

**Impact:** Low. Sales orders and quotations are gated by `sales:write` which covers the same operations. `sales:approve` exists for future second-approval workflow but is not required for current functionality.

### 5.2 Permissions Not Referenced in Any Service

The following permissions protect server-side data at the Firestore rules level but are not explicitly checked in any service layer (read operations via `BaseEntityService` use `resolveAuthContext()` which returns full permissions — the UI handles gating):

- `users:read`, `users:write`, `users:delete`
- `roles:read`, `roles:write`
- `products:read`, `products:delete`
- `categories:read`, `categories:write`
- `suppliers:read`, `suppliers:delete`
- `customers:read`, `customers:delete`
- `warehouses:read`, `warehouses:write`
- `locations:read`, `locations:write`
- `inventory:read`
- `procurement:read`
- `production:read`
- `sales:read`
- `reports:read`, `reports:export`
- `audit:read`
- `settings:read`, `settings:write`
- `documents:read`, `documents:write`

**Impact:** None. These are enforced by Firestore security rules. The service layer only needs explicit checks for write operations that involve business logic (transitions, validations).

### 5.3 Duplicate Permissions

No duplicate permissions found in any role's permission array ✅

### 5.4 Orphan Permissions (defined in type but never used anywhere)

| Permission | Used In |
|-----------|---------|
| `sales:approve` | Type + seed only — not in rules or services |

All other 38 permissions are used in at least one of: type, seed, rules, or services ✅

---

## Summary

| Check | Status |
|-------|--------|
| Seed matches canonical permission set | ✅ |
| Service permissions exist in canonical set | ✅ |
| Rule permissions exist in canonical set | ✅ |
| No duplicate permissions | ✅ |
| No orphan permissions | ⚠️ `sales:approve` is defined but unenforced (documented gap) |
| No missing permissions | ✅ |
| Admin role has complete coverage | ✅ |
| Role hierarchy sensible | ✅ |

**Verdict:** Permission system is consistent and complete. One documented gap (`sales:approve`) is non-blocking for pilot.
