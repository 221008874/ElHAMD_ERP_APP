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
| `RolesService` | roles | Firestore rules ⚠️ superseded — see note |
| `AuthService` | users | Firestore rules |
| `NotificationService` | notifications | Firestore rules |
| `DocumentService` | documents | Firestore rules |
| `AuditService` | audit_logs | Firestore rules |

> ⚠️ **`RolesService` row corrected.** The name here was `RoleService`, which does
> not exist. The classification is also superseded: `RolesService` **does** enforce
> `roles:write` in service code — `assertCanWriteRoles()` calls
> `requirePermission(Permissions.ROLES_WRITE)` (`src/services/RolesService.ts:82`),
> and its own comment records that `RolesService` "was the one write-capable service
> without it". So it belongs with the four services above, not here; it is left in
> this table only to preserve the audit trail. Its own guards still do not replace
> `firestore.rules` as the write boundary — see the subset note below. No other row
> and no conclusion is affected.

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
| `reports:export` | ✅ | ✅ | | | | | ✅ (API `POST /api/reports/export`) |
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
| `reports:read` | ✅ | ❌ | ✅ (API) | The reports page is gated in the UI; every report query still runs through the client SDK, where the collection rules are the real boundary |
| `reports:export` | ✅ | ❌ | ✅ (ReportsPage + API) | **Enforced server-side.** `POST /api/reports/export` requires `reports:read` + `reports:export` and writes the `REPORT_EXPORT` audit entry before the client writes the file. The CSV bytes are still assembled in the browser — moving report generation server-side would re-ship data the client has already read — so the enforceable part is the permission check and the audit, both of which are now off the client. The `ExportCsvButton` affordance is a courtesy, not the control. |
| `settings:read` | ✅ | ❌ | ❌ | Granted to Admin + Manager, never enforced |
| `settings:write` | ✅ | ✅ (settings collection + notifications) | ✅ (`SettingsService.saveGeneralSettings`) | Enforced in the service (`requirePermission`) and in the rules; the general-settings form is disabled for a read-only user instead of offering a Save that dies on `PERMISSION_DENIED` |

### Notification fanout capability

`POST /api/notifications/fanout` can write a notification into **every active
user's** mailbox, so "may this role broadcast?" is a much bigger question than
"may this role edit a product?". It used to answer "yes" to any `*:write`
permission, which handed a `documents:write`-only role a company-wide
announcement button. The capability is now a closed, enumerated set
(`api/lib/notifications.ts`):

| Capability | Which real flow it covers |
|---|---|
| `settings:write` | the manual broadcast from NotificationsPage |
| `accounting:post` | fiscal-period close, posted goods receipts |
| `procurement:approve` | requisition approve / reject |
| `procurement:write` | MRP planned-order approval |
| `sales:approve` | sales-order approval |
| `inventory:write` | stocktake close, production completion |
| `inventory:transfer` | warehouse-to-warehouse stock movements |
| `production:approve` | production-order approval |
| `users:delete` | user administration |

A role holding none of these can still notify itself; it cannot target a
permission group. Covered by
`src/services/__tests__/apiNotificationsFanout.test.ts` (the enumerated set
grants; `documents:write` / `products:write` / `users:write` are refused).

These remaining two are harmless — they represent features not yet built — but create a false sense of security.

### ⚠️ Known defense-in-depth gap (non-blocking): subset rule lives only in `firestore.rules`

`RolesService.updateRole()` (`src/services/RolesService.ts:245`) enforces four
guards — `assertCanWriteRoles()`, `assertSystemFlagUnchanged()`,
`assertNotSystemRole()`, and the last-`roles:write`-holder floor
`assertRolesWriteAuthorityRemains()` — but **not** the non-owner
permission-subset restriction. That rule exists at the persistence boundary only:

| Layer | Predicate | Owner |
|---|---|---|
| `firestore.rules:1218` (role **create**) | `request.resource.data.permissions.hasOnly(rolePermissions())` | exempt via `roleId() == 'owner'` |
| `firestore.rules:1272` (role **update**) | same predicate on `request.resource.data` | exempt via `roleId() == 'owner'` |
| `RolesService.updateRole()` | — not implemented | — |

A non-owner holding `roles:write` therefore gets a clean service-level write and is
stopped only by the rules. That is acceptable because **Firestore Rules is the
authoritative security boundary and `RolesService` is not sufficient authorization by
itself** — there is no `api/roles/*` endpoint, so the client SDK is the only write
path and the rules are what actually enforce it.

**Accepted as-is.** A second subset implementation in the service could duplicate —
or subtly diverge from — the predicate in the rules, so it is deliberately not added.
**No change unless the project explicitly requires service-layer authorization
parity.**

Owner is intentionally exempt, so it may widen a non-system role to any permission in
the 50-key vocabulary. It is still bounded on every other axis:

| Constraint | Enforced at | Applies to owner? |
|---|---|---|
| System roles immutable (incl. `admin-role`) | `RolesService.ts:94` + `firestore.rules:1256` | **yes** |
| `roles/owner` unwritable | `firestore.rules:1204,1249` (outside the owner exemption) | **yes** |
| No hard delete — deactivate only | `firestore.rules:1278` `allow delete: if false` | **yes** |
| Last `roles:write` holder floor | `RolesService.ts:155` | counts owner as a holder |
| Last owner floor | `UsersService.ts:201` | **yes** |

> Wording rule: say the owner can edit **any non-system** role. Not "any role" —
> the seeded system roles are frozen for owner too.

## Verdict

| Assessment | Status |
|------------|--------|
| Service layer and firestore.rules aligned? | ✅ Yes, for the 4 services that have TypeScript checks |
| All permissions enforced in at least one layer? | ⚠️ No — `reports:read` and `settings:read` are still not enforced anywhere (`sales:approve`, `reports:export` and `settings:write` now are) |
| Self-approval guards work? | ✅ Yes — requisitions, POs, production orders, and now transfers reject self-approval (`createdBy` stored from `ctx.userId` at creation) |
| Audit log protection? | ❌ **Broken** — rules block client writes but service writes via client SDK |
| Document API authenticated? | ✅ **Yes** — all 5 Vercel functions (`users/create`, `users/update-role`, `documents/upload|delete|download`) verify Firebase ID tokens via `requirePermission` (`users:write`, `documents:read`, `documents:write`); `owner` bypasses via custom claims; role assignment validated against the Firestore `roles` collection (`api/lib/roles.ts`) |
| Document API cross-permission? | ✅ **Yes** — the document endpoints also require the read permission of the record a file is attached to (`api/lib/document-access.ts`); a `documents:read` holder without `quality:read` can no longer download a `quality/` attachment, and `upload` rejects an attachment to a record that does not exist (404) |
| Deactivated role grants nothing? | ✅ **Yes** — `isActive: false` resolves to an empty permission set in `firestore.rules` (`hasPerm`/`hasAnyPerm`/`hasAllPerms`), `api/lib/auth.ts` and the client `AuthorizationService`; a role document without the flag predates it and stays usable |
| Role permission-subset enforcement? | ⚠️ **Rules layer only** — `firestore.rules:1218,1272`. `RolesService.updateRole()` does not re-implement it and owner is exempt. **Recorded, non-blocking:** Firestore Rules is the authoritative boundary, so no second implementation was added |
| Owner authority over roles? | ✅ Bounded as intended — owner may edit **any non-system** role and is exempt from the subset rule; system roles, `roles/owner`, and hard deletes are refused for everyone including owner |
