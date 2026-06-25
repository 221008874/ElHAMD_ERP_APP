# Permission Validation

## Dual-Layer Model

| Layer | Mechanism | File |
|-------|-----------|------|
| Service (TypeScript) | `AuthorizationService.requirePermission()` | `src/services/AuthorizationService.ts` |
| Firestore Rules | `hasPerm()` checks on document access | `firestore.rules` |

## Permission Enforcement by Service

### Services WITH TypeScript permission checks (4 of 11)

| Service | Permission Checked | Firestore Rules Match? |
|---------|-------------------|----------------------|
| `InventoryService` | `inventory:write` / `inventory:transfer` | ✅ Yes — all 7 methods checked |
| `ProcurementService` | `procurement:write` / `procurement:approve` | ✅ Yes — all 13 methods checked |
| `ProductionService` | `production:write` / `production:approve` | ✅ Yes — all 8 methods checked |
| `SalesService` | `sales:write` | ✅ Yes — all 4 methods checked |

### Services WITHOUT TypeScript permission checks (7 of 11)

| Service | Collections | Relies solely on |
|---------|-------------|------------------|
| `ProductsService` | products | Firestore rules |
| `CategoriesService` | categories | Firestore rules |
| `SuppliersService` | suppliers | Firestore rules |
| `CustomersService` | customers | Firestore rules |
| `WarehousesService` | warehouses | Firestore rules |
| `LocationsService` | locations | Firestore rules |
| `RoleService` | roles | Firestore rules |
| `AuthService` | users | Firestore rules |
| `NotificationService` | notifications | Firestore rules |
| `DocumentService` | documents | Firestore rules |
| `AuditService` | audit_logs | Firestore rules |

Firestore rules enforce the same permission model for all collections. The lack of TypeScript checks means permission-denied errors surface as raw Firestore SDK errors rather than clean `AuthorizationError` exceptions — a usability issue, not a security gap.

## Role Permission Mapping

| Permission | Admin | Manager | Viewer | Inv Clerk | Proc Officer | Prod Supervisor | Sales Rep |
|------------|-------|---------|--------|-----------|--------------|----------------|-----------|
| `users:read` | ✅ | ✅ | ✅ | | | | |
| `users:write` | ✅ | | | | | | |
| `users:delete` | ✅ | | | | | | |
| `roles:read` | ✅ | ✅ | ✅ | | | | |
| `roles:write` | ✅ | | | | | | |
| `products:read` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `products:write` | ✅ | ✅ | | | | | |
| `products:delete` | ✅ | | | | | | |
| `categories:read` | ✅ | ✅ | ✅ | | | | |
| `categories:write` | ✅ | ✅ | | | | | |
| `suppliers:read` | ✅ | ✅ | ✅ | | ✅ | | |
| `suppliers:write` | ✅ | ✅ | | | ✅ | | |
| `suppliers:delete` | ✅ | | | | | | |
| `customers:read` | ✅ | ✅ | ✅ | | | | ✅ |
| `customers:write` | ✅ | ✅ | | | | | ✅ |
| `customers:delete` | ✅ | | | | | | |
| `warehouses:read` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | |
| `warehouses:write` | ✅ | ✅ | | | | | |
| `locations:read` | ✅ | ✅ | ✅ | ✅ | | | |
| `locations:write` | ✅ | ✅ | | | | | |
| `inventory:read` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `inventory:write` | ✅ | ✅ | | ✅ | | | |
| `inventory:transfer` | ✅ | ✅ | | ✅ | | | |
| `procurement:read` | ✅ | ✅ | ✅ | | ✅ | | |
| `procurement:write` | ✅ | ✅ | | | ✅ | | |
| `procurement:approve` | ✅ | | | | ✅ | | |
| `production:read` | ✅ | ✅ | ✅ | | | ✅ | |
| `production:write` | ✅ | ✅ | | | | ✅ | |
| `production:approve` | ✅ | | | | | ✅ | |
| `sales:read` | ✅ | ✅ | ✅ | | | | ✅ |
| `sales:write` | ✅ | ✅ | | | | | ✅ |
| `sales:approve` | ✅ | ✅¹ | | | | | ✅¹ |
| `reports:read` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `reports:export` | ✅ | ✅ | | | | | |
| `audit:read` | ✅ | ✅ | ✅ | | | | |
| `settings:read` | ✅ | ✅ | | | | | |
| `settings:write` | ✅ | ✅ | | | | | |
| `documents:read` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `documents:write` | ✅ | ✅ | | | ✅ | ✅ | ✅ |

¹ `sales:approve` is granted to Manager and Sales Rep but is **never enforced** anywhere (see below).

## Findings

### 🔴 Critical: `sales:approve` is completely unenforced

The permission `sales:approve` is:
- ✅ Defined in the `Permission` type (`roles.ts:15`)
- ✅ Granted to Admin, Manager, and Sales Rep in the seed data
- ❌ **Never checked** in `firestore.rules` (no `hasPerm('sales:approve')`)
- ❌ **Never checked** in service code (no `requirePermission('sales:approve')`)

Compare with `procurement:approve` and `production:approve` which are fully enforced at both layers. Sales approval is a dead permission — it grants nothing.

### 🔴 Critical: Audit logs cannot be written from client

`firestore.rules:321`: `allow create: if false` for `audit_logs`. The comment says "written atomically by runBusinessTransaction" but `TransactionContext.ts` uses the client-side Firestore SDK. Every audit log write will fail with permission denied.

### 🟡 Self-approval guard missing in service code for transfers

`InventoryService.approveTransfer()` does not check for self-approval, though `firestore.rules` enforces `notSelfApprove('createdBy')`. The rules catch it, but the user gets a cryptic permission-denied error instead of a clean "cannot approve own request" message.

### 🟡 Sales orders have no status state machine

Unlike procurement (requisitions, POs) and production (orders) which enforce `validTransition()` checks, `sales_orders` allow any update with `sales:write`. No status-based rules.

### ℹ️ Permissions defined but never enforced

| Permission | Defined? | In Rules? | In Service? | Notes |
|------------|----------|-----------|-------------|-------|
| `reports:read` | ✅ | ❌ | ❌ | Granted to all 7 roles, never enforced |
| `reports:export` | ✅ | ❌ | ❌ | Granted to Admin + Manager, never enforced |
| `settings:read` | ✅ | ❌ | ❌ | Granted to Admin + Manager, never enforced |
| `settings:write` | ✅ | ✅ (for notifications) | ❌ | Only used for notification permission, not settings |

These are harmless — they represent features not yet built — but create a false sense of security.

## Verdict

| Assessment | Status |
|------------|--------|
| Service layer and firestore.rules aligned? | ✅ Yes, for the 4 services that have TypeScript checks |
| All permissions enforced in at least one layer? | ❌ No — `sales:approve`, `reports:read`, `reports:export`, `settings:read` are not enforced anywhere |
| Self-approval guards work? | ⚠️ Partially — production order self-approval broken (createdBy never stored) |
| Audit log protection? | ❌ **Broken** — rules block client writes but service writes via client SDK |
| Document API authenticated? | ❌ **No auth** on Vercel serverless functions |
