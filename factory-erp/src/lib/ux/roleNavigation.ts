import type { Permission } from '../../types/firebase/roles';

export type RoleGroup = 'warehouse' | 'production' | 'finance' | 'sales' | 'procurement' | 'quality' | 'assets' | 'admin' | 'general';

export interface NavGroup {
  id: RoleGroup;
  label: string;
  icon: string;
  description: string;
  requiredPermissions: Permission[];
  routes: string[];
}

export const ROLE_NAV_GROUPS: NavGroup[] = [
  {
    id: 'warehouse',
    label: 'المستودعات',
    icon: 'archive',
    description: 'المخزون، النقل، الاستلام، الجرد',
    requiredPermissions: ['inventory:read'],
    routes: [
      '/inventory/dashboard',
      '/inventory/stock-levels',
      '/inventory/movements',
      '/inventory/transfers',
      '/inventory/lots',
      '/inventory/serial-numbers',
    ],
  },
  {
    id: 'production',
    label: 'الإنتاج',
    icon: 'factory',
    description: 'أوامر الإنتاج، BOM، التوجيه، MRP',
    requiredPermissions: ['production:read'],
    routes: [
      '/production/dashboard',
      '/production/orders',
      '/production/boms',
      '/production/routings',
      '/production/work-centers',
      '/production/mrp',
    ],
  },
  {
    id: 'finance',
    label: 'المحاسبة والمالية',
    icon: 'book-open',
    description: 'الفواتير، المدفوعات، القيود، التقارير',
    requiredPermissions: ['accounting:read'],
    routes: [
      '/accounting/chart-of-accounts',
      '/accounting/fiscal-periods',
      '/accounting/journal-entries',
      '/accounting/reports',
      '/accounting/payments',
      '/accounting/supplier-invoices',
      '/accounting/customer-invoices',
      '/accounting/credit-notes',
      '/accounting/fiscal-periods',
    ],
  },
  {
    id: 'sales',
    label: 'المبيعات والعملاء',
    icon: 'receipt',
    description: 'الأوامر، التوصيلات، الأسعار، العروض',
    requiredPermissions: ['sales:read'],
    routes: [
      '/sales/dashboard',
      '/sales/orders',
      '/sales/deliveries',
      '/sales/quotations',
      '/sales/price-lists',
    ],
  },
  {
    id: 'procurement',
    label: 'المشتريات والموردين',
    icon: 'shopping-cart',
    description: 'الأوامر، الاستلام، المرتجعات، الأسعار',
    requiredPermissions: ['procurement:read'],
    routes: [
      '/procurement/dashboard',
      '/procurement/purchase-orders',
      '/procurement/goods-receipts',
      '/procurement/requisitions',
    ],
  },
  {
    id: 'quality',
    label: 'الجودة',
    icon: 'shield',
    description: 'الفحوصات، NCR، CAPA',
    requiredPermissions: ['quality:read'],
    routes: [
      '/quality/dashboard',
      '/quality/inspections',
      '/quality/ncrs',
      '/quality/capas',
    ],
  },
  {
    id: 'assets',
    label: 'الأصول والصيانة',
    icon: 'wrench',
    description: 'الأصول، أوامر الصيانة، قطع الغيار',
    requiredPermissions: ['assets:read'],
    routes: [
      '/assets/dashboard',
      '/assets/list',
      '/assets/work-orders',
      '/assets/spare-parts',
      '/assets/depreciation',
    ],
  },
  {
    id: 'admin',
    label: 'الإدارة',
    icon: 'settings',
    description: 'المستخدمين، الأدوار، التدقيق، الإعدادات',
    requiredPermissions: ['users:read', 'roles:read', 'audit:read', 'settings:read'],
    routes: [
      '/users',
      '/roles',
      '/audit-logs',
      '/settings/general',
      '/documents',
    ],
  },
];

export function getUserRoleGroups(permissions: string[]): RoleGroup[] {
  return ROLE_NAV_GROUPS
    .filter((group) => group.requiredPermissions.some((p) => permissions.includes(p)))
    .map((g) => g.id);
}

export function getNavGroupsForPermissions(permissions: string[]): NavGroup[] {
  return ROLE_NAV_GROUPS.filter((group) =>
    group.requiredPermissions.some((p) => permissions.includes(p))
  );
}

export function getPrimaryRoleGroup(permissions: string[]): RoleGroup | null {
  const groups = getUserRoleGroups(permissions);
  if (groups.length === 0) return null;

  const priority: RoleGroup[] = ['warehouse', 'production', 'finance', 'sales', 'procurement', 'quality', 'assets', 'admin', 'general'];
  for (const p of priority) {
    if (groups.includes(p)) return p;
  }
  return groups[0] ?? null;
}