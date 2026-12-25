/**
 * CrmLeadService -- the funnel rules and the conversion.
 *
 * Three things must hold no matter what the UI does:
 *   - a status move follows LEAD_TRANSITIONS (and `won` is never set directly);
 *   - a lead becomes a customer only once, only from a convertible status, and
 *     only with a real address;
 *   - the customer is created through CustomersService, never by writing the
 *     collection from here.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  updates: [] as Array<{ path: string; data: Record<string, unknown> }>,
  sets: [] as Array<{ path: string; data: Record<string, unknown> }>,
}));

vi.mock('firebase/firestore', () => ({
  where: (field: string, _op: string, value: unknown) => ({ field, op: '==', value }),
  serverTimestamp: () => ({ __sentinel: 'serverTimestamp' }),
  doc: (_db: unknown, collection: string, id: string) => ({ path: `${collection}/${id}`, id }),
  collection: (_db: unknown, name: string) => ({ path: name }),
  Timestamp: { now: () => ({ toMillis: () => 0 }), fromDate: (d: Date) => ({ toMillis: () => d.getTime() }) },
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn(async () => ({ userId: 'u1' })),
    requireAllPermissions: vi.fn(async () => ({ userId: 'u1' })),
  },
}));

vi.mock('../CustomersService', () => ({
  customersService: { createWithAudit: vi.fn() },
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) => {
    const staged: Array<[string, Record<string, unknown>]> = [];
    const snapshot = (path: string) => staged.find(([p]) => p === path)?.[1] ?? store.docs.get(path);
    const ctx = {
      userId: 'u1',
      get: async (ref: { path: string }) => {
        const data = snapshot(ref.path);
        return { exists: () => data !== undefined, data: () => data };
      },
      update: (ref: { path: string }, data: Record<string, unknown>) => {
        const next = { ...(snapshot(ref.path) ?? {}), ...data };
        store.updates.push({ path: ref.path, data: next });
        staged.push([ref.path, next]);
      },
      set: (ref: { path: string }, data: Record<string, unknown>) => {
        store.sets.push({ path: ref.path, data });
        staged.push([ref.path, data]);
      },
      docRef: (collection: string, id: string) => ({ path: `${collection}/${id}` }),
    };
    const result = await operation(ctx);
    for (const [path, data] of staged) store.docs.set(path, data);
    return result;
  }),
}));

const { crmLeadService } = await import('../CrmLeadService');
const { customersService } = await import('../CustomersService');
const { AuthorizationService } = await import('../AuthorizationService');

const ACTOR = { userId: 'u1', userEmail: 'u@example.com' };
const LEAD_PATH = 'crm_leads/lead-1';

function seedLead(over: Record<string, unknown> = {}) {
  store.docs.set(LEAD_PATH, {
    id: 'lead-1', name: 'أحمد سمير', company: 'مجموعة النيل', phone: '01001234567',
    status: 'qualified', source: 'manual', ...over,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  store.docs.clear();
  store.updates.length = 0;
  store.sets.length = 0;
  vi.spyOn(crmLeadService, 'getById').mockImplementation(async (id: string) =>
    (store.docs.get(`crm_leads/${id}`) ?? null) as never);
});

describe('createLead', () => {
  it.each([
    [{ name: '', company: 'x', phone: '1' }, 'اسم العميل المحتمل مطلوب'],
    [{ name: 'a', company: ' ', phone: '1' }, 'اسم الشركة مطلوب'],
    [{ name: 'a', company: 'b', phone: '' }, 'رقم الهاتف مطلوب'],
  ])('refuses an incomplete lead %#', async (data, message) => {
    await expect(crmLeadService.createLead(data as never, ACTOR)).rejects.toThrow(message);
  });

  it('starts every lead in the `new` stage', async () => {
    await crmLeadService.createLead({ name: 'أحمد', company: 'النيل', phone: '0100' }, ACTOR);
    const created = store.sets[0]!.data;
    expect(created).toMatchObject({ name: 'أحمد', company: 'النيل', status: 'new', source: 'manual', deletedAt: null });
  });
});

describe('changeStatus', () => {
  it('refuses `won` directly: it is reachable only by converting', async () => {
    await expect(crmLeadService.changeStatus('lead-1', 'won', ACTOR))
      .rejects.toThrow(/تحويل إلى عميل/);
  });

  it('refuses an illegal jump', async () => {
    seedLead({ status: 'new' });
    await expect(crmLeadService.changeStatus('lead-1', 'proposal', ACTOR))
      .rejects.toThrow(/انتقال غير مسموح/);
  });

  it('applies a legal move', async () => {
    seedLead({ status: 'new' });
    await crmLeadService.changeStatus('lead-1', 'contacted', ACTOR);
    expect(store.updates[0]!.data.status).toBe('contacted');
  });

  it('requires the sales:write permission', async () => {
    seedLead();
    vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('Missing required permission: sales:write'));
    await expect(crmLeadService.changeStatus('lead-1', 'proposal', ACTOR)).rejects.toThrow(/sales:write/);
  });
});

describe('convertToCustomer', () => {
  const address = { line1: 'المنطقة الصناعية', city: 'العاشر من رمضان', country: 'مصر' };

  it('refuses a lead that has already been converted', async () => {
    seedLead({ customerId: 'cust-1' });
    await expect(crmLeadService.convertToCustomer('lead-1', ACTOR, address))
      .rejects.toThrow(/مسبقاً/);
    expect(customersService.createWithAudit).not.toHaveBeenCalled();
  });

  it('refuses a lead that is not convertible yet', async () => {
    seedLead({ status: 'contacted' });
    await expect(crmLeadService.convertToCustomer('lead-1', ACTOR, address))
      .rejects.toThrow(/مؤهلاً أو في مرحلة العرض/);
  });

  it('refuses without a complete address (never invents one)', async () => {
    seedLead();
    await expect(crmLeadService.convertToCustomer('lead-1', ACTOR, { line1: '', city: 'x', country: 'y' }))
      .rejects.toThrow(/عنوان العميل/);
  });

  it('creates the customer through CustomersService and links it back', async () => {
    seedLead();
    vi.mocked(customersService.createWithAudit).mockResolvedValue({ id: 'cust-9', name: 'مجموعة النيل' } as never);

    const result = await crmLeadService.convertToCustomer('lead-1', ACTOR, address);

    expect(result).toEqual({ customerId: 'cust-9', customerName: 'مجموعة النيل' });
    expect(customersService.createWithAudit).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'مجموعة النيل', contactPerson: 'أحمد سمير', phone: '01001234567', address }),
      'u1',
      'u@example.com',
      // The customer is written inside the conversion's own transaction so the
      // two documents commit together.
      expect.anything(),
    );
    expect(store.updates.at(-1)!.data).toMatchObject({ status: 'won', customerId: 'cust-9', customerName: 'مجموعة النيل' });
  });
});
