# Permission Matrix

Maps all 53 permissions to Firestore collections and allowed operations.

## Legend

| Symbol | Meaning |
|--------|---------|
| ✓      | Allowed |
| —      | Not allowed |
| RO     | Read-Only (document must exist) |
| WO     | Write-Only (create allowed, update restricted by rules) |

---

## Users (`/users/{userId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `users:read` | Own doc + hasPerm | — | — | — |
| `users:write` | — | ✓ | ✓ | — |
| `users:delete` | — | — | — | ✓ |
| no perm | Own doc only | — | — | — |

*Rule: `allow read: if isAuth() && (hasPerm('users:read') || isOwner('firebaseUid'))`*

---

## Roles (`/roles/{roleId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `roles:read` | ✓ | — | — | — |
| `roles:write` | — | ✓ | ✓ | ✓ |
| no perm | Authenticated only | — | — | — |

*Rule: `allow read: if isAuth()` — any authenticated user can read roles*

---

## Products (`/products/{productId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `products:read` | ✓ | — | — | — |
| `products:write` | — | ✓ | ✓ | — |
| `products:delete` | — | — | — | ✓ |

---

## Categories (`/categories/{categoryId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `categories:read` | ✓ | — | — | — |
| `categories:write` | — | ✓ | ✓ | ✓ |

---

## Suppliers (`/suppliers/{supplierId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `suppliers:read` | ✓ | — | — | — |
| `suppliers:write` | — | ✓ | ✓ | — |
| `suppliers:delete` | — | — | — | ✓ |

---

## Customers (`/customers/{customerId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `customers:read` | ✓ | — | — | — |
| `customers:write` | — | ✓ | ✓ | — |
| `customers:delete` | — | — | — | ✓ |

---

## Warehouses (`/warehouses/{warehouseId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `warehouses:read` | ✓ | — | — | — |
| `warehouses:write` | — | ✓ | ✓ | ✓ |

---

## Locations (`/locations/{locationId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `locations:read` | ✓ | — | — | — |
| `locations:write` | — | ✓ | ✓ | ✓ |

---

## Stock Levels (`/stock_levels/{levelId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `inventory:read` | ✓ | — | — | — |
| `inventory:write` | — | ✓ | ✓ | ✓ |

---

## Stock Movements (`/stock_movements/{movementId}`) — Append-Only

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `inventory:read` | ✓ | — | — | — |
| `inventory:write` | — | ✓ | ✗ | ✗ |

*Rule: `allow update: if false; allow delete: if false;` — movements are immutable logs.*

---

## Stock Transfers (`/stock_transfers/{transferId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `inventory:read` | ✓ | — | — | — |
| `inventory:write` | — | ✓ | ✓¹ | — |
| `inventory:transfer` | — | ✓ | — | — |
| no perm | — | — | — | ✗ |

¹ Update limited to: `draft→approved` (cannot self-approve), `approved→completed`, `any→cancelled` (unless completed).

---

## Purchase Requisitions (`/purchase_requisitions/{reqId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `procurement:read` | ✓ | — | — | — |
| `procurement:write` | — | ✓ | ✓¹ | — |
| `procurement:approve` | — | — | ✓² | — |
| no perm | — | — | — | ✗ |

¹ `procurement:write` allows: `draft→submitted`, `draft/submitted→cancelled`  
² `procurement:approve` allows: `submitted→approved`, `submitted→rejected` (cannot self-approve/reject)

---

## Purchase Orders (`/purchase_orders/{poId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `procurement:read` | ✓ | — | — | — |
| `procurement:write` | — | ✓ | ✓¹ | — |
| `procurement:approve` | — | — | ✓² | — |
| no perm | — | — | — | ✗ |

¹ `procurement:write` allows: `approved→sent`, `sent→partially_received/completed`, `draft/approved/sent→cancelled`  
² `procurement:approve` allows: `draft→approved` (cannot self-approve)

---

## Goods Receipts (`/goods_receipts/{grId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `procurement:read` | ✓ | — | — | — |
| `procurement:write` | — | ✓ | ✓¹ | — |
| no perm | — | — | — | ✗ |

¹ `procurement:write` allows: `draft→posted`, `draft→cancelled`

---

## BOMs (`/boms/{bomId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `production:read` | ✓ | — | — | — |
| `production:write` | — | ✓ | ✓¹ | ✓ |

