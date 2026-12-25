import { where, Timestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { InspectionPlan, InspectionPlanCreate } from '../types/firebase/inspection_plans';
import { documentNumberService } from './DocumentNumberService';
import { runBusinessBatch } from './TransactionContext';
import { doc } from 'firebase/firestore';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';

export class InspectionPlanService extends BaseService<InspectionPlan> {
  constructor() {
    super(COLLECTIONS.INSPECTION_PLANS);
  }

  async createPlan(data: InspectionPlanCreate, createdBy: string): Promise<InspectionPlan> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    if (!data.name?.trim()) throw new Error('Plan name is required');
    if (!data.checks || data.checks.length === 0) throw new Error('Plan must have at least one check');
    for (const c of data.checks) {
      if (!c.parameter?.trim()) throw new Error('Each check must have a parameter');
    }
    const samplingMethod = data.samplingMethod ?? 'full';
    const samplingValue = data.samplingValue ?? (samplingMethod === 'full' ? 100 : samplingMethod === 'percent' ? 10 : 1);
    if (samplingMethod === 'percent' && (samplingValue <= 0 || samplingValue > 100)) throw new Error('Sampling percent must be 1-100');
    if (samplingMethod === 'fixed' && !(samplingValue > 0)) throw new Error('Sampling fixed value must be positive');

    if (!data.productId) throw new Error('Product is required');
    const product = await new BaseService(COLLECTIONS.PRODUCTS).getById(data.productId);
    if (!product) throw new Error(`Product not found: ${data.productId}`);

    const planNumber = await documentNumberService.next('IP');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.INSPECTION_PLANS));
        const docData = {
          planNumber,
          name: data.name.trim(),
          productId: data.productId,
          productCode: data.productCode,
          productName: data.productName,
          inspectionType: data.inspectionType ?? 'incoming',
          checks: data.checks.map((c) => ({ required: true, ...c })),
          samplingMethod,
          samplingValue,
          isActive: true,
          createdBy,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as InspectionPlan;
      },
      audit: {
        action: 'INSPECTION_PLAN_CREATED',
        resource: COLLECTIONS.INSPECTION_PLANS,
        resourceId: (r) => r.id,
        metadata: { planNumber, name: data.name },
      },
    });
  }

  async getPlanForProduct(productId: string, inspectionType: string = 'incoming'): Promise<InspectionPlan | null> {
    const byProduct = await this.query({
      constraints: [where('productId', '==', productId), where('inspectionType', '==', inspectionType), where('isActive', '==', true)],
      limitCount: 1,
    });
    if (byProduct.length > 0) return byProduct[0]!;
    const defaults = await this.query({
      constraints: [where('inspectionType', '==', inspectionType), where('isActive', '==', true)],
      limitCount: 1,
    });
    return defaults.find((p) => !p.productId) ?? defaults[0] ?? null;
  }

  async setActive(id: string, isActive: boolean): Promise<void> {
    const plan = await this.getById(id);
    if (!plan) throw new Error('Inspection plan not found');
    await this.update(id, { isActive } as Partial<InspectionPlan> & Record<string, unknown>);
  }

  static sampledQuantity(plan: Pick<InspectionPlan, 'samplingMethod' | 'samplingValue'>, lotQuantity: number): number {
    if (plan.samplingMethod === 'full') return lotQuantity;
    if (plan.samplingMethod === 'fixed') return Math.min(plan.samplingValue, lotQuantity);
    // percent
    return Math.max(1, Math.ceil((lotQuantity * plan.samplingValue) / 100));
  }
}

export const inspectionPlanService = new InspectionPlanService();
