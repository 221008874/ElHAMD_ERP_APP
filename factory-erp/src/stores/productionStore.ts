import { create } from 'zustand';
import type { Bom } from '../types/firebase/boms';
import type { ProductionOrder } from '../types/firebase/production_orders';
import { productionService } from '../services/ProductionService';
import { toUserMessage } from '../lib/errorMessages';

interface ProductionState {
  boms: Bom[];
  productionOrders: ProductionOrder[];
  isLoading: boolean;
  error: string | null;

  fetchBoms: () => Promise<void>;
  fetchProductionOrders: () => Promise<void>;
  createBom: (
    data: Parameters<typeof productionService.createBom>[0],
  ) => Promise<Bom>;
  createProductionOrder: (
    data: Parameters<typeof productionService.createProductionOrder>[0],
  ) => Promise<ProductionOrder>;
  startProduction: (id: string) => Promise<void>;
  completeProduction: (id: string, producedQuantity: number, warehouseId: string) => Promise<void>;
  setError: (error: string | null) => void;
}

export const useProductionStore = create<ProductionState>((set) => ({
  boms: [],
  productionOrders: [],
  isLoading: false,
  error: null,

  fetchBoms: async () => {
    set({ isLoading: true, error: null });
    try {
      const boms = await productionService.boms.getAll();
      set({ boms });
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر جلب قوائم تجميع المواد.' }) });
    } finally {
      set({ isLoading: false });
    }
  },

  fetchProductionOrders: async () => {
    set({ isLoading: true, error: null });
    try {
      const productionOrders = await productionService.productionOrders.getAll();
      set({ productionOrders });
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر جلب أوامر الإنتاج.' }) });
    } finally {
      set({ isLoading: false });
    }
  },

  createBom: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const bom = await productionService.createBom(data);
      set((state) => ({ boms: [...state.boms, bom] }));
      return bom;
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر إنشاء قائمة تجميع المواد.' }) });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  createProductionOrder: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const order = await productionService.createProductionOrder(data);
      set((state) => ({ productionOrders: [...state.productionOrders, order] }));
      return order;
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر إنشاء أمر إنتاج.' }) });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  startProduction: async (id) => {
    set({ error: null });
    try {
      await productionService.startProduction(id);
      set((state) => ({
        productionOrders: state.productionOrders.map((o) =>
          o.id === id ? { ...o, status: 'processing' as const } : o
        ),
      }));
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر بدء الإنتاج.' }) });
    }
  },

  completeProduction: async (id, producedQuantity, warehouseId) => {
    set({ error: null });
    try {
      await productionService.completeProduction(id, producedQuantity, warehouseId);
      set((state) => ({
        productionOrders: state.productionOrders.map((o) =>
          o.id === id ? { ...o, status: 'completed' as const, producedQuantity } : o
        ),
      }));
    } catch (err) {
      set({ error: toUserMessage(err, { fallback: 'تعذّر إكمال الإنتاج.' }) });
    }
  },

  setError: (error) => set({ error }),
}));
