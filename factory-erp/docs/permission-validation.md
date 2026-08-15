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
| `sales:approve` | ✅ | ✅ | | | | | ✅ |
| `reports:read` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `reports:export` | ✅ | ✅ | | | | | |
| `audit:read` | ✅ | ✅ | ✅ | | | | |
| `settings:read` | ✅ | ✅ | | | | | |
| `settings:write` | ✅ | ✅ | | | | | |
| `documents:read` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `documents:write` | ✅ | ✅ | | | ✅ | ✅ | ✅ |

## Findings

### ✅ Resolved: `sales:approve` is now enforced

`sales:approve` is now enforced at **both** layers, mirroring `procurement:approve` / `production:approve`:
- ✅ Defined in the `Permission` type (`roles.ts:15`)
- ✅ Granted to Admin, Manager, and Sales Rep in the seed data
- ✅ **Enforced in `firestore.rules`** — `sales_orders` update: the `pending → approved` transition requires `hasPerm('sales:approve')`
- ✅ **Enforced in service code** — `SalesService.confirmSalesOrder` requires `requirePermission('sales:approve')`

`confirmSalesOrder` (pending → approved + stock reservation + `approvedBy`) is the sales order approval step — the exact analog of `approveProductionOrder` / `production:approve`.

### 🔴 Critical: Audit logs cannot be written from client

`firestore.rules:321`: `allow create: if false` for `audit_logs`. The comment says "written atomically by runBusinessTransaction" but `TransactionContext.ts` uses the client-side Firestore SDK. Every audit log write will fail with permission denied.

### ✅ Resolved: transfer self-approval now guarded in service code

`InventoryService.approveTransfer()` calls `requirePermission('inventory:write')`, then throws `Cannot approve your own transfer` when `transfer.createdBy === authCtx.userId` — mirroring `firestore.rules` `notSelfApprove('createdBy')` with a clean client-side error instead of a cryptic permission-denied.

### ✅ Resolved: sales orders now have a status state machine

`sales_orders` updates are now restricted (mirroring the quotations/deliveries `validTransition()` pattern): `sales:write` can edit pending orders in place, cancel (`pending|approved → cancelled`), and drive `pending|approved → completed` via delivery completion; only the `pending → approved` confirmation requires `sales:approve`.

### ℹ️ Permissions defined but never enforced

| Permission | Defined? | In Rules? | In Service? | Notes |
|------------|----------|-----------|-------------|-------|
| `reports:read` | ✅ | ❌ | ❌ | Granted to all 7 roles, never enforced |
| `reports:export` | ✅ | ❌ | ✅ (ReportsPage) | Granted to Admin + Manager; the five export-CSV buttons in `ReportsPage.tsx` now render only with `reports:export` |
| `settings:read` | ✅ | ❌ | ❌ | Granted to Admin + Manager, never enforced |
| `settings:write` | ✅ | ✅ (for notifications) | ❌ | Only used for notification permission, not settings |

These remaining two are harmless — they represent features not yet built — but create a false sense of security.

## Verdict

| Assessment | Status |
|------------|--------|
| Service layer and firestore.rules aligned? | ✅ Yes, for the 4 services that have TypeScript checks |
| All permissions enforced in at least one layer? | ⚠️ No — `reports:read`, `settings:read` are not enforced anywhere (`sales:approve` and `reports:export` now are) |
| Self-approval guards work? | ✅ Yes — requisitions, POs, production orders, and now transfers reject self-approval (`createdBy` stored from `ctx.userId` at creation) |
| Audit log protection? | ❌ **Broken** — rules block client writes but service writes via client SDK |
| Document API authenticated? | ✅ **Yes** — all 5 Vercel functions (`users/create`, `users/update-role`, `documents/upload|delete|download`) verify Firebase ID tokens via `requirePermission` (`users:write`, `documents:read`, `documents:write`); `owner` bypasses via custom claims; role assignment validated against the Firestore `roles` collection (`api/lib/roles.ts`) |
