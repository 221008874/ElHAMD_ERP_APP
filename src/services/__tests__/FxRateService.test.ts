/**
 * FxRateService.getRate -- effective-date selection.
 *
 * The query is ordered `effectiveDate DESC`, and the old implementation ended
 * with `return rates[0]?.rate ?? null`. When no rate was effective yet at the
 * requested date that returned the NEWEST rate, i.e. a rate from the future
 * applied to a historical document. These tests pin the correct semantics:
 * the most recent rate effective on or before `asOf`, otherwise `null`.
 */
import { vi, describe, it, expect, afterEach } from 'vitest';

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { fxRateService } = await import('../FxRateService');

function rate(id: string, value: number, effectiveDate: Date) {
  return { id, baseCurrency: 'USD', targetCurrency: 'EGP', rate: value, effectiveDate };
}

const RATES = [
  rate('r3', 52, new Date('2026-09-01T00:00:00Z')),
  rate('r2', 50, new Date('2026-06-01T00:00:00Z')),
  rate('r1', 48, new Date('2026-01-01T00:00:00Z')),
];

describe('FxRateService.getRate', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns 1 for identical currencies without reading rates', async () => {
    const query = vi.spyOn(fxRateService, 'query');
    await expect(fxRateService.getRate('EGP', 'EGP')).resolves.toBe(1);
    expect(query).not.toHaveBeenCalled();
  });

  it('picks the most recent rate effective on or before asOf', async () => {
    vi.spyOn(fxRateService, 'query').mockResolvedValue(RATES as never);
    await expect(fxRateService.getRate('USD', 'EGP', new Date('2026-07-01'))).resolves.toBe(50);
    await expect(fxRateService.getRate('USD', 'EGP', new Date('2026-09-15'))).resolves.toBe(52);
    await expect(fxRateService.getRate('USD', 'EGP', new Date('2026-01-01'))).resolves.toBe(48);
  });

  it('returns null -- never a FUTURE rate -- when nothing is effective yet', async () => {
    vi.spyOn(fxRateService, 'query').mockResolvedValue(RATES as never);
    await expect(fxRateService.getRate('USD', 'EGP', new Date('2025-12-31'))).resolves.toBeNull();
  });

  it('returns null when no rate exists at all', async () => {
    vi.spyOn(fxRateService, 'query').mockResolvedValue([] as never);
    await expect(fxRateService.getRate('USD', 'EGP', new Date('2026-07-01'))).resolves.toBeNull();
  });

  it('convert() refuses when no rate is available instead of using a future one', async () => {
    vi.spyOn(fxRateService, 'query').mockResolvedValue(RATES as never);
    await expect(fxRateService.convert(100, 'USD', 'EGP', new Date('2025-12-31')))
      .rejects.toThrow(/No FX rate found/);
    await expect(fxRateService.convert(100, 'USD', 'EGP', new Date('2026-07-01')))
      .resolves.toBe(5000);
  });

  it('reads a Firestore Timestamp-shaped effectiveDate', async () => {
    vi.spyOn(fxRateService, 'query').mockResolvedValue([
      { id: 't1', baseCurrency: 'USD', targetCurrency: 'EGP', rate: 60, effectiveDate: { toDate: () => new Date('2026-02-01T00:00:00Z') } },
    ] as never);
    await expect(fxRateService.getRate('USD', 'EGP', new Date('2026-03-01'))).resolves.toBe(60);
    await expect(fxRateService.getRate('USD', 'EGP', new Date('2026-01-15'))).resolves.toBeNull();
  });
});
