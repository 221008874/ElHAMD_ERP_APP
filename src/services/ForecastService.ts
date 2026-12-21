import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { DemandForecast, DemandForecastCreate } from '../types/firebase/mrp';
import { Timestamp } from 'firebase/firestore';

export class ForecastService extends BaseService<DemandForecast> {
  constructor() {
    super(COLLECTIONS.DEMAND_FORECASTS);
  }

  async createForecast(data: DemandForecastCreate, createdBy: string): Promise<DemandForecast> {
    if (!data.productId) throw new Error('Forecast product is required');
    if (!(data.quantity > 0)) throw new Error('Forecast quantity must be positive');
    return this.create({
      ...data,
      requiredByDate: data.requiredByDate ? Timestamp.fromDate(data.requiredByDate) : undefined,
      isActive: true,
      createdBy,
    } as Partial<DemandForecast> & Record<string, unknown>);
  }

  async listActive(): Promise<DemandForecast[]> {
    return this.query({
      constraints: [where('isActive', '==', true)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });
  }

  async deactivate(id: string): Promise<void> {
    const forecast = await this.getById(id);
    if (!forecast) throw new Error('Forecast not found');
    await this.update(id, { isActive: false } as Partial<DemandForecast> & Record<string, unknown>);
  }
}

export const forecastService = new ForecastService();
