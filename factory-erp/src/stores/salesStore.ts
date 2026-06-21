import { create } from 'zustand';
import type { Customer } from '../types/firebase/customers';
import type { Quotation } from '../types/firebase/quotations';
import type { SalesOrder } from '../types/firebase/sales_orders';
import type { Delivery } from '../types/firebase/deliveries';
import { salesService } from '../services/SalesService';

interface SalesState {
  customers: Customer[];
  quotations: Quotation[];
  salesOrders: SalesOrder[];
  deliveries: Delivery[];
  isLoading: boolean;
  error: string | null;

  fetchCustomers: () => Promise<void>;
  fetchQuotations: () => Promise<void>;
  fetchSalesOrders: () => Promise<void>;
  fetchDeliveries: () => Promise<void>;
  createQuotation: (
    data: Parameters<typeof salesService.createQuotation>[0],
    userId: string,
    userEmail: string,
  ) => Promise<Quotation>;
  convertToOrder: (
    quotationId: string,
    data: Parameters<typeof salesService.convertToOrder>[1],
    userId: string,
    userEmail: string,
  ) => Promise<SalesOrder>;
  createDelivery: (
    data: Parameters<typeof salesService.createDelivery>[0],
    userId: string,
    userEmail: string,
  ) => Promise<Delivery>;
  completeDelivery: (id: string, userId: string, userEmail: string) => Promise<void>;
  setError: (error: string | null) => void;
}

export const useSalesStore = create<SalesState>((set) => ({
  customers: [],
  quotations: [],
  salesOrders: [],
  deliveries: [],
  isLoading: false,
  error: null,

  fetchCustomers: async () => {
    set({ isLoading: true, error: null });
    try {
      const customers = await salesService.customers.getAll();
      set({ customers });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to fetch customers' });
    } finally {
      set({ isLoading: false });
    }
  },

  fetchQuotations: async () => {
    set({ isLoading: true, error: null });
    try {
      const quotations = await salesService.quotations.getAll();
      set({ quotations });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to fetch quotations' });
    } finally {
      set({ isLoading: false });
    }
  },

  fetchSalesOrders: async () => {
    set({ isLoading: true, error: null });
    try {
      const salesOrders = await salesService.salesOrders.getAll();
      set({ salesOrders });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to fetch sales orders' });
    } finally {
      set({ isLoading: false });
    }
  },

  fetchDeliveries: async () => {
    set({ isLoading: true, error: null });
    try {
      const deliveries = await salesService.deliveries.getAll();
      set({ deliveries });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to fetch deliveries' });
    } finally {
      set({ isLoading: false });
    }
  },

  createQuotation: async (data, userId, userEmail) => {
    set({ isLoading: true, error: null });
    try {
      const quotation = await salesService.createQuotation(data, userId, userEmail);
      set((state) => ({ quotations: [...state.quotations, quotation] }));
      return quotation;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to create quotation' });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  convertToOrder: async (quotationId, data, userId, userEmail) => {
    set({ isLoading: true, error: null });
    try {
      const order = await salesService.convertToOrder(quotationId, data, userId, userEmail);
      set((state) => ({ salesOrders: [...state.salesOrders, order] }));
      return order;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to convert quotation to order' });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  createDelivery: async (data, userId, userEmail) => {
    set({ isLoading: true, error: null });
    try {
      const delivery = await salesService.createDelivery(data, userId, userEmail);
      set((state) => ({ deliveries: [...state.deliveries, delivery] }));
      return delivery;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to create delivery' });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  completeDelivery: async (id, userId, userEmail) => {
    set({ error: null });
    try {
      await salesService.completeDelivery(id, userId, userEmail);
      set((state) => ({
        deliveries: state.deliveries.map((d) =>
          d.id === id ? { ...d, status: 'completed' as const } : d
        ),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to complete delivery' });
    }
  },

  setError: (error) => set({ error }),
}));
