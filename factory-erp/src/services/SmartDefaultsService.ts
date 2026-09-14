import { useWarehouseList } from '../hooks/useWarehouses';
import { useSupplierList } from '../hooks/useSuppliers';
import { useCustomerList } from '../hooks/useCustomers';
import { useProductList } from '../hooks/useProducts';
import { useAccountingSettings } from '../hooks/useAccountingSettings';
import { useMemo } from 'react';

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

export function useSmartDefaults(): SmartDefaults {
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });
  const { data: suppliersData } = useSupplierList({ pageSize: 200 });
  const { data: customersData } = useCustomerList({ pageSize: 200 });
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: settings } = useAccountingSettings();

  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const thirtyDaysLater = new Date(today);
  thirtyDaysLater.setDate(thirtyDaysLater.getDate() + 30);

  const warehouseId = useMemo(() => {
    if (warehousesData?.data?.[0]?.id) return warehousesData.data[0].id;
    return undefined;
  }, [warehousesData?.data?.[0]?.id]);

  const supplierId = useMemo(() => {
    if (suppliersData?.data?.[0]?.id) return suppliersData.data[0].id;
    return undefined;
  }, [suppliersData?.data?.[0]?.id]);

  const customerId = useMemo(() => {
    if (customersData?.data?.[0]?.id) return customersData.data[0].id;
    return undefined;
  }, [customersData?.data?.[0]?.id]);

  const productId = useMemo(() => {
    if (productsData?.data?.[0]?.id) return productsData.data[0].id;
    return undefined;
  }, [productsData?.data?.[0]?.id]);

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

export function getSmartDefaultForGRFromPO(purchaseOrder: { id: string; supplierId: string; warehouseId?: string; items: any[] }) {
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

export function getSmartDefaultForDeliveryFromSO(salesOrder: { id: string; customerId: string; warehouseId?: string; items: any[] }) {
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

export function getSmartDefaultForInvoiceFromGR(goodsReceipt: { id: string; supplierId: string; purchaseOrderId?: string; items: any[] }) {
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

export function getSmartDefaultForInvoiceFromDelivery(delivery: { id: string; customerId: string; salesOrderId?: string; items: any[] }) {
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