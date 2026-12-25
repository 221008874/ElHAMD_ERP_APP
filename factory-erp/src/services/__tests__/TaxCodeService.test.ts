/**
 * TaxCodeService -- the active-code picker.
 *
 * The only logic is the "absent flag means active" filter, which is the same
 * default the rest of the master data uses (`isActive !== false`) so documents
 * written before the flag existed keep appearing in pickers.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { taxCodeService } = await import('../TaxCodeService');

describe('TaxCodeService.getActiveCodes', () => {
  it('keeps codes with no flag and drops explicitly inactive ones', async () => {
    vi.spyOn(taxCodeService, 'getAll').mockResolvedValue([
      { id: '1', code: 'VAT15', rate: 15, isActive: true },
      { id: '2', code: 'OLD', rate: 5, isActive: false },
      { id: '3', code: 'LEGACY', rate: 0 },
    ] as never);

    const active = await taxCodeService.getActiveCodes();

    expect(active.map((c) => c.code)).toEqual(['VAT15', 'LEGACY']);
  });
});
