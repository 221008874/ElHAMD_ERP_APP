import { BaseEntityService } from './BaseEntityService';
import { COLLECTIONS } from '../constants/collections';
import type { Customer } from '../types/firebase/customers';

export class CustomersService extends BaseEntityService<Customer> {
  private static instance: CustomersService;

  private constructor() {
    super(COLLECTIONS.CUSTOMERS);
  }

  static getInstance(): CustomersService {
    if (!CustomersService.instance) {
      CustomersService.instance = new CustomersService();
    }
    return CustomersService.instance;
  }
}

export const customersService = CustomersService.getInstance();
