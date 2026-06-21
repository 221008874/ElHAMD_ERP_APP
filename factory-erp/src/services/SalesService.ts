import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Customer, CustomerCreate, CustomerUpdate } from '../types/firebase/customers';
import type { Quotation, QuotationCreate, QuotationUpdate } from '../types/firebase/quotations';
import type { SalesOrder, SalesOrderCreate, SalesOrderUpdate } from '../types/firebase/sales_orders';
import type { Delivery, DeliveryCreate, DeliveryUpdate } from '../types/firebase/deliveries';

export class SalesService {
  readonly customers: BaseService<Customer>;
  readonly quotations: BaseService<Quotation>;
  readonly salesOrders: BaseService<SalesOrder>;
  readonly deliveries: BaseService<Delivery>;

  constructor() {
    this.customers = new BaseService<Customer>(COLLECTIONS.CUSTOMERS);
    this.quotations = new BaseService<Quotation>(COLLECTIONS.QUOTATIONS);
    this.salesOrders = new BaseService<SalesOrder>(COLLECTIONS.SALES_ORDERS);
    this.deliveries = new BaseService<Delivery>(COLLECTIONS.DELIVERIES);
  }

  async getCustomersByStatus(isActive: boolean): Promise<Customer[]> {
    return this.customers.query({
      constraints: [where('isActive', '==', isActive)],
    });
  }

  async getQuotationsByStatus(status: string): Promise<Quotation[]> {
    return this.quotations.query({
      constraints: [where('status', '==', status)],
    });
  }

  async getOrdersByStatus(status: string): Promise<SalesOrder[]> {
    return this.salesOrders.query({
      constraints: [where('status', '==', status)],
    });
  }

  async getOrdersByCustomer(customerId: string): Promise<SalesOrder[]> {
    return this.salesOrders.query({
      constraints: [where('customerId', '==', customerId)],
    });
  }

  async createQuotation(
    data: QuotationCreate,
    userId: string,
    userEmail: string,
  ): Promise<Quotation> {
    const quoteNumber = `QTE-${Date.now()}`;
    return this.quotations.createWithAudit(
      { ...data, quoteNumber, status: 'draft', createdBy: userId },
      userId,
      userEmail,
    );
  }

  async convertToOrder(
    quotationId: string,
    data: SalesOrderCreate,
    userId: string,
    userEmail: string,
  ): Promise<SalesOrder> {
    const soNumber = `SO-${Date.now()}`;
    const order = await this.salesOrders.createWithAudit(
      { ...data, soNumber, status: 'pending', orderedBy: userId },
      userId,
      userEmail,
    );

    await this.quotations.update(quotationId, { status: 'approved' } as QuotationUpdate);

    return order;
  }

  async createDelivery(
    data: DeliveryCreate,
    userId: string,
    userEmail: string,
  ): Promise<Delivery> {
    const deliveryNumber = `DEL-${Date.now()}`;
    return this.deliveries.createWithAudit(
      { ...data, deliveryNumber, status: 'pending' },
      userId,
      userEmail,
    );
  }

  async completeDelivery(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await this.deliveries.updateWithAudit(
      id,
      { status: 'completed' } as DeliveryUpdate,
      userId,
      userEmail,
    );
  }
}

export const salesService = new SalesService();
