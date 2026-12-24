import { useWarehouseList } from '../hooks/useWarehouses';
import { useSupplierList } from '../hooks/useSuppliers';
import { useCustomerList } from '../hooks/useCustomers';
import { useProductList } from '../hooks/useProducts';
import { useAccountingSettings } from '../hooks/useAccountingSettings';
import { useAuthStore } from '../stores/authStore';

export interface SmartDefaults {
  warehouseId?: string;
  supplierId?: string;
  customerId?: string;
  productId?: string;
  entryDate: Date;
  dueDate: Date;
  inventoryAccountId?: string;
  payablesAccountId?: string;
  receivablesAccountId?: string;
  revenueAccountId?: string;
  cogsAccountId?: string;
  vatReceivableAccountId?: string;
  vatPayableAccountId?: string;
  cashAccountId?: string;
  bankAccountId?: string;
}

/**
 * M9 — form defaults, not form data.
 *
 * This hook only ever reads the FIRST active row of each reference list (and
 * the single accounting-settings document). It used to ask for 200 warehouses
 * + 200 suppliers + 200 customers + 500 products on every create form — over a
 * thousand reads per form to pick one id, which is a meaningful slice of the
 * 50K/day Spark budget and was, for a user without the domain read
 * permission, a guaranteed permission-denied page. Each lookup is now a
 * single-document query (pageSize 1) and is skipped entirely unless the
 * account holds the matching `*:read` permission.
 */
export function useSmartDefaults(): SmartDefaults {
  const { hasPermission } = useAuthStore();
  const canReadWarehouses = hasPermission('warehouses:read');
  const canReadSuppliers = hasPermission('suppliers:read');
  const canReadCustomers = hasPermission('customers:read');
  const canReadProducts = hasPermission('products:read');

  const { data: warehousesData } = useWarehouseList({ pageSize: 1, enabled: canReadWarehouses });
  const { data: suppliersData } = useSupplierList({ pageSize: 1, enabled: canReadSuppliers });
  const { data: customersData } = useCustomerList({ pageSize: 1, enabled: canReadCustomers });
  const { data: productsData } = useProductList({ pageSize: 1, enabled: canReadProducts });
  const { data: settings } = useAccountingSettings();

  const warehouseId = warehousesData?.data?.[0]?.id;

  const supplierId = suppliersData?.data?.[0]?.id;

  const customerId = customersData?.data?.[0]?.id;

  const productId = productsData?.data?.[0]?.id;

  const entryDate = new Date();
  const dueDate = new Date();
  dueDate.setDate(dueDate.getDate() + 30);

  return {
    warehouseId,
    supplierId,
    customerId,
    productId,
    entryDate,
    dueDate,
    inventoryAccountId: settings?.defaultInventoryAccountId,
    payablesAccountId: settings?.defaultPayablesAccountId,
    receivablesAccountId: settings?.defaultReceivablesAccountId,
    revenueAccountId: settings?.defaultRevenueAccountId,
    cogsAccountId: settings?.defaultCostOfGoodsSoldAccountId,
    vatReceivableAccountId: settings?.defaultVatReceivableAccountId,
    vatPayableAccountId: settings?.defaultVatPayableAccountId,
    cashAccountId: settings?.defaultCashAccountId,
    bankAccountId: settings?.defaultBankAccountId,
  };
}

export function getSmartDefaultForPO(smart: SmartDefaults, purchaseOrderId?: string) {
  return {
    supplierId: purchaseOrderId ? undefined : smart.supplierId,
    warehouseId: smart.warehouseId,
    entryDate: smart.entryDate,
    expectedDelivery: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  };
}

export function getSmartDefaultForGR(smart: SmartDefaults, purchaseOrder?: { supplierId: string; warehouseId?: string }) {
  return {
    supplierId: purchaseOrder?.supplierId ?? smart.supplierId,
    warehouseId: purchaseOrder?.warehouseId ?? smart.warehouseId,
    receivedBy: 'current-user',
    entryDate: smart.entryDate,
  };
}

