import type { Timestamps } from './common';

export type Permission =
  | 'users:read' | 'users:write' | 'users:delete'
  | 'roles:read' | 'roles:write'
  | 'products:read' | 'products:write' | 'products:delete'
  | 'categories:read' | 'categories:write'
  | 'suppliers:read' | 'suppliers:write' | 'suppliers:delete'
  | 'customers:read' | 'customers:write' | 'customers:delete'
  | 'warehouses:read' | 'warehouses:write'
  | 'locations:read' | 'locations:write'
  | 'inventory:read' | 'inventory:write' | 'inventory:transfer'
  | 'procurement:read' | 'procurement:write' | 'procurement:approve'
  | 'production:read' | 'production:write' | 'production:approve'
  | 'quality:read' | 'quality:write'
  | 'assets:read' | 'assets:write'
  | 'sales:read' | 'sales:write' | 'sales:approve'
  | 'accounting:read' | 'accounting:write' | 'accounting:post'
  | 'reports:read' | 'reports:export'
  | 'audit:read'
  | 'settings:read' | 'settings:write'
  | 'documents:read' | 'documents:write'
  | 'maintenance:read' | 'maintenance:write'
  | 'admin:read' | 'admin:write';

export const ALL_PERMISSIONS: Permission[] = [
  'users:read', 'users:write', 'users:delete',
  'roles:read', 'roles:write',
  'products:read', 'products:write', 'products:delete',
  'categories:read', 'categories:write',
  'suppliers:read', 'suppliers:write', 'suppliers:delete',
  'customers:read', 'customers:write', 'customers:delete',
  'warehouses:read', 'warehouses:write',
  'locations:read', 'locations:write',
  'inventory:read', 'inventory:write', 'inventory:transfer',
  'procurement:read', 'procurement:write', 'procurement:approve',
  'production:read', 'production:write', 'production:approve',
  'quality:read', 'quality:write',
  'assets:read', 'assets:write',
  'sales:read', 'sales:write', 'sales:approve',
  'accounting:read', 'accounting:write', 'accounting:post',
  'reports:read', 'reports:export',
  'audit:read',
  'settings:read', 'settings:write',
  'documents:read', 'documents:write',
  'maintenance:read', 'maintenance:write',
  'admin:read', 'admin:write',
];

export interface Role extends Timestamps {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  isSystem: boolean;
}
