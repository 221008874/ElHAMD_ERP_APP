/**
 * InspectionPlanService.
 *
 * Three things here are worth pinning:
 *   - the validation that runs before a plan is written (a plan with no check,
 *     or a sampling percent of 0 or 150, would silently inspect nothing or
 *     everything);
 *   - `getPlanForProduct`, whose fallback chain decides WHICH plan an incoming
 *     inspection uses -- product-specific first, then a default plan;
 *   - `sampledQuantity`, the sampling arithmetic, which is pure and is the only
 *     thing that decides how many units an inspector actually looks at.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('firebase/firestore', () => ({
  where: (field: string, _op: string, value: unknown) => ({ field, op: '==', value }),
  doc: (...parts: unknown[]) => ({ path: parts.join('/') }),
  getDoc: vi.fn(async () => ({ exists: () => false, id: 'p1', data: () => undefined })),
  Timestamp: { now: () => ({ __sentinel: 'now' }) },
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { requirePermission: vi.fn(async () => ({ userId: 'u1' })) },
}));

vi.mock('../DocumentNumberService', () => ({
  documentNumberService: { next: vi.fn(async () => 'IP-0001') },
}));

vi.mock('../TransactionContext', () => ({
  runBusinessBatch: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) =>
    operation({
      collectionRef: (c: string) => ({ path: c }),
      set: () => {},
      userId: 'u1',
    })),
}));

const { inspectionPlanService, InspectionPlanService } = await import('../InspectionPlanService');

const validPlan = {
  name: 'Incoming check',
  productId: 'prod-1',
  checks: [{ parameter: 'Dimensions', method: 'measure' }],
} as never;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('createPlan validation', () => {
  it('requires a name', async () => {
    await expect(inspectionPlanService.createPlan({ ...(validPlan as object), name: '  ' } as never, 'u1'))
      .rejects.toThrow('Plan name is required');
  });

  it('requires at least one check', async () => {
    await expect(inspectionPlanService.createPlan({ ...(validPlan as object), checks: [] } as never, 'u1'))
      .rejects.toThrow('Plan must have at least one check');
  });

  it('requires a parameter on every check', async () => {
    await expect(inspectionPlanService.createPlan({
      ...(validPlan as object),
      checks: [{ parameter: 'ok' }, { parameter: ' ' }],
    } as never, 'u1')).rejects.toThrow('Each check must have a parameter');
  });

  it('bounds a percent sampling value to 1-100', async () => {
    await expect(inspectionPlanService.createPlan({ ...(validPlan as object), samplingMethod: 'percent', samplingValue: 0 } as never, 'u1'))
      .rejects.toThrow('Sampling percent must be 1-100');
    await expect(inspectionPlanService.createPlan({ ...(validPlan as object), samplingMethod: 'percent', samplingValue: 101 } as never, 'u1'))
      .rejects.toThrow('Sampling percent must be 1-100');
  });

  it('requires a positive fixed sampling value', async () => {
    await expect(inspectionPlanService.createPlan({ ...(validPlan as object), samplingMethod: 'fixed', samplingValue: 0 } as never, 'u1'))
      .rejects.toThrow('Sampling fixed value must be positive');
  });

  it('requires a product id', async () => {
    await expect(inspectionPlanService.createPlan({ ...(validPlan as object), productId: '' } as never, 'u1'))
      .rejects.toThrow('Product is required');
  });

  it('refuses a product that does not exist', async () => {
    await expect(inspectionPlanService.createPlan(validPlan, 'u1'))
      .rejects.toThrow('Product not found: prod-1');
  });
});

describe('getPlanForProduct', () => {
  const productPlan = { id: 'plan-p', productId: 'prod-1', inspectionType: 'incoming', isActive: true };
  const defaultPlan = { id: 'plan-d', inspectionType: 'incoming', isActive: true };

  function seed(productSpecific: unknown[], defaults: unknown[]) {
    vi.spyOn(inspectionPlanService, 'query').mockImplementation(async (options) => {
      const wantsProduct = options.constraints?.some((c) => (c as { field?: string }).field === 'productId');
      return (wantsProduct ? productSpecific : defaults) as never;
    });
  }

  it('prefers the product-specific plan', async () => {
    seed([productPlan], [defaultPlan]);
    await expect(inspectionPlanService.getPlanForProduct('prod-1')).resolves.toEqual(productPlan);
  });

  it('falls back to a default plan when the product has none', async () => {
    seed([], [defaultPlan]);
    await expect(inspectionPlanService.getPlanForProduct('prod-1')).resolves.toEqual(defaultPlan);
  });

  it('prefers a default plan that carries no productId', async () => {
    const other = { id: 'plan-x', productId: 'prod-9', inspectionType: 'incoming', isActive: true };
    seed([], [other, defaultPlan]);
    await expect(inspectionPlanService.getPlanForProduct('prod-1')).resolves.toEqual(defaultPlan);
  });

  it('returns null when nothing is configured', async () => {
    seed([], []);
    await expect(inspectionPlanService.getPlanForProduct('prod-1')).resolves.toBeNull();
  });
});

describe('sampledQuantity', () => {
  it('returns the whole lot for full sampling', () => {
    expect(InspectionPlanService.sampledQuantity({ samplingMethod: 'full', samplingValue: 100 }, 40)).toBe(40);
  });

  it('caps a fixed sample at the lot size', () => {
    expect(InspectionPlanService.sampledQuantity({ samplingMethod: 'fixed', samplingValue: 5 }, 40)).toBe(5);
    expect(InspectionPlanService.sampledQuantity({ samplingMethod: 'fixed', samplingValue: 5 }, 3)).toBe(3);
  });

  it('rounds a percent sample UP and never down to zero', () => {
    expect(InspectionPlanService.sampledQuantity({ samplingMethod: 'percent', samplingValue: 10 }, 45)).toBe(5);
    expect(InspectionPlanService.sampledQuantity({ samplingMethod: 'percent', samplingValue: 10 }, 1)).toBe(1);
    expect(InspectionPlanService.sampledQuantity({ samplingMethod: 'percent', samplingValue: 100 }, 7)).toBe(7);
  });
});