export function getSmartDefaultForSO(smart: SmartDefaults) {
  return {
    customerId: smart.customerId,
    warehouseId: smart.warehouseId,
    entryDate: smart.entryDate,
    deliveryDate: smart.dueDate,
  };
}

export function getSmartDefaultForDelivery(smart: SmartDefaults, salesOrder?: { customerId: string; warehouseId?: string }) {
  return {
    customerId: salesOrder?.customerId ?? smart.customerId,
    warehouseId: salesOrder?.warehouseId ?? smart.warehouseId,
    entryDate: smart.entryDate,
    carrier: '',
    trackingNumber: '',
  };
}

export function getSmartDefaultForInvoice(smart: SmartDefaults, sourceDocument?: { customerId?: string; supplierId?: string }) {
  return {
    customerId: sourceDocument?.customerId ?? smart.customerId,
    supplierId: sourceDocument?.supplierId ?? smart.supplierId,
    entryDate: smart.entryDate,
    dueDate: smart.dueDate,
  };
}

export function getSmartDefaultForPayment(smart: SmartDefaults, direction: 'payable' | 'receivable') {
  return {
    accountId: direction === 'payable' ? smart.bankAccountId : smart.cashAccountId,
    counterpartyAccountId: direction === 'payable' ? smart.payablesAccountId : smart.receivablesAccountId,
    entryDate: smart.entryDate,
    valueDate: smart.entryDate,
  };
}

export interface SmartDefaultLineItem {
  productId?: string;
  productCode?: string;
  productName?: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  totalPrice: number;
  taxAmount?: number;
  discountAmount?: number;
}

export interface SmartDefaultSourceItem {
  productId?: string;
  productCode?: string;
  productName?: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  totalPrice: number;
}

export function getSmartDefaultForGRFromPO(purchaseOrder: { id: string; supplierId: string; warehouseId?: string; items: SmartDefaultSourceItem[] }) {
  const today = new Date();
  return {
    purchaseOrderId: purchaseOrder.id,
    supplierId: purchaseOrder.supplierId,
    warehouseId: purchaseOrder.warehouseId,
    receivedBy: 'current-user',
    entryDate: today,
    items: purchaseOrder.items.map((item) => ({
      productId: item.productId,
      productCode: item.productCode,
      productName: item.productName,
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
    })),
  };
}

export function getSmartDefaultForDeliveryFromSO(salesOrder: { id: string; customerId: string; warehouseId?: string; items: SmartDefaultSourceItem[] }) {
  const today = new Date();
  return {
    salesOrderId: salesOrder.id,
    customerId: salesOrder.customerId,
    warehouseId: salesOrder.warehouseId,
    deliveredBy: 'current-user',
    entryDate: today,
    items: salesOrder.items.map((item) => ({
      productId: item.productId,
      productCode: item.productCode,
      productName: item.productName,
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
    })),
  };
}

export function getSmartDefaultForInvoiceFromGR(goodsReceipt: { id: string; supplierId: string; purchaseOrderId?: string; items: SmartDefaultSourceItem[] }) {
  const today = new Date();
  const dueDate = new Date(today);
  dueDate.setDate(dueDate.getDate() + 30);
  return {
    supplierId: goodsReceipt.supplierId,
    purchaseOrderId: goodsReceipt.purchaseOrderId,
    goodsReceiptIds: [goodsReceipt.id],
    entryDate: today,
    dueDate,
    items: goodsReceipt.items.map((item) => ({
      productId: item.productId,
      productCode: item.productCode,
      productName: item.productName,
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
      taxAmount: 0,
    })),
  };
}

export function getSmartDefaultForInvoiceFromDelivery(delivery: { id: string; customerId: string; salesOrderId?: string; items: SmartDefaultSourceItem[] }) {
  const today = new Date();
  const dueDate = new Date(today);
  dueDate.setDate(dueDate.getDate() + 30);
  return {
    customerId: delivery.customerId,
    deliveryId: delivery.id,
    salesOrderId: delivery.salesOrderId,
    entryDate: today,
    dueDate,
    items: delivery.items.map((item) => ({
      productId: item.productId,
      productCode: item.productCode,
      productName: item.productName,
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
      taxAmount: 0,
      discountAmount: 0,
    })),
  };
}