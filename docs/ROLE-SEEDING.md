# Role Seeding Strategy

> **SUPERSEDED - do not follow this document for role creation.**
>
> The role ids below (`admin`, `factory_manager`, `warehouse_manager`,
> `procurement_officer`, `production_supervisor`, `sales_manager`) **do not
> exist** in this codebase. Copying them would create role documents no user can
> ever be assigned, and it omits `viewer-role` entirely. It also predates the
> HR tranche, so it grants nothing under `hr:*`.
>
> Authoritative sources, in order:
> 1. `firestore-seed/role-seed.json` - the seven real seeded roles:
>    `admin-role`, `manager-role`, `viewer-role`, `inventory-clerk-role`,
>    `procurement-officer-role`, `production-supervisor-role`, `sales-rep-role`.
> 2. `src/constants/permissions.ts` - the enforced vocabulary (53 permissions).
> 3. `docs/permission-matrix.md` - permission to Firestore-operation mapping.
>
> Note that `owner` is deliberately **not** a seeded role: it is a bypass on the
> `roleId` custom claim, created by `scripts/bootstrap-owner.ts`, and it can
> never be assigned to a user.

## Roles

### 1. Admin

Full system access. No restrictions.

| Module | Permissions |
|--------|-------------|
| Users | read, write, delete |
| Roles | read, write |
| Products | read, write, delete |
| Categories | read, write |
| Suppliers | read, write, delete |
| Customers | read, write, delete |
| Warehouses | read, write |
| Inventory | read, write, transfer |
| Procurement | read, write, approve |
| Production | read, write, approve |
| Sales | read, write, approve |
| Reports | read, export |
| Audit | read |
| Settings | read, write |

### 2. Factory Manager

Full operational access. Cannot manage users, roles, or system settings.

| Module | Permissions |
|--------|-------------|
| Products | read, write, delete |
| Categories | read, write |
| Suppliers | read, write |
| Customers | read, write |
| Warehouses | read, write |
| Inventory | read, write, transfer |
| Procurement | read, write, approve |
| Production | read, write, approve |
| Sales | read |
| Reports | read, export |
| Audit | read |

**Restrictions:** No users, roles, or settings management. Cannot delete suppliers or customers.

### 3. Warehouse Manager

Inventory and warehouse focused. No financial or production control.

| Module | Permissions |
|--------|-------------|
| Products | read |
| Categories | read |
| Suppliers | read |
| Warehouses | read, write |
| Inventory | read, write, transfer |
| Procurement | read |
| Production | read |
| Sales | read |
| Reports | read |

**Restrictions:** Read-only on products, procurement, production, sales. Cannot manage users, roles, settings, or customers.

### 4. Procurement Officer

Purchasing and supplier focused.

| Module | Permissions |
|--------|-------------|
| Products | read |
| Categories | read |
| Suppliers | read, write |
| Inventory | read |
| Procurement | read, write |
| Reports | read |

**Restrictions:** Cannot approve procurement. No production, sales, inventory transfer, or customer access. No user/role/settings management.

### 5. Production Supervisor

Manufacturing and BOM focused.

| Module | Permissions |
|--------|-------------|
| Products | read, write |
| Categories | read |
| Inventory | read |
| Procurement | read |
| Production | read, write |
| Sales | read |
| Reports | read |

**Restrictions:** Cannot approve production orders. No supplier, customer, or warehouse management. No procurement approval. No user/role/settings.

### 6. Sales Manager

Customer and sales order focused.

| Module | Permissions |
|--------|-------------|
| Products | read |
| Categories | read |
| Customers | read, write |
| Inventory | read |
| Production | read |
| Sales | read, write |
| Reports | read, export |

**Restrictions:** Cannot approve sales orders. No supplier or warehouse management. No procurement or production approval. No user/role/settings.

---

## Seed Data Format

```json
// Firestore collection: roles
[
  {
    "name": "Admin",
    "description": "Full system access",
    "permissions": [
      "users:read", "users:write", "users:delete",
      "roles:read", "roles:write",
      "products:read", "products:write", "products:delete",
      "categories:read", "categories:write",
      "suppliers:read", "suppliers:write", "suppliers:delete",
      "customers:read", "customers:write", "customers:delete",
      "warehouses:read", "warehouses:write",
      "inventory:read", "inventory:write", "inventory:transfer",
      "procurement:read", "procurement:write", "procurement:approve",
      "production:read", "production:write", "production:approve",
      "sales:read", "sales:write", "sales:approve",
      "reports:read", "reports:export",
      "audit:read",
      "settings:read", "settings:write"
    ],
    "isSystem": true
  },
  {
    "name": "Factory Manager",
    "description": "Full operational access",
    "permissions": [
      "products:read", "products:write", "products:delete",
      "categories:read", "categories:write",
      "suppliers:read", "suppliers:write",
      "customers:read", "customers:write",
      "warehouses:read", "warehouses:write",
      "inventory:read", "inventory:write", "inventory:transfer",
      "procurement:read", "procurement:write", "procurement:approve",
      "production:read", "production:write", "production:approve",
      "sales:read",
      "reports:read", "reports:export",
      "audit:read"
    ],
    "isSystem": true
  },
  {
    "name": "Warehouse Manager",
    "description": "Inventory and warehouse operations",
    "permissions": [
      "products:read",
      "categories:read",
      "suppliers:read",
      "warehouses:read", "warehouses:write",
      "inventory:read", "inventory:write", "inventory:transfer",
      "procurement:read",
      "production:read",
      "sales:read",
      "reports:read"
    ],
    "isSystem": true
  },
  {
    "name": "Procurement Officer",
    "description": "Purchasing and supplier management",
    "permissions": [
      "products:read",
      "categories:read",
      "suppliers:read", "suppliers:write",
      "inventory:read",
      "procurement:read", "procurement:write",
      "reports:read"
    ],
    "isSystem": true
  },
  {
    "name": "Production Supervisor",
    "description": "Manufacturing and BOM management",
    "permissions": [
      "products:read", "products:write",
      "categories:read",
      "inventory:read",
      "procurement:read",
      "production:read", "production:write",
      "sales:read",
      "reports:read"
    ],
    "isSystem": true
  },
  {
    "name": "Sales Manager",
    "description": "Customer and sales order management",
    "permissions": [
      "products:read",
      "categories:read",
      "customers:read", "customers:write",
      "inventory:read",
      "production:read",
      "sales:read", "sales:write",
      "reports:read", "reports:export"
    ],
    "isSystem": true
  }
]
```

## Implementation Strategy

### Firestore Console (Development)

1. Navigate to Firestore > roles collection
2. Add each role document with the document ID matching the role name (e.g., `admin`, `factory_manager`)
3. Set user `roleId` fields to the corresponding role document ID

### Seed Script (Future)

Create `scripts/seed-roles.ts`:

```typescript
import { db } from '../src/lib/firebase';
import { doc, setDoc, Timestamp } from 'firebase/firestore';

const roles = [ /* array from seed data above */ ];
const roleIds = ['admin', 'factory_manager', 'warehouse_manager', 'procurement_officer', 'production_supervisor', 'sales_manager'];

async function seedRoles() {
  for (let i = 0; i < roles.length; i++) {
    await setDoc(doc(db, 'roles', roleIds[i]), {
      ...roles[i],
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
  }
  console.log(`Seeded ${roles.length} roles`);
}
```
