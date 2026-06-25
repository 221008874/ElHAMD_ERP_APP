import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuthStore } from '../../stores/authStore';
import type { Permission } from '../../types/firebase/roles';

interface NavItem {
  label: string;
  to: string;
  icon: string;
  permission?: Permission;
  children?: { label: string; to: string }[];
}

const navItems: NavItem[] = [
  { label: 'Dashboard', to: '/dashboard', icon: 'layout-dashboard' },
  { label: 'Users', to: '/users', icon: 'users', permission: 'users:read' },
  { label: 'Categories', to: '/master-data/categories', icon: 'folder', permission: 'categories:read' },
  { label: 'Products', to: '/master-data/products', icon: 'package', permission: 'products:read' },
  { label: 'Suppliers', to: '/master-data/suppliers', icon: 'truck', permission: 'suppliers:read' },
  { label: 'Customers', to: '/master-data/customers', icon: 'users', permission: 'customers:read' },
  { label: 'Warehouses', to: '/master-data/warehouses', icon: 'building', permission: 'warehouses:read' },
  { label: 'Locations', to: '/master-data/locations', icon: 'map-pin', permission: 'locations:read' },
  { label: 'Documents', to: '/documents', icon: 'file-text', permission: 'documents:read' },
  {
    label: 'Inventory',
    to: '/inventory/dashboard',
    icon: 'archive',
    permission: 'inventory:read',
    children: [
      { label: 'Dashboard', to: '/inventory/dashboard' },
      { label: 'Stock Levels', to: '/inventory/stock-levels' },
      { label: 'Movements', to: '/inventory/movements' },
      { label: 'Transfers', to: '/inventory/transfers' },
      { label: 'Adjustments', to: '/inventory/adjustments' },
    ],
  },
  {
    label: 'Procurement',
    to: '/procurement/dashboard',
    icon: 'shopping-cart',
    permission: 'procurement:read',
    children: [
      { label: 'Dashboard', to: '/procurement/dashboard' },
      { label: 'Requisitions', to: '/procurement/requisitions' },
      { label: 'Purchase Orders', to: '/procurement/purchase-orders' },
      { label: 'Goods Receipts', to: '/procurement/goods-receipts' },
    ],
  },
  {
    label: 'Production',
    to: '/production/dashboard',
    icon: 'factory',
    permission: 'production:read',
    children: [
      { label: 'Dashboard', to: '/production/dashboard' },
      { label: 'BOMs', to: '/production/boms' },
      { label: 'Orders', to: '/production/orders' },
    ],
  },
  { label: 'Sales', to: '/sales', icon: 'receipt', permission: 'sales:read' },
  { label: 'Reports', to: '/reports', icon: 'bar-chart-3', permission: 'reports:read' },
  {
    label: 'Settings',
    to: '/settings/profile',
    icon: 'settings',
    children: [
      { label: 'Profile', to: '/settings/profile' },
      { label: 'Change Password', to: '/settings/password' },
    ],
  },
];

