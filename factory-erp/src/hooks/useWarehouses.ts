import { makeEntityHooks } from './useEntityData';
import { warehousesService } from '../services/WarehousesService';
import type { Warehouse } from '../types/firebase/warehouses';

export const { useList: useWarehouseList, useById: useWarehouse, useCreate: useCreateWarehouse, useUpdate: useUpdateWarehouse, useDelete: useDeleteWarehouse, useSetActive: useSetWarehouseActive } = makeEntityHooks<Warehouse>(warehousesService, 'warehouses');
