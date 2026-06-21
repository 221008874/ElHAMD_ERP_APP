import { makeEntityHooks } from './useEntityData';
import { customersService } from '../services/CustomersService';
import type { Customer } from '../types/firebase/customers';

export const { useList: useCustomerList, useById: useCustomer, useCreate: useCreateCustomer, useUpdate: useUpdateCustomer, useDelete: useDeleteCustomer } = makeEntityHooks<Customer>(customersService, 'customers');
