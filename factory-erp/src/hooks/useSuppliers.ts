import { makeEntityHooks } from './useEntityData';
import { suppliersService } from '../services/SuppliersService';
import type { Supplier } from '../types/firebase/suppliers';

export const { useList: useSupplierList, useById: useSupplier, useCreate: useCreateSupplier, useUpdate: useUpdateSupplier, useDelete: useDeleteSupplier } = makeEntityHooks<Supplier>(suppliersService, 'suppliers');
