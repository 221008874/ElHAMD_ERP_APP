import type { Permission } from '../types/firebase/roles';

/**
 * "Create X" destinations, shared by the floating quick-create menu and the
 * command palette.
 *
 * Each entry navigates to a list page with `?create=1`, which `PageTemplate`
 * consumes by opening that page's create dialog. Keeping one list means the
 * palette can never offer a create action the FAB does not (or vice versa),
 * and a permission added to one is automatically enforced by both.
 */
export interface QuickAction {
  labelKey: string;
  to: string;
  permission?: Permission;
  icon: string;
}

export const QUICK_ACTIONS: QuickAction[] = [
  { labelKey: 'quickCreate.newProduct', to: '/master-data/products?create=1', permission: 'products:write', icon: 'package' },
  { labelKey: 'quickCreate.newCategory', to: '/master-data/categories?create=1', permission: 'categories:write', icon: 'folder' },
  { labelKey: 'quickCreate.newSupplier', to: '/master-data/suppliers?create=1', permission: 'suppliers:write', icon: 'truck' },
  { labelKey: 'quickCreate.newCustomer', to: '/master-data/customers?create=1', permission: 'customers:write', icon: 'users' },
  { labelKey: 'quickCreate.newWarehouse', to: '/master-data/warehouses?create=1', permission: 'warehouses:write', icon: 'building' },
  { labelKey: 'quickCreate.newLocation', to: '/master-data/locations?create=1', permission: 'locations:write', icon: 'map-pin' },
  { labelKey: 'quickCreate.newTransfer', to: '/inventory/transfers?create=1', permission: 'inventory:transfer', icon: 'archive' },
  { labelKey: 'quickCreate.newRequisition', to: '/procurement/requisitions?create=1', permission: 'procurement:write', icon: 'shopping-cart' },
  { labelKey: 'quickCreate.newPurchaseOrder', to: '/procurement/purchase-orders?create=1', permission: 'procurement:write', icon: 'shopping-cart' },
  { labelKey: 'quickCreate.newGoodsReceipt', to: '/procurement/goods-receipts?create=1', permission: 'procurement:write', icon: 'shopping-cart' },
  { labelKey: 'quickCreate.newBom', to: '/production/boms?create=1', permission: 'production:write', icon: 'factory' },
  { labelKey: 'quickCreate.newProductionOrder', to: '/production/orders?create=1', permission: 'production:write', icon: 'factory' },
  { labelKey: 'quickCreate.newSalesOrder', to: '/sales/orders', permission: 'sales:write', icon: 'shopping-cart' },
  { labelKey: 'quickCreate.newDelivery', to: '/sales/deliveries', permission: 'sales:write', icon: 'truck' },
  { labelKey: 'quickCreate.newQuotation', to: '/sales/quotations?create=1', permission: 'sales:write', icon: 'receipt' },
  { labelKey: 'quickCreate.newInspection', to: '/quality/inspections?create=1', permission: 'quality:write', icon: 'shield' },
  { labelKey: 'quickCreate.newNcr', to: '/quality/ncrs?create=1', permission: 'quality:write', icon: 'shield' },
  { labelKey: 'quickCreate.newCapa', to: '/quality/capas?create=1', permission: 'quality:write', icon: 'shield' },
  { labelKey: 'quickCreate.newAsset', to: '/assets/list?create=1', permission: 'assets:write', icon: 'wrench' },
  { labelKey: 'quickCreate.newWorkOrder', to: '/assets/work-orders?create=1', permission: 'assets:write', icon: 'wrench' },
  { labelKey: 'quickCreate.newSparePart', to: '/assets/spare-parts?create=1', permission: 'assets:write', icon: 'wrench' },
  { labelKey: 'quickCreate.newDocument', to: '/documents?create=1', permission: 'documents:write', icon: 'file-text' },
  { labelKey: 'quickCreate.newUser', to: '/users?create=1', permission: 'users:write', icon: 'users' },
  { labelKey: 'quickCreate.newRole', to: '/roles?create=1', permission: 'roles:write', icon: 'settings' },
];
