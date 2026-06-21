import { where, Timestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuditService } from './AuditService';
import { COLLECTIONS } from '../constants/collections';
import type { Customer } from '../types/firebase/customers';
import type { Quotation, QuotationCreate } from '../types/firebase/quotations';
import type { SalesOrder, SalesOrderCreate } from '../types/firebase/sales_orders';
import type { Delivery, DeliveryCreate } from '../types/firebase/deliveries';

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
    const result = await this.quotations.create({ ...data, validUntil: Timestamp.fromDate(data.validUntil), quoteNumber, status: 'draft', createdBy: userId });
    await AuditService.log({
      action: 'create',
      resource: COLLECTIONS.QUOTATIONS,
      resourceId: result.id,
      userId,
      userEmail,
      details: { data },
    });
    return result;
  }

  async convertToOrder(
    quotationId: string,
    data: SalesOrderCreate,
    userId: string,
    userEmail: string,
  ): Promise<SalesOrder> {
    const soNumber = `SO-${Date.now()}`;
    const order = await this.salesOrders.create({ ...data, deliveryDate: data.deliveryDate ? Timestamp.fromDate(data.deliveryDate) : undefined, soNumber, status: 'pending', orderedBy: userId });
    await AuditService.log({
      action: 'create',
      resource: COLLECTIONS.SALES_ORDERS,
      resourceId: order.id,
      userId,
      userEmail,
      details: { data },
    });

    await this.quotations.update(quotationId, { status: 'approved' });

    return order;
  }

  async createDelivery(
    data: DeliveryCreate,
    userId: string,
    userEmail: string,
  ): Promise<Delivery> {
    const deliveryNumber = `DEL-${Date.now()}`;
    const result = await this.deliveries.create({ ...data, deliveryNumber, status: 'pending' });
    await AuditService.log({
      action: 'create',
      resource: COLLECTIONS.DELIVERIES,
      resourceId: result.id,
      userId,
      userEmail,
      details: { data },
    });
    return result;
  }

  async completeDelivery(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await this.deliveries.update(id, { status: 'completed' });
    await AuditService.log({
      action: 'COMPLETED',
      resource: COLLECTIONS.DELIVERIES,
      resourceId: id,
      userId,
      userEmail,
      details: { deliveryId: id },
    });
  }
}

export const salesService = new SalesService();
