// Centralized permission strings for ELHAMD ERP
// This file serves as a single source of truth for permission keys used in AuthorizationService checks.

export const Permissions = {
  // Users and Roles
  USERS_READ: 'users:read' as const,
  USERS_WRITE: 'users:write' as const,
  USERS_DELETE: 'users:delete' as const,

  ROLES_READ: 'roles:read' as const,
  ROLES_WRITE: 'roles:write' as const,

  // Master Data
  PRODUCTS_READ: 'products:read' as const,
  PRODUCTS_WRITE: 'products:write' as const,
  PRODUCTS_DELETE: 'products:delete' as const,

  CATEGORIES_READ: 'categories:read' as const,
  CATEGORIES_WRITE: 'categories:write' as const,

  SUPPLIERS_READ: 'suppliers:read' as const,
  SUPPLIERS_WRITE: 'suppliers:write' as const,
  SUPPLIERS_DELETE: 'suppliers:delete' as const,

  CUSTOMERS_READ: 'customers:read' as const,
  CUSTOMERS_WRITE: 'customers:write' as const,
  CUSTOMERS_DELETE: 'customers:delete' as const,

  WAREHOUSES_READ: 'warehouses:read' as const,
  WAREHOUSES_WRITE: 'warehouses:write' as const,

  LOCATIONS_READ: 'locations:read' as const,
  LOCATIONS_WRITE: 'locations:write' as const,

  // Inventory
  INVENTORY_READ: 'inventory:read' as const,
  INVENTORY_WRITE: 'inventory:write' as const,
  INVENTORY_TRANSFER: 'inventory:transfer' as const,

  // Procurement
  PROCUREMENT_READ: 'procurement:read' as const,
  PROCUREMENT_WRITE: 'procurement:write' as const,
  PROCUREMENT_APPROVE: 'procurement:approve' as const,

  // Production
  PRODUCTION_READ: 'production:read' as const,
  PRODUCTION_WRITE: 'production:write' as const,
  PRODUCTION_APPROVE: 'production:approve' as const,

  // Quality
  QUALITY_READ: 'quality:read' as const,
  QUALITY_WRITE: 'quality:write' as const,

  // Assets/Maintenance
  ASSETS_READ: 'assets:read' as const,
  ASSETS_WRITE: 'assets:write' as const,
  MAINTENANCE_READ: 'maintenance:read' as const,
  MAINTENANCE_WRITE: 'maintenance:write' as const,

  // Sales
  SALES_READ: 'sales:read' as const,
  SALES_WRITE: 'sales:write' as const,
  SALES_APPROVE: 'sales:approve' as const,

  // Reports
  REPORTS_READ: 'reports:read' as const,
  REPORTS_EXPORT: 'reports:export' as const,

  // Audit
  AUDIT_READ: 'audit:read' as const,

  // Settings
  SETTINGS_READ: 'settings:read' as const,
  SETTINGS_WRITE: 'settings:write' as const,

  // Documents
  DOCUMENTS_READ: 'documents:read' as const,
  DOCUMENTS_WRITE: 'documents:write' as const,

  // Accounting
  ACCOUNTING_READ: 'accounting:read' as const,
  ACCOUNTING_WRITE: 'accounting:write' as const,
  ACCOUNTING_POST: 'accounting:post' as const,

  // HR / Payroll
  HR_READ: 'hr:read' as const,
  HR_WRITE: 'hr:write' as const,
  HR_APPROVE: 'hr:approve' as const,

  // Administration
  ADMIN_READ: 'admin:read' as const,
  ADMIN_WRITE: 'admin:write' as const,
} as const;

export type Permission = typeof Permissions[keyof typeof Permissions];

/**
 * The enforced permission list, derived from `Permissions` so the keys granted to
 * roles, the keys checked by `AuthorizationService` and the keys rendered by the
 * admin screens can never drift apart. `types/firebase/roles` re-exports this
 * type and `ALL_PERMISSIONS` for the role document model.
 */
export const ALL_PERMISSIONS: Permission[] = Object.values(Permissions);