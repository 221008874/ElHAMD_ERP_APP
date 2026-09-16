import { useQuery } from '@tanstack/react-query';
import { customersService } from '../services/CustomersService';
import { suppliersService } from '../services/SuppliersService';
import { warehousesService } from '../services/WarehousesService';
import { productsService } from '../services/ProductsService';

function buildNameMap<T extends { id: string; name: string }>(items: T[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const item of items) {
    map.set(item.id, item.name);
  }
  return map;
}

export function useCustomersMap(): Map<string, string> {
  const { data } = useQuery({
    queryKey: ['customers', 'all', 'map'],
    queryFn: () => customersService.getAllActive(),
    staleTime: 5 * 60 * 1000,
  });
  return data ? buildNameMap(data) : new Map();
}

export function useSuppliersMap(): Map<string, string> {
  const { data } = useQuery({
    queryKey: ['suppliers', 'all', 'map'],
    queryFn: () => suppliersService.getAllActive(),
    staleTime: 5 * 60 * 1000,
  });
  return data ? buildNameMap(data) : new Map();
}

export interface WarehouseRef {
  name: string;
  code: string;
}

/**
 * ID-keyed warehouse references (name + code, no other fields).
 * The internal ID stays the map key / option value and is never rendered;
 * selectors show the human-readable name disambiguated by code.
 */
export function useWarehousesMap(): Map<string, WarehouseRef> {
  const { data } = useQuery({
    queryKey: ['warehouses', 'all', 'map'],
    queryFn: () => warehousesService.getAllActive(),
    staleTime: 5 * 60 * 1000,
  });
  const map = new Map<string, WarehouseRef>();
  for (const w of data ?? []) {
    map.set(w.id, { name: w.name, code: w.code });
  }
  return map;
}

export function useProductsMap(): Map<string, string> {
  const { data } = useQuery({
    queryKey: ['products', 'all', 'map'],
    queryFn: () => productsService.getAllActive(),
    staleTime: 5 * 60 * 1000,
  });
  return data ? buildNameMap(data) : new Map();
}

export function useReferenceData() {
  const customersMap = useCustomersMap();
  const suppliersMap = useSuppliersMap();
  const warehousesMap = useWarehousesMap();
  const productsMap = useProductsMap();

  return {
    customersMap,
    suppliersMap,
    warehousesMap,
    productsMap,
    customerName: (id: string) => customersMap.get(id) ?? id,
    supplierName: (id: string) => suppliersMap.get(id) ?? id,
    warehouseName: (id: string) => warehousesMap.get(id)?.name ?? id,
    productName: (id: string) => productsMap.get(id) ?? id,
  };
}