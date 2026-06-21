import { create } from 'zustand';
import type { Bom } from '../types/firebase/boms';
import type { ProductionOrder } from '../types/firebase/production_orders';
import { productionService } from '../services/ProductionService';

interface ProductionState {
  boms: Bom[];
  productionOrders: ProductionOrder[];
  isLoading: boolean;
  error: string | null;

  fetchBoms: () => Promise<void>;
  fetchProductionOrders: () => Promise<void>;
  createBom: (
    data: Parameters<typeof productionService.createBom>[0],
    userId: string,
    userEmail: string,
  ) => Promise<Bom>;
  createProductionOrder: (
    data: Parameters<typeof productionService.createProductionOrder>[0],
    userId: string,
    userEmail: string,
  ) => Promise<ProductionOrder>;
  startProduction: (id: string, userId: string, userEmail: string) => Promise<void>;
  completeProduction: (id: string, producedQuantity: number, warehouseId: string, userId: string, userEmail: string) => Promise<void>;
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
      set({ error: err instanceof Error ? err.message : 'Failed to fetch BOMs' });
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
      set({ error: err instanceof Error ? err.message : 'Failed to fetch production orders' });
    } finally {
      set({ isLoading: false });
    }
  },

  createBom: async (data, userId, userEmail) => {
    set({ isLoading: true, error: null });
    try {
      const bom = await productionService.createBom(data, userId, userEmail);
      set((state) => ({ boms: [...state.boms, bom] }));
      return bom;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to create BOM' });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  createProductionOrder: async (data, userId, userEmail) => {
    set({ isLoading: true, error: null });
    try {
      const order = await productionService.createProductionOrder(data, userId, userEmail);
      set((state) => ({ productionOrders: [...state.productionOrders, order] }));
      return order;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to create production order' });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  startProduction: async (id, userId, userEmail) => {
    set({ error: null });
    try {
      await productionService.startProduction(id, userId, userEmail);
      set((state) => ({
        productionOrders: state.productionOrders.map((o) =>
          o.id === id ? { ...o, status: 'processing' as const } : o
        ),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to start production' });
    }
  },

  completeProduction: async (id, producedQuantity, warehouseId, userId, userEmail) => {
    set({ error: null });
    try {
      await productionService.completeProduction(id, producedQuantity, warehouseId, userId, userEmail);
      set((state) => ({
        productionOrders: state.productionOrders.map((o) =>
          o.id === id ? { ...o, status: 'completed' as const, producedQuantity } : o
        ),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to complete production' });
    }
  },

  setError: (error) => set({ error }),
}));
