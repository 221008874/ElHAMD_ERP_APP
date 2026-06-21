import { create } from 'zustand';
import type { Supplier } from '../types/firebase/suppliers';
import type { PurchaseRequisition } from '../types/firebase/purchase_requisitions';
import type { PurchaseOrder } from '../types/firebase/purchase_orders';
import type { GoodsReceipt } from '../types/firebase/goods_receipts';
import { procurementService } from '../services/ProcurementService';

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
    userId: string,
    userEmail: string,
  ) => Promise<PurchaseRequisition>;
  approveRequisition: (id: string, userId: string, userEmail: string) => Promise<void>;
  createPurchaseOrder: (
    data: Parameters<typeof procurementService.createPurchaseOrder>[0],
    userId: string,
    userEmail: string,
  ) => Promise<PurchaseOrder>;
  createGoodsReceipt: (
    data: Parameters<typeof procurementService.createGoodsReceipt>[0],
    userId: string,
    userEmail: string,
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
      set({ error: err instanceof Error ? err.message : 'Failed to fetch suppliers' });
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
      set({ error: err instanceof Error ? err.message : 'Failed to fetch requisitions' });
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
      set({ error: err instanceof Error ? err.message : 'Failed to fetch purchase orders' });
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
      set({ error: err instanceof Error ? err.message : 'Failed to fetch goods receipts' });
    } finally {
      set({ isLoading: false });
    }
  },

  createRequisition: async (data, userId, userEmail) => {
    set({ isLoading: true, error: null });
    try {
      const req = await procurementService.createRequisition(data, userId, userEmail);
      set((state) => ({ requisitions: [...state.requisitions, req] }));
      return req;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to create requisition' });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  approveRequisition: async (id, userId, userEmail) => {
    set({ error: null });
    try {
      await procurementService.approveRequisition(id, userId, userEmail);
      set((state) => ({
        requisitions: state.requisitions.map((r) =>
          r.id === id ? { ...r, status: 'approved' as const } : r
        ),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to approve requisition' });
    }
  },

  createPurchaseOrder: async (data, userId, userEmail) => {
    set({ isLoading: true, error: null });
    try {
      const po = await procurementService.createPurchaseOrder(data, userId, userEmail);
      set((state) => ({ purchaseOrders: [...state.purchaseOrders, po] }));
      return po;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to create purchase order' });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  createGoodsReceipt: async (data, userId, userEmail) => {
    set({ isLoading: true, error: null });
    try {
      const gr = await procurementService.createGoodsReceipt(data, userId, userEmail);
      set((state) => ({ goodsReceipts: [...state.goodsReceipts, gr] }));
      return gr;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to create goods receipt' });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  setError: (error) => set({ error }),
}));
