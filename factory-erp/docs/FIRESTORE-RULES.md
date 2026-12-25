# Firestore Security Rules — Access Matrix

## Roles

| Role | ID | Scope |
|------|----|-------|
| Admin | `admin` | Full system access |
| Factory Manager | `factory_manager` | Operational oversight across modules |
| Warehouse Manager | `warehouse_manager` | Inventory and stock management |
| Procurement Officer | `procurement_officer` | Supplier and purchase management |
| Production Supervisor | `production_supervisor` | BOM and production order management |
| Sales Manager | `sales_manager` | Customer, quotation, and order management |

---

## Legend

| Symbol | Meaning |
|--------|---------|
| R | Read |
| C | Create |
| U | Update |
| D | Delete |
| ✓ | Full access |
| — | No access |
| Self | Own record only |

---

## Access Matrix

### System Collections

#### `users`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | Self | Self | Self | Self | Self |
| Create | ✓ | — | — | — | — | — |
| Update | ✓ | Self | Self | Self | Self | Self |
| Delete | — | — | — | — | — | — |

Notes: Non-admin users can only read/update their own profile. User creation is admin-only. Users are never hard-deleted: offboarding is a soft delete (`deletedAt`, guarded by `users:delete`) that can be restored.

#### `roles`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create | ✓ | — | — | — | — | — |
| Update | ✓ | — | — | — | — | — |
| Delete | — | — | — | — | — | — |

Notes: Reading the role catalogue is role administration (`roles:read`); a
signed-in user may still read the one role document its own token claim points
at. See `role_permission_index` for the permission set every authenticated user
can resolve. **Delete is denied**: deactivation (`isActive: false`) is the only
offboarding path, because a hard delete silently strips the permissions of every
holder. A deactivated role grants nothing in the rules (`hasPerm`,
`hasAnyPerm`, `hasAllPerms` all resolve an empty permission set for it), and the
same holds in `api/lib/auth.ts` and the client `AuthorizationService`; a role
document with no `isActive` field predates the flag and stays fully usable.

#### `role_permission_index`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create | ✓ | — | — | — | — | — |
| Update | ✓ | — | — | — | — | — |
| Delete | ✓ | — | — | — | — | — |

Notes: A denormalized projection of `roles`: one document per role
(`{roleId, permissions, updatedAt}` plus the standard write stamps) holding the
single fact the notification fanout needs — roleId → permissions. It is readable
by any authenticated caller because it carries none of the catalogue (no name,
description, `isSystem` or lifecycle metadata), while `roles` itself stays
restricted to `roles:read`. Only `roles:write` may publish or withdraw a
projection, so a caller can only ever see a permission set an administrator
actually granted. Absence is the deactivated state: deactivating a role deletes
its projection in the same transaction, so a deactivated role cannot be a
notification target.

#### `audit_logs`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | — | — | — | — |
| Create | System-only (via AuditService) | | | | | |
| Update | — | — | — | — | — | — |
| Delete | — | — | — | — | — | — |

Notes: Audit logs are append-only. Factory Manager can read for compliance. All writes occur server-side via service calls with admin privileges.

#### `notifications`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | Self | Self | Self | Self | Self | Self |
| Create | `settings:write` (client), or `POST /api/notifications/fanout` (Admin SDK, server-authorized) | | | | | |
| Update | Self (mark read) | Self | Self | Self | Self | Self |
| Delete | Self | Self | Self | Self | Self | Self |

#### `documents`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Update | ✓ | ✓ | — | — | — | — |
| Delete | ✓ | — | — | — | — | — |

Notes: All users can read and upload documents related to their module. Updates and deletes are admin/factory-manager only.

---

### Master Data Collections

#### `products`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create | ✓ | ✓ | — | — | — | — |
| Update | ✓ | ✓ | — | — | — | — |
| Delete | ✓ | — | — | — | — | — |

#### `categories`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create | ✓ | ✓ | — | — | — | — |
| Update | ✓ | ✓ | — | — | — | — |
| Delete | ✓ | — | — | — | — | — |

