import { create } from 'zustand';
import type { InventoryMovementType, TransferStatus } from '../types/firebase/common';

export interface MovementFilters {
  productId?: string;
  warehouseId?: string;
  movementType?: InventoryMovementType;
  fromDate?: Date;
  toDate?: Date;
}

interface InventoryUIState {
  selectedWarehouseId: string | null;
  selectedProductId: string | null;
  movementFilters: MovementFilters;
  transferFilterStatus: TransferStatus | null;
  dashboardDateRange: { from: Date | null; to: Date | null };

  setSelectedWarehouse: (id: string | null) => void;
  setSelectedProduct: (id: string | null) => void;
  setMovementFilters: (filters: MovementFilters) => void;
  setTransferFilterStatus: (status: TransferStatus | null) => void;
  setDashboardDateRange: (range: { from: Date | null; to: Date | null }) => void;
  resetMovementFilters: () => void;
}

export const useInventoryUIStore = create<InventoryUIState>((set) => ({
  selectedWarehouseId: null,
  selectedProductId: null,
  movementFilters: {},
  transferFilterStatus: null,
  dashboardDateRange: { from: null, to: null },

  setSelectedWarehouse: (id) => set({ selectedWarehouseId: id }),
  setSelectedProduct: (id) => set({ selectedProductId: id }),
  setMovementFilters: (filters) => set({ movementFilters: filters }),
  setTransferFilterStatus: (status) => set({ transferFilterStatus: status }),
  setDashboardDateRange: (range) => set({ dashboardDateRange: range }),
  resetMovementFilters: () => set({ movementFilters: {} }),
}));