¹ `production:write` allows: `draft→active`, `active→archived`, `draft→archived`

---

## Production Orders (`/production_orders/{orderId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `production:read` | ✓ | — | — | — |
| `production:write` | — | ✓ | ✓¹ | — |
| `production:approve` | — | — | ✓² | — |
| no perm | — | — | — | ✗ |

¹ `production:write` allows: `approved→processing`, `processing→completed`, `pending/approved/processing→cancelled`  
² `production:approve` allows: `pending→approved` (cannot self-approve)

---

## Quotations (`/quotations/{qteId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `sales:read` | ✓ | — | — | — |
| `sales:write` | — | ✓ | ✓¹ | ✓ |
| no perm | — | — | — | — |

¹ `sales:write` allows: update drafts freely, `draft→approved` (converting to order)

---

## Sales Orders (`/sales_orders/{orderId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `sales:read` | ✓ | — | — | — |
| `sales:write` | — | ✓ | ✓¹ | — |
| `sales:approve` | — | — | ✓² | — |
| no perm | — | — | — | ✗ |

¹ `sales:write` allows: edit pending orders in place, cancel (`pending|approved → cancelled`), and `pending|approved → completed` (via delivery completion)  
² `sales:approve` allows: `pending → approved` (confirm sales order, reserves stock)

---

## Deliveries (`/deliveries/{deliveryId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `sales:read` | ✓ | — | — | — |
| `sales:write` | — | ✓ | ✓¹ | — |
| no perm | — | — | — | ✗ |

¹ `sales:write` allows: `pending→completed`, update pending freely

---

## Audit Logs (`/audit_logs/{logId}`) — Backend-Only

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `audit:read` | ✓ | — | — | — |
| any perm | — | ✗ | ✗ | ✗ |

*Rule: `allow create: if false;` — audit entries are only written atomically by `runBusinessTransaction` in the service layer.*

---

## Documents (`/documents/{docId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `documents:read` | ✓ | — | — | — |
| `documents:write` | — | ✓ | ✓ | ✓ |

---

## Notifications (`/notifications/{notificationId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `settings:write` | All users | ✓ | — | ✓ |
| Own `userId` | Own doc | — | ✓ (mark read) | — |
| no perm | — | — | — | — |

*Rule: `allow read: if hasPerm('settings:write') || isOwner('userId')`  
`allow update: if isOwner('userId')` (for marking notifications read)*

---

## Reports

| Permission | Read | Export |
|------------|------|--------|
| `reports:read` | ✓ | — |
| `reports:export` | — | ✓ |

*Reports are generated by the service layer and may read from multiple collections — access is enforced by the service, not by Firestore rules directly. `reports:export` is checked by `POST /api/reports/export` (`reports:read` + `reports:export`) and every report export writes a `REPORT_EXPORT` audit entry there; the CSV bytes themselves are still rendered in the browser, so the server check gates the permission and the audit trail, not the byte generation.*

---

## Settings

| Permission | Read | Write |
|------------|------|--------|
| `settings:read` | ✓ | — |
| `settings:write` | — | ✓ |

*Settings is a singleton document managed by the service layer.*

---

## Employees (`/employees/{employeeId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `hr:read` | ✓ | — | — | — |
| `hr:write` | — | ✓ | ✓ | — |
| no perm | — | — | — | — |

*`userId` is required and immutable: every employee has a `users` login account, and the binding cannot be re-pointed because that would move payroll history onto another identity. `code` is immutable. `allow delete: if false` — an employed employee cannot be soft-deleted (`EmployeesService.softDeleteWithAudit` refuses while `status` is payroll-eligible); the terminal state is `status: 'terminated'` plus an end date. A system-role-independent guard: this collection is writable by `hr:write` alone, with no owner exemption.*

---

## Employee Attendance (`/employee_attendance/{attendanceId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `hr:read` | ✓ | — | — | — |
| `hr:write` | — | ✓ | ✓ | — |
| no perm | — | — | — | — |

*One document per employee-day with a deterministic id (`<employeeId>_<YYYY-MM-DD>`), so re-entering a day corrects the existing record instead of creating a second conflicting row. `employeeId` and `date` are immutable. `allow delete: if false` — an attendance day is a payroll fact; a mistake is corrected by writing the correct status.*

---

## Payroll Runs (`/payroll_runs/{runId}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `hr:read` | ✓ | — | — | — |
| `hr:write` | — | ✓ | ✓ (draft only) | — |
| `hr:approve` | ✓ | — | ✓ (→ approved, then post/paid fields only) | — |
| no perm | — | — | — | — |