#### `suppliers`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create | ✓ | ✓ | — | ✓ | — | — |
| Update | ✓ | ✓ | — | ✓ | — | — |
| Delete | ✓ | — | — | — | — | — |

Notes: Procurement Officers need write access to manage their supplier relationships.

#### `customers`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | — | — | ✓ |
| Create | ✓ | ✓ | — | — | — | ✓ |
| Update | ✓ | ✓ | — | — | — | ✓ |
| Delete | ✓ | — | — | — | — | — |

Notes: Customer data is relevant to Sales and Factory Manager only.

#### `warehouses`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Create | ✓ | ✓ | — | — | — | — |
| Update | ✓ | ✓ | — | — | — | — |
| Delete | ✓ | — | — | — | — | — |

#### `locations`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | — | — | — |
| Create | ✓ | ✓ | ✓ | — | — | — |
| Update | ✓ | ✓ | ✓ | — | — | — |
| Delete | ✓ | — | — | — | — | — |

Notes: Warehouse Managers manage bin/shelf locations within warehouses.

---

### HR Collections

Gated on the `hr:*` permissions rather than a module role name. `admin-role` and
`manager-role` hold all three; `viewer-role` holds `hr:read` only; the four
operational roles hold none, so salaries are unreadable to clerks, supervisors and
sales reps. `owner` bypasses via the custom claim.

#### `employees`

| Operation | Admin | Manager | Viewer | Others |
|-----------|-------|---------|--------|--------|
| Read | ✓ | ✓ | ✓ | — |
| Create | ✓ | ✓ | — | — |
| Update | ✓ | ✓ | — | — |
| Delete | — | — | — | — |

