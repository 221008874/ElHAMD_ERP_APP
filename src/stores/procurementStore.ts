import { create } from 'zustand';
import type { Supplier } from '../types/firebase/suppliers';
import type { PurchaseRequisition } from '../types/firebase/purchase_requisitions';
import type { PurchaseOrder } from '../types/firebase/purchase_orders';
import type { GoodsReceipt } from '../types/firebase/goods_receipts';
import { procurementService } from '../services/ProcurementService';
import { toUserMessage } from '../lib/errorMessages';

interface ProcurementState {
  suppliers: Supplier[];
  requisitions: PurchaseRequisition[];
  purchaseOrders: PurchaseOrder[];
  goodsReceipts: GoodsReceipt[];
  isLoading: boolean;
  error: string | null;

  fetchSuppliers: () => Promise<void>;
  fetchRequisitions: () => Promise<void>;
  fetchPurchaseOrders: () => Promise<void>;
  fetchGoodsReceipts: () => Promise<void>;
  createRequisition: (
    data: Parameters<typeof procurementService.createRequisition>[0],
  ) => Promise<PurchaseRequisition>;
  approveRequisition: (id: string) => Promise<void>;
  createPurchaseOrder: (
    data: Parameters<typeof procurementService.createPurchaseOrder>[0],
  ) => Promise<PurchaseOrder>;
  createGoodsReceipt: (
    data: Parameters<typeof procurementService.createGoodsReceipt>[0],
  ) => Promise<GoodsReceipt>;
  setError: (error: string | null) => void;
}

export const useProcurementStore = create<ProcurementState>((set) => ({
  suppliers: [],
  requisitions: [],
  purchaseOrders: [],
  goodsReceipts: [],
  isLoading: false,
  error: null,

  fetchSuppliers: async () => {
    set({ isLoading: true, error: null });
    try {
      const suppliers = await procurementService.suppliers.getAll();
      set({ suppliers });
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر جلب بيانات الموردين.' }) });
    } finally {
      set({ isLoading: false });
    }
  },

  fetchRequisitions: async () => {
    set({ isLoading: true, error: null });
    try {
      const requisitions = await procurementService.requisitions.getAll();
      set({ requisitions });
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر جلب طلبات الشراء.' }) });
    } finally {
      set({ isLoading: false });
    }
  },

  fetchPurchaseOrders: async () => {
    set({ isLoading: true, error: null });
    try {
      const purchaseOrders = await procurementService.purchaseOrders.getAll();
      set({ purchaseOrders });
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر جلب أوامر الشراء.' }) });
    } finally {
      set({ isLoading: false });
    }
  },

  fetchGoodsReceipts: async () => {
    set({ isLoading: true, error: null });
    try {
      const goodsReceipts = await procurementService.goodsReceipts.getAll();
      set({ goodsReceipts });
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر جلب إيصالات الاستلام.' }) });
    } finally {
      set({ isLoading: false });
    }
  },

  createRequisition: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const req = await procurementService.createRequisition(data);
      set((state) => ({ requisitions: [...state.requisitions, req] }));
      return req;
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر إنشاء طلب شراء.' }) });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  approveRequisition: async (id) => {
    set({ error: null });
    try {
      await procurementService.approveRequisition(id);
      set((state) => ({
        requisitions: state.requisitions.map((r) =>
          r.id === id ? { ...r, status: 'approved' as const } : r
        ),
      }));
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر اعتماد طلب الشراء.' }) });
    }
  },

  createPurchaseOrder: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const po = await procurementService.createPurchaseOrder(data);
      set((state) => ({ purchaseOrders: [...state.purchaseOrders, po] }));
      return po;
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر إنشاء أمر شراء.' }) });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  createGoodsReceipt: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const gr = await procurementService.createGoodsReceipt(data);
      set((state) => ({ goodsReceipts: [...state.goodsReceipts, gr] }));
      return gr;
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر إنشاء إيصال استلام.' }) });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  setError: (error) => set({ error }),
}));
