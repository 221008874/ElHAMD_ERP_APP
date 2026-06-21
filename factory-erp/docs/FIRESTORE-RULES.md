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
| Delete | ✓ | — | — | — | — | — |

Notes: Non-admin users can only read/update their own profile. User creation is admin-only.

#### `roles`

| Operation | Admin | Factory Manager | Warehouse Manager | Procurement Officer | Production Supervisor | Sales Manager |
|-----------|-------|-----------------|-------------------|---------------------|----------------------|---------------|
| Read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create | ✓ | — | — | — | — | — |
| Update | ✓ | — | — | — | — | — |
| Delete | ✓ | — | — | — | — | — |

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
| Create | System-only (via NotificationService) | | | | | |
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
