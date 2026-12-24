import { makeEntityHooks } from './useEntityData';
import { productsService } from '../services/ProductsService';
import type { Product } from '../types/firebase/products';

export const { useList: useProductList, useById: useProduct, useCreate: useCreateProduct, useUpdate: useUpdateProduct, useDelete: useDeleteProduct, useSetActive: useSetProductActive } = makeEntityHooks<Product>(productsService, 'products');
