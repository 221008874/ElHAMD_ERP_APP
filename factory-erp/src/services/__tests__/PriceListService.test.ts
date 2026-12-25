/**
 * PriceListService -- effective price resolution.
 *
 * `getEffectivePrice` decides what a customer is charged at a point in time: a
 * customer-specific entry beats the wildcard, an entry only applies inside its
 * effective window, and the most recently effective entry wins when several
 * overlap. The service had no tests, and it is the only guard between the price
 * lists screen and the quotation/order totals.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('firebase/firestore', () => ({
  where: (field: string, _op: string, value: unknown) => ({ field, op: '==', value }),
  Timestamp: {
    fromDate: (date: Date) => ({ toDate: () => date, getTime: () => date.getTime() }),
  },
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { priceListService } = await import('../PriceListService');

type Entry = Record<string, unknown>;
let rows: Entry[] = [];

const at = (iso: string) => ({ toDate: () => new Date(iso), getTime: () => new Date(iso).getTime() });

beforeEach(() => {
  rows = [];
  vi.restoreAllMocks();
  // The service queries per customer id; answer from the seeded rows.
  vi.spyOn(priceListService, 'query').mockImplementation(async (options: { constraints?: Array<{ field: string; value: unknown }> }) => {
    const customerId = options.constraints?.find((c) => c.field === 'customerId')?.value;
    return rows.filter((r) => r.customerId === customerId) as never;
  });
});

describe('createEntry', () => {
  it('refuses a non-positive unit price', async () => {
    const create = vi.spyOn(priceListService, 'create').mockResolvedValue({} as never);
    await expect(priceListService.createEntry({ unitPrice: 0 } as never)).rejects.toThrow('Unit price must be positive');
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses an effective window that ends before it starts', async () => {
    const create = vi.spyOn(priceListService, 'create').mockResolvedValue({} as never);
    await expect(priceListService.createEntry({
      unitPrice: 10,
      effectiveFrom: new Date('2026-06-02'),
      effectiveTo: new Date('2026-06-01'),
    } as never)).rejects.toThrow('Price effectiveTo must be after effectiveFrom');
    expect(create).not.toHaveBeenCalled();
  });

  it('stores the window as Timestamps and activates the entry', async () => {
    const create = vi.spyOn(priceListService, 'create').mockResolvedValue({ id: 'pl-1' } as never);
    const from = new Date('2026-06-01');
    await priceListService.createEntry({ unitPrice: 10, effectiveFrom: from } as never);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      unitPrice: 10,
      isActive: true,
      effectiveFrom: expect.objectContaining({ toDate: expect.any(Function) }),
      effectiveTo: undefined,
    }));
  });
});

describe('setActive', () => {
  it('refuses a missing entry', async () => {
    vi.spyOn(priceListService, 'getById').mockResolvedValue(null);
    await expect(priceListService.setActive('ghost', false)).rejects.toThrow('Price list entry not found');
  });

  it('updates the flag', async () => {
    vi.spyOn(priceListService, 'getById').mockResolvedValue({ id: 'pl-1' } as never);
    const update = vi.spyOn(priceListService, 'update').mockResolvedValue();
    await priceListService.setActive('pl-1', false);
    expect(update).toHaveBeenCalledWith('pl-1', { isActive: false });
  });
});

describe('getEffectivePrice', () => {
  const asOf = new Date('2026-06-15');

  it('returns null when nothing matches', async () => {
    await expect(priceListService.getEffectivePrice('c1', 'p1', asOf)).resolves.toBeNull();
  });

  it('prefers the customer-specific entry over the wildcard', async () => {
    rows = [
      { customerId: 'c1', productId: 'p1', unitPrice: 12, isActive: true },
      { customerId: '*', productId: 'p1', unitPrice: 20, isActive: true },
    ];
    await expect(priceListService.getEffectivePrice('c1', 'p1', asOf)).resolves.toBe(12);
  });

  it('falls back to the wildcard when the customer has none', async () => {
    rows = [{ customerId: '*', productId: 'p1', unitPrice: 20, isActive: true }];
    await expect(priceListService.getEffectivePrice('c1', 'p1', asOf)).resolves.toBe(20);
  });

  it('ignores an entry outside its effective window', async () => {
    rows = [
      { customerId: 'c1', productId: 'p1', unitPrice: 12, isActive: true, effectiveFrom: at('2026-07-01') },
    ];
    await expect(priceListService.getEffectivePrice('c1', 'p1', asOf)).resolves.toBeNull();
    rows = [{ customerId: 'c1', productId: 'p1', unitPrice: 12, isActive: true, effectiveTo: at('2026-06-01') }];
    await expect(priceListService.getEffectivePrice('c1', 'p1', asOf)).resolves.toBeNull();
  });

  it('treats the window bounds as inclusive', async () => {
    rows = [{
      customerId: 'c1', productId: 'p1', unitPrice: 12, isActive: true,
      effectiveFrom: at('2026-06-15'), effectiveTo: at('2026-06-15'),
    }];
    await expect(priceListService.getEffectivePrice('c1', 'p1', asOf)).resolves.toBe(12);
  });

  it('picks the most recently effective entry when several overlap', async () => {
    rows = [
      { customerId: 'c1', productId: 'p1', unitPrice: 10, isActive: true, effectiveFrom: at('2026-01-01') },
      { customerId: 'c1', productId: 'p1', unitPrice: 15, isActive: true, effectiveFrom: at('2026-06-01') },
      { customerId: 'c1', productId: 'p1', unitPrice: 99, isActive: true, effectiveFrom: at('2026-12-01') },
    ];
    await expect(priceListService.getEffectivePrice('c1', 'p1', asOf)).resolves.toBe(15);
  });
});