const iconMap: Record<string, string> = {
  'layout-dashboard': 'M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  'folder': 'M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2z',
  'package': 'M16.5 9.4l-9-5.19M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 002 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16zM3.27 6.96L12 12.01l8.73-5.05M12 22.08V12',
  'truck': 'M10 14h6V6h-6v8zm0 0L5 9m0 5h.01M17 19a2 2 0 100-4 2 2 0 000 4zm-8 0a2 2 0 100-4 2 2 0 000 4z',
  'users': 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z',
  'building': 'M3 21h18M3 7V3h18v4M3 21V7m0 14h6v-6h6v6h6V7M7 11h2v2H7zm4 0h2v2h-2zm4 0h2v2h-2z',
  'map-pin': 'M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0zM12 7a3 3 0 100 6 3 3 0 000-6z',
  'file-text': 'M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8',
  'archive': 'M21 8v10a2 2 0 01-2 2H5a2 2 0 01-2-2V8m18 0l-2-4H7L5 8m16 0H3M10 12h4',
  'shopping-cart': 'M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 100 4 2 2 0 000-4z',
  'factory': 'M2 22V4l6 4v4l6-4v4l6-4v12H2zM6 14h4v4H6z',
  'receipt': 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01',
  'bar-chart-3': 'M18 20V10M12 20V4M6 20v-6',
  'settings': 'M12 15a3 3 0 100-6 3 3 0 000 6zm0 0l.01 0M3.75 12.75l1.5-.25a8.7 8.7 0 00.36-1.5l-1.2-1a.75.75 0 01-.18-1.01l.77-1.33a.75.75 0 011.02-.28l1.2.6c.47-.28.97-.5 1.5-.65l.3-1.5a.75.75 0 01.74-.58h1.54a.75.75 0 01.74.58l.3 1.5c.53.15 1.03.37 1.5.65l1.2-.6a.75.75 0 011.02.28l.77 1.33a.75.75 0 01-.18 1.01l-1.2.99c.14.5.27 1 .36 1.5l1.5.25a.75.75 0 01.58.74v1.54a.75.75 0 01-.58.74l-1.5.25a8.7 8.7 0 01-.36 1.5l1.2 1a.75.75 0 01.18 1.01l-.77 1.33a.75.75 0 01-1.02.28l-1.2-.6c-.47.28-.97.5-1.5.65l-.3 1.5a.75.75 0 01-.74.58H8.83a.75.75 0 01-.74-.58l-.3-1.5a8.7 8.7 0 01-1.5-.65l-1.2.6a.75.75 0 01-1.02-.28l-.77-1.33a.75.75 0 01.18-1.01l1.2-.99c-.14-.5-.27-1-.36-1.5l-1.5-.25a.75.75 0 01-.58-.74v-1.54a.75.75 0 01.58-.74z',
  'chevron-down': 'M19 9l-7 7-7-7',
};

export function Sidebar() {
  const { user, hasPermission } = useAuthStore();
  const location = useLocation();
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>(
    () => ({
      ...(location.pathname.startsWith('/inventory') ? { Inventory: true } : {}),
      ...(location.pathname.startsWith('/procurement') ? { Procurement: true } : {}),
      ...(location.pathname.startsWith('/production') ? { Production: true } : {}),
      ...(location.pathname.startsWith('/settings') ? { Settings: true } : {}),
    }),
  );

  const toggleSection = (label: string) => {
    setExpandedSections((prev) => ({ ...prev, [label]: !prev[label] }));
  };

  const visibleItems = navItems.filter((item) => {
    if (!item.permission) return true;
    return hasPermission(item.permission);
  });

  return (
    <aside className="flex h-full w-64 flex-col border-r bg-sidebar">
      <div className="flex h-14 items-center border-b px-6">
        <span className="text-lg font-semibold tracking-tight">ELHAMD ERP</span>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto p-4">
        {visibleItems.map((item) => {
          if (item.children) {
            const isExpanded = expandedSections[item.label] ?? false;
            return (
              <div key={item.label}>
                <button
                  onClick={() => toggleSection(item.label)}
                  className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d={iconMap[item.icon]} />
                  </svg>
                  <span className="flex-1 text-left">{item.label}</span>
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`}>
                    <path d={iconMap['chevron-down']} />
                  </svg>
                </button>
                {isExpanded && (
                  <div className="ml-6 mt-1 space-y-1">
                    {item.children.map((child) => (
                      <NavLink
                        key={child.to}
                        to={child.to}
                        className={({ isActive }) =>
                          `flex items-center gap-3 rounded-md px-3 py-1.5 text-sm transition-colors ${
                            isActive
                              ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                              : 'text-sidebar-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground'
                          }`
                        }
                      >
                        {child.label}
                      </NavLink>
                    ))}
                  </div>
                )}
              </div>
            );
          }

          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                    : 'text-sidebar-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground'
                }`
              }
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d={iconMap[item.icon]} />
              </svg>
              {item.label}
            </NavLink>
          );
        })}
      </nav>

      {user && (
        <div className="border-t p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
              {user.displayName.charAt(0).toUpperCase()}
            </div>
            <div className="flex-1 truncate">
              <p className="text-sm font-medium">{user.displayName}</p>
              <p className="text-xs text-muted-foreground truncate">{user.email}</p>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
