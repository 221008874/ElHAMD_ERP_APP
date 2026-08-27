// Centralized permission strings for ELHAMD ERP
// This file serves as a single source of truth for permission keys used in AuthorizationService checks.

export const Permissions = {
  // Users and Roles
  USERS_READ: 'users:read',
  USERS_WRITE: 'users:write',
  USERS_DELETE: 'users:delete',

  ROLES_READ: 'roles:read',
  ROLES_WRITE: 'roles:write',

  // Master Data
  PRODUCTS_READ: 'products:read',
  PRODUCTS_WRITE: 'products:write',
  PRODUCTS_DELETE: 'products:delete',

  CATEGORIES_READ: 'categories:read',
  CATEGORIES_WRITE: 'categories:write',

  SUPPLIERS_READ: 'suppliers:read',
  SUPPLIERS_WRITE: 'suppliers:write',
  SUPPLIERS_DELETE: 'suppliers:delete',

  CUSTOMERS_READ: 'customers:read',
  CUSTOMERS_WRITE: 'customers:write',
  CUSTOMERS_DELETE: 'customers:delete',

  WAREHOUSES_READ: 'warehouses:read',
  WAREHOUSES_WRITE: 'warehouses:write',

  LOCATIONS_READ: 'locations:read',
  LOCATIONS_WRITE: 'locations:write',

  // Inventory
  INVENTORY_READ: 'inventory:read',
  INVENTORY_WRITE: 'inventory:write',
  INVENTORY_TRANSFER: 'inventory:transfer',

  // Procurement
  PROCUREMENT_READ: 'procurement:read',
  PROCUREMENT_WRITE: 'procurement:write',
  PROCUREMENT_APPROVE: 'procurement:approve',

  // Production
  PRODUCTION_READ: 'production:read',
  PRODUCTION_WRITE: 'production:write',
  PRODUCTION_APPROVE: 'production:approve',

  // Quality
  QUALITY_READ: 'quality:read',
  QUALITY_WRITE: 'quality:write',

  // Assets/Maintenance
  ASSETS_READ: 'assets:read',
  ASSETS_WRITE: 'assets:write',

  // Sales
  SALES_READ: 'sales:read',
  SALES_WRITE: 'sales:write',
  SALES_APPROVE: 'sales:approve',

  // Reports
  REPORTS_READ: 'reports:read',
  REPORTS_EXPORT: 'reports:export',

  // Audit
  AUDIT_READ: 'audit:read',

  // Settings
  SETTINGS_READ: 'settings:read',
  SETTINGS_WRITE: 'settings:write',

  // Documents
  DOCUMENTS_READ: 'documents:read',
  DOCUMENTS_WRITE: 'documents:write',
};