*Two authorities, mirroring `procurement:write` vs `procurement:approve`: `hr:write` prepares a draft run, `hr:approve` releases the money. Approval is the only write that posts a journal entry, and it happens inside the run's own transaction. Once `status == 'approved'`, `payslips`, `totals`, `payDate` and `currency` are all immutable — an approved run's journal entry is already in the ledger, so editing the detail would silently desynchronise the two. `period` and `runNumber` are immutable from the start. `allow delete: if false`.*

---

## Payroll Period Claims (`/payroll_period_claims/{YYYY-MM}`)

| Permission | Read | Create | Update | Delete |
|------------|------|--------|--------|--------|
| `hr:read` | ✓ | — | — | — |
| `hr:approve` | ✓ | ✓ | ✓ | — |
| no perm | — | — | — | — |

*Contention documents that serialise "one approved run per period" inside the approval transaction. The client SDK cannot read a query transactionally, so two concurrent approvals could both pass a query-based check; both transactions instead read and write the same claim document, and Firestore serialises them. Written only by approval, never deleted.*

---

## Summary: Role → Permission Mapping

| Permission | Admin | Manager | Viewer | Inv Clerk | Proc Officer | Prod Supervisor | Sales Rep |
|------------|-------|---------|--------|-----------|--------------|----------------|-----------|
| `users:read` | ✓ | ✓ | ✓ | | | | |
| `users:write` | ✓ | | | | | | |
| `users:delete` | ✓ | | | | | | |
| `roles:read` | ✓ | ✓ | ✓ | | | | |
| `roles:write` | ✓ | | | | | | |
| `products:read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `products:write` | ✓ | ✓ | | | | | |
| `products:delete` | ✓ | | | | | | |
| `categories:read` | ✓ | ✓ | ✓ | | | | |
| `categories:write` | ✓ | ✓ | | | | | |
| `suppliers:read` | ✓ | ✓ | ✓ | | ✓ | | |
| `suppliers:write` | ✓ | ✓ | | | ✓ | | |
| `suppliers:delete` | ✓ | | | | | | |
| `customers:read` | ✓ | ✓ | ✓ | | | | ✓ |
| `customers:write` | ✓ | ✓ | | | | | ✓ |
| `customers:delete` | ✓ | | | | | | |
| `warehouses:read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| `warehouses:write` | ✓ | ✓ | | | | | |
| `locations:read` | ✓ | ✓ | ✓ | ✓ | | | |
| `locations:write` | ✓ | ✓ | | | | | |
| `inventory:read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `inventory:write` | ✓ | ✓ | | ✓ | | | |
| `inventory:transfer` | ✓ | ✓ | | ✓ | | | |
| `procurement:read` | ✓ | ✓ | ✓ | | ✓ | | |
| `procurement:write` | ✓ | ✓ | | | ✓ | | |
| `procurement:approve` | ✓ | | | | ✓ | | |
| `production:read` | ✓ | ✓ | ✓ | | | ✓ | |
| `production:write` | ✓ | ✓ | | | | ✓ | |
| `production:approve` | ✓ | | | | | ✓ | |
| `sales:read` | ✓ | ✓ | ✓ | | | | ✓ |
| `sales:write` | ✓ | ✓ | | | | | ✓ |
| `sales:approve` | ✓ | ✓ | | | | | ✓ |
| `reports:read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `reports:export` | ✓ | ✓ | | | | | |
| `audit:read` | ✓ | ✓ | ✓ | | | | |
| `settings:read` | ✓ | ✓ | | | | | |
| `settings:write` | ✓ | ✓ | | | | | |
| `documents:read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `documents:write` | ✓ | ✓ | | | ✓ | ✓ | ✓ |
| `hr:read` | ✓ | ✓ | ✓ | | | | |
| `hr:write` | ✓ | ✓ | | | | | |
| `hr:approve` | ✓ | ✓ | | | | | |

*As granted in `firestore-seed/role-seed.json`. `owner` bypasses the matrix entirely (custom claim → `ALL_PERMISSIONS`). Note the split inside HR: `admin-role` and `manager-role` get all three, `viewer-role` gets `hr:read` only, and the four operational roles get none — so a factory's clerk, supervisor and sales rep cannot read salaries at all.*