Notes: `userId` (the employee's `users` login account) and `code` are immutable —
re-pointing the account would move payroll history onto a different identity.
`allow delete: if false`; `EmployeesService.softDeleteWithAudit` additionally
refuses while the employee is still employed, so the terminal state is
`status: 'terminated'` plus an end date. `userId` is validated against a live,
non-deleted `users` document inside the writing transaction.

#### `employee_attendance`

| Operation | Admin | Manager | Viewer | Others |
|-----------|-------|---------|--------|--------|
| Read | ✓ | ✓ | ✓ | — |
| Create | ✓ | ✓ | — | — |
| Update | ✓ | ✓ | — | — |
| Delete | — | — | — | — |

Notes: One document per employee-day, id `<employeeId>_<YYYY-MM-DD>` in local
time, so re-entry corrects rather than duplicates. `employeeId` and `date` are
immutable. `allow delete: if false` — an attendance day is a payroll fact and is
corrected by writing the correct status. A whole day is committed in chunks of 20
(`AttendanceService.recordDay`) rather than one transaction, because a commit is
capped at 1000 rule expressions and a full factory's day sheet exceeds that.

#### `payroll_runs`

| Operation | Admin | Manager | Viewer | Others |
|-----------|-------|---------|--------|--------|
| Read | ✓ | ✓ | ✓ | — |
| Create | ✓ | ✓ | — | — |
| Update (draft) | ✓ | ✓ | — | — |
| Update (→ approved) | ✓ | ✓ | — | — |
| Delete | — | — | — | — |

Notes: `hr:write` maintains a draft run; only `hr:approve` can drive the
`draft → approved` transition, mirroring `procurement:write` vs
`procurement:approve`. Approval is the write that posts the journal entry, and it
happens inside the run's own transaction together with the account-balance
upsert, the payslips and the audit entry. Once `status == 'approved'`,
`payslips`, `totals`, `payDate` and `currency` are immutable
(`validPayrollApprovedImmutable`) so the detail can never drift from the posted
entry. The APPROVAL write itself must leave those same fields untouched
(`validPayrollApprovalTransition`), because the service builds the journal entry
from a snapshot taken before its transaction. A later settlement update
(`paidAt`, `paymentEntryId`, …) is allowed: those fields feed neither entry.
`period` and `runNumber` are immutable from creation.

#### `payroll_period_claims`

| Operation | Admin | Manager | Viewer | Others |
|-----------|-------|---------|--------|--------|
| Read | ✓ | ✓ | ✓ | — |
| Create / Update | ✓ | ✓ | — | — |
| Delete | — | — | — | — |

Notes: contention documents used by `PayrollService.approveRun` to serialise
"one approved run per period" inside a transaction. The client SDK cannot read a
collection query transactionally, so a query-based uniqueness check can be raced
by two concurrent approvals; both transactions read and write the SAME
`payroll_period_claims/{YYYY-MM}` document instead, and Firestore serialises
them. Service-owned: written only by approval, never by hand, never deleted.

---

### Inventory Collections

#### `stock_levels`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create | System-only (via stock movements) | | | | | |
| Update | ✓ | ✓ | ✓ | — | — | — |
| Delete | — | — | — | — | — | — |

Notes: Stock levels are append-only — no deletes. Updates happen automatically via stock movements. Only warehouse and above can manually adjust.

#### `stock_movements`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Create | ✓ | ✓ | ✓ | — | ✓ | — |
| Update | — | — | — | — | — | — |
| Delete | — | — | — | — | — | — |

Notes: Stock movements are immutable audit records. Production Supervisor can create movements when consuming/returning materials for production orders.

#### `stock_transfers`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | — | ✓ | — |
| Create | ✓ | ✓ | ✓ | — | — | — |
| Update | ✓ | ✓ | ✓ | — | — | — |
| Delete | — | — | — | — | — | — |

---

### Procurement Collections

#### `purchase_requisitions`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Create | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Update | ✓ | ✓ | (status only) | ✓ | — | — |
| Delete | ✓ | — | — | — | — | — |

Notes: Warehouse Managers can create PRs for stock replenishment. Procurement Officers manage the PR lifecycle. Production Supervisors can create PRs for raw materials.

#### `purchase_orders`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Create | ✓ | ✓ | — | ✓ | — | — |
| Update | ✓ | ✓ | — | ✓ | — | — |
| Delete | ✓ | — | — | — | — | — |

Notes: Only Admin and Factory Manager can approve POs (status transition to 'approved').

#### `goods_receipts`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | — | — |
| Create | ✓ | ✓ | ✓ | — | — | — |
| Update | ✓ | ✓ | — | — | — | — |
| Delete | ✓ | — | — | — | — | — |

Notes: Warehouse Managers receive goods and create receipts. Procurement Officers reference them for invoice matching.

---

### Production Collections

#### `boms`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | — | ✓ | ✓ | — |
| Create | ✓ | ✓ | — | — | ✓ | — |
| Update | ✓ | ✓ | — | — | ✓ | — |
| Delete | ✓ | — | — | — | — | — |

#### `production_orders`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | — | — | ✓ | — |
| Create | ✓ | ✓ | — | — | ✓ | — |
| Update | ✓ | ✓ | — | — | ✓ | — |
| Delete | ✓ | — | — | — | — | — |

Notes: Production Supervisors manage the full lifecycle of production orders.

---

### Sales Collections

#### `quotations`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | — | — | — | ✓ |
| Create | ✓ | — | — | — | — | ✓ |
| Update | ✓ | — | — | — | — | ✓ |
| Delete | ✓ | — | — | — | — | — |

#### `sales_orders`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | — | — | — | ✓ |
| Create | ✓ | — | — | — | — | ✓ |
| Update | ✓ | ✓ | — | — | — | ✓ |
| Delete | ✓ | — | — | — | — | — |

Notes: Only Admin and Factory Manager can approve sales orders (status to 'approved').

#### `deliveries`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | — | — | ✓ |
| Create | ✓ | ✓ | ✓ | — | — | ✓ |
| Update | ✓ | ✓ | ✓ | — | — | ✓ |
| Delete | ✓ | — | — | — | — | — |

---

## Admin / identity hardening (2026-09-25 tranche)

| Collection | Read | Create | Update | Delete |
|---|---|---|---|---|
| `production_stages` | `production:read` | `production:write` + pending-only start + inventory create metadata | `production:write` + a legal transition (or legal same-status edit) + affected-key whitelist + update metadata | denied |
| `roles` | `roles:read`, or the caller's own role document | `roles:write` | `roles:write`, `isSystem` immutable, a deactivated role grants nothing | denied |
| `role_permission_index` | any authenticated caller | `roles:write`, and only `roleId` + `permissions` + write stamps | `roles:write`, same shape | `roles:write` (deactivation) |
| `notifications` | owner, or a notification administrator (`users:read` AND `settings:write`) | `settings:write` | owner, `isRead`/`updatedAt` only | notification administrator |
| `document_counters` | document-number issuer | issuer, value == 1 | issuer, value == previous + 1 | denied |

Notes:

- **Production stages** are lifecycle records. Writes must name a legal
  transition (`pending -> in_progress -> completed | failed | skipped`),
  touch only the keys that transition may touch, and keep the audit metadata
  intact. Once a stage is `completed`, `failed` or `skipped` its actual
  times, quantities, downtime and lifecycle stamps are frozen; only notes
  and the quality verdict stay editable, so a closed stage can no longer be
  used to restate run history.
- **Roles**: reading the full permission catalogue is role administration.
  Every signed-in caller may still read the one role document its own token
  claim points at, which is what session resolution needs; `hasPerm()`
  reads role documents with `get()`, which is not subject to these rules, so
  authorization is unaffected. A deactivated role (`isActive: false`) resolves
  to an empty permission set in `hasPerm()` / `hasAnyPerm()` / `hasAllPerms()`,
  which is why deactivation — and not deletion, denied above — is the
  offboarding path. `isActive` absent means the document predates the flag and
  keeps granting its permissions. All three helpers now resolve that set through
  a single `get()` per check (they used to re-read the role document three times
  per call), which also lowers the document-access pressure on rules that combine
  two of them.
- **`role_permission_index`** exists because that restriction broke
  permission-targeted notification fanout: without `roles:read` a caller could
  not resolve any roleId to a permission set, so `notifyUsers({ permissions })`
  resolved to zero recipients and delivered to nobody. The projection gives
  every authenticated caller that one fact without reopening the catalogue, and
  it is written in the same transaction as the role document and its audit entry
  (`RolesService`), so the two cannot drift.
- **Notifications** are addressed to a single identity (the `userId` field
  holds the Firebase Auth uid). `settings:write` alone no longer opens every
  mailbox.
- **Document counters** are only readable and advanceable by a caller that
  can create a numbered business document; the value still can only start at
  1 and move forward by exactly 1.

---

## Server-side notification fanout (`POST /api/notifications/fanout`)

`role_permission_index` fixed the role -> permission half of permission-targeted
fanout. Recipient enumeration remained impossible in the browser: finding "who
holds `inventory:write`" means reading `users`, which the rules gate on
`users:read`, and writing the notification itself is gated on `settings:write`.
A sales rep, an inventory clerk, a procurement officer or a production
supervisor therefore resolved to zero recipients and delivered nothing.

The endpoint (handler `api/notifications/fanout.ts`, logic `api/lib/notifications.ts`)
resolves recipients and writes the notifications with the **Firebase Admin SDK**,
which bypasses `firestore.rules` by design and cannot be narrowed from the
client. **The endpoint's own authorization is therefore the control for this
write path** — the `notifications` create rule above still governs every
client-side write, and the Admin SDK path adds no route around it for an
unauthenticated or unauthorized caller because the handler refuses both first.

| Step | Rule |
|---|---|
| Method | `POST` only (405 otherwise) |
| Session | `verifyAuth` (401 with the real reason: missing header, expired token, unconfigured function) |
| Capability | the caller must be `owner`, or its role must grant a fanout capability: `settings:write`, any `*:write` permission, or one of `accounting:post`, `inventory:transfer`, `procurement:approve`, `production:approve`, `sales:approve`, `users:delete` (403 otherwise) |
| Role lookup | the caller's permission set is read from the `roles` catalogue by the token claim; an unassigned, missing or **deactivated** role grants nothing |
| Body | at most 64 KB (413); `title` <= 200, `message` <= 1000, `type` in `info \| warning \| success \| error`, `link` an internal route only (`/...`, no scheme, no `//`, no `..`), `relatedId` a short safe id, at most 20 `permissions`, at most 500 `userIds`, at most 500 `excludeUserIds` (400 otherwise) |
| Targeting | explicit `userIds` win when non-empty; otherwise every usable role granting **any** of the requested permissions |
| Recipients | `users` documents that are `isActive: true`, not soft-deleted and carry a `firebaseUid`; deactivated roles are skipped; results are de-duplicated and addressed by the Auth uid, never by the `users` document id |
| Writes | one `notifications` document per recipient (`isRead: false`, `createdAt`/`updatedAt` server timestamps, `createdBy` = the caller's uid), chunked at 400 per batch |
| Audit | `NOTIFICATION_FANOUT` in the same batch as the final chunk, carrying targeting mode, delivered count, permission count and type — never the title, the message or the recipient list |
| Response | `200 { delivered, targeting }` — a count only. The endpoint is deliberately not a uid -> role/permission oracle, so no uid, email, display name or role is ever returned |

**Residual risk, accepted deliberately.** The Admin SDK can put attacker-chosen
text into another user's in-app inbox, so the capability check is the whole
boundary: a read-only role cannot fan out at all, and a business role can only
write to an internal notification (relative link, no external URL). The
notification channel is a side channel, so the caller-facing failure mode is a
logged error plus a toast (`surfaceError` -> `ToastProvider`), never a thrown
error inside a committed business operation.

`notifyUsers` (client) still prefers explicit `userIds`, dedupes both targeting
lists, and falls back to the rules-gated `notificationService.send` **only** for
an explicit `userIds` list when the endpoint is unreachable (404/405/network, as
in a local dev server with no API). Permission targeting has no fallback: the
enumeration it needs is exactly what the rules refuse.

The `role_permission_index` projection is what lets a *client* resolve a role's
permission set without `roles:read`; the endpoint reads the `roles` catalogue
itself, so it is unaffected by a missing projection. Backfill any role that
predates the projection (or was written outside `RolesService`) with:

```
npx tsx scripts/backfill-role-permission-index.ts [--dry-run] [--project <id>]
```

---

## Document store endpoints (`/api/documents/*`)

`documents:read` / `documents:write` are necessary but not sufficient: the bytes
live in GitHub and are reachable through the Admin SDK, which no rule governs,
so the endpoints are the whole boundary. A document is addressed by
`<module>/<referenceType>/<referenceId>/<stamp>-<name>`, and the caller must
also be able to read the record the file is attached to — otherwise any
`documents:read` holder could download a quality report, a supplier contract
or a payroll-adjacent asset record by path.

| Step | Rule |
|---|---|
| Path | must match the store namespace exactly (`api/lib/document-path.ts`): `..`, extra segments, absolute paths and repo infrastructure files are rejected (400) |
| Reference resolution | `api/lib/document-access.ts` maps the reference type to the record it names (`product` -> `products`, `customer` -> `customers`, `supplier` -> `suppliers`, `inspection` -> `quality_inspections`, `order` -> `production_orders` or `sales_orders`) and, for an `order`, the lookup decides which one it is so the matching read permission is the one required. `referenceId: 'general'` is the "not linked to a record" sentinel the upload form submits |
| Fallback | when nothing is linked to a record, the module decides: `quality` -> `quality:read`, `production` -> `production:read`, `procurement` -> `procurement:read`, `sales` -> `sales:read`, `inventory` -> `inventory:read`. `general` and `master-data` add nothing, because master data has no single read permission and the reference type already names the entity |
| Unknown namespace | a module or reference type outside the map requires nothing beyond `documents:read`/`documents:write`, exactly as before. A stored path always carries the namespace it was written under, so a protected file cannot be reached by renaming it |
| `download` / `delete` | `documents:read` / `documents:write` **and** the resolved read permission(s) (403 with the required list, 401 for a session failure). A record that no longer exists does not block the read: the file may legitimately outlive its record |
| `upload` | the same permission pair, plus: a linked record must exist (404 `Referenced record not found`) — an attachment to a record that was never there, or was deleted, is rejected instead of silently filed |
| Failure mode | the reference lookup failing (unreachable Firestore) is a 500 `Failed to verify document access`, never a silent pass-through |
