import { describe, test, expect } from 'vitest';
import {
  ACCOUNT_FIELD_LABELS,
  ACCOUNT_SETTING_FIELDS,
  FLOW_REQUIREMENTS,
  checkPostingReadiness,
} from './postingGates';

const settings = (overrides: Record<string, unknown> = {}) => ({
  autoPostEnabled: true,
  defaultInventoryAccountId: 'acc-inv',
  defaultPayablesAccountId: 'acc-ap',
  defaultReceivablesAccountId: 'acc-ar',
  defaultRevenueAccountId: 'acc-rev',
  defaultCostOfGoodsSoldAccountId: 'acc-cogs',
  defaultVatReceivableAccountId: 'acc-vat-in',
  defaultVatPayableAccountId: 'acc-vat-out',
  currency: 'SAR',
  ...overrides,
});

const exists = (ids: string[]) => (id: string) => ids.includes(id);
const ALL = ['acc-inv', 'acc-ap', 'acc-ar', 'acc-rev', 'acc-cogs', 'acc-vat-in', 'acc-vat-out'];

describe('postingGates: pre-submit readiness (WI-2)', () => {
  test('all-ok gate produces no issues', () => {
    const issues = checkPostingReadiness({
      settings: settings() as never,
      accountExists: exists(ALL),
      requiredFields: FLOW_REQUIREMENTS.salesDelivery.fields,
      vatField: FLOW_REQUIREMENTS.salesDelivery.vatField,
      hasTax: true,
      openPeriodFound: true,
      entryDate: new Date('2026-06-01'),
    });
    expect(issues).toHaveLength(0);
  });

  test('missing settings short-circuits', () => {
    const issues = checkPostingReadiness({
      settings: null,
      accountExists: exists(ALL),
      requiredFields: ['defaultInventoryAccountId'],
      openPeriodFound: true,
      entryDate: null,
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]!.code).toBe('settings-missing');
  });

  test('disabled auto-post blocks', () => {
    const issues = checkPostingReadiness({
      settings: settings({ autoPostEnabled: false }) as never,
      accountExists: exists(ALL),
      requiredFields: [],
      openPeriodFound: true,
      entryDate: null,
    });
    expect(issues.some((i) => i.code === 'autopost-disabled')).toBe(true);
  });

  test('unset default account names the Arabic label', () => {
    const issues = checkPostingReadiness({
      settings: settings({ defaultPayablesAccountId: '' }) as never,
      accountExists: exists(ALL),
      requiredFields: ['defaultPayablesAccountId'],
      openPeriodFound: true,
      entryDate: null,
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toContain('حساب الموردين (دفع)');
  });

  test('deleted (dangling) account id is flagged, not the raw id alone', () => {
    const issues = checkPostingReadiness({
      settings: settings() as never,
      accountExists: () => false,
      requiredFields: ['defaultInventoryAccountId'],
      openPeriodFound: true,
      entryDate: null,
    });
    expect(issues[0]!.code).toBe('gone:defaultInventoryAccountId');
    expect(issues[0]!.message).toContain('حساب المخزون');
  });

  test('VAT requirement only applies when the document carries tax', () => {
    const noTax = checkPostingReadiness({
      settings: settings({ defaultVatPayableAccountId: '' }) as never,
      accountExists: exists(ALL),
      requiredFields: FLOW_REQUIREMENTS.salesDelivery.fields,
      vatField: FLOW_REQUIREMENTS.salesDelivery.vatField,
      hasTax: false,
      openPeriodFound: true,
      entryDate: null,
    });
    expect(noTax).toHaveLength(0);
    const withTax = checkPostingReadiness({
      settings: settings({ defaultVatPayableAccountId: '' }) as never,
      accountExists: exists(ALL),
      requiredFields: FLOW_REQUIREMENTS.salesDelivery.fields,
      vatField: FLOW_REQUIREMENTS.salesDelivery.vatField,
      hasTax: true,
      openPeriodFound: true,
      entryDate: null,
    });
    expect(withTax.some((i) => i.code === 'missing:defaultVatPayableAccountId')).toBe(true);
  });

  test('closed period blocks with the entry date in the message', () => {
    const issues = checkPostingReadiness({
      settings: settings() as never,
      accountExists: exists(ALL),
      requiredFields: [],
      openPeriodFound: false,
      entryDate: new Date('2026-01-15'),
    });
    expect(issues.some((i) => i.code === 'no-open-period')).toBe(true);
  });

  test('form-selected extra accounts are existence-checked', () => {
    const issues = checkPostingReadiness({
      settings: settings() as never,
      accountExists: (id) => id !== 'acc-dead',
      requiredFields: [],
      extraAccounts: [{ id: 'acc-dead', label: 'حساب الدفعة' }],
      openPeriodFound: true,
      entryDate: null,
    });
    expect(issues.some((i) => i.message.includes('حساب الدفعة'))).toBe(true);
  });

  test('every settings account field has an Arabic label (WI-3 shared map)', () => {
    expect(ACCOUNT_SETTING_FIELDS.length).toBeGreaterThanOrEqual(20);
    for (const f of ACCOUNT_SETTING_FIELDS) {
      expect(ACCOUNT_FIELD_LABELS[f], f).toBeTruthy();
    }
  });

  test('flow requirements mirror the event builders', () => {
    expect(FLOW_REQUIREMENTS.goodsReceipt.fields).toEqual(['defaultInventoryAccountId', 'defaultPayablesAccountId']);
    expect(FLOW_REQUIREMENTS.salesDelivery.fields).toContain('defaultCostOfGoodsSoldAccountId');
    expect(FLOW_REQUIREMENTS.payment.fields).toEqual([]);
  });
});

/**
 * A failed open-period read is not the same as a closed period.
 *
 * `usePostingGate` reads the period through a query that can be denied, offline
 * or missing an index. On rejection `openPeriod` is `undefined`, which was
 * previously indistinguishable from "no open period covers this date" — so the
 * user was told their fiscal period was closed and sent to open one that may
 * already have been open, while the actual fault (a denied read) went
 * unreported.
 */
describe('postingGates: failed period check vs closed period', () => {
  const base = {
    settings: settings() as never,
    accountExists: exists(ALL),
    requiredFields: FLOW_REQUIREMENTS.goodsReceipt.fields,
    entryDate: new Date('2026-01-15'),
  };

  test('a failed lookup reports period-check-failed, NOT no-open-period', () => {
    const issues = checkPostingReadiness({
      ...base,
      // The query rejected, so `openPeriod` is undefined and the hook passes
      // openPeriodFound: false — exactly the ambiguous pre-fix state.
      openPeriodFound: false,
      periodCheckFailed: true,
    });

    expect(issues.some((i) => i.code === 'period-check-failed')).toBe(true);
    // The old message must NOT be shown, because it asserts something untrue.
    expect(issues.some((i) => i.code === 'no-open-period')).toBe(false);
  });

  test('a confirmed closed period still reports no-open-period', () => {
    const issues = checkPostingReadiness({
      ...base,
      openPeriodFound: false,
      periodCheckFailed: false,
    });

    expect(issues.some((i) => i.code === 'no-open-period')).toBe(true);
    expect(issues.some((i) => i.code === 'period-check-failed')).toBe(false);
  });

  test('a successful lookup reports neither', () => {
    const issues = checkPostingReadiness({
      ...base,
      openPeriodFound: true,
      periodCheckFailed: false,
    });

    expect(issues.filter((i) => i.code === 'no-open-period' || i.code === 'period-check-failed')).toHaveLength(0);
  });

  test('periodCheckFailed is opt-in, so omitting it preserves the old contract', () => {
    // Every other caller in the app passes no `periodCheckFailed`; the
    // behaviour for them must be unchanged.
    const issues = checkPostingReadiness({ ...base, openPeriodFound: false });
    expect(issues.some((i) => i.code === 'no-open-period')).toBe(true);
  });

  test('both issues are never reported together', () => {
    for (const [found, failed] of [[true, true], [false, true], [true, false], [false, false]] as const) {
      const issues = checkPostingReadiness({ ...base, openPeriodFound: found, periodCheckFailed: failed });
      const periodIssues = issues.filter(
        (i) => i.code === 'no-open-period' || i.code === 'period-check-failed',
      );
      expect(periodIssues.length).toBeLessThanOrEqual(1);
    }
  });
});
