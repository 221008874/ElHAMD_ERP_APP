import { describe, expect, it } from 'vitest';
import { parseStatementCsv } from '../pages/BankReconciliationPage';

describe('parseStatementCsv', () => {
  it('parses valid lines with reference column', () => {
    const raw = '2026-09-01,TX001,1500.00,إيداع عميل,REF-12\n2026-09-02,TX002,-320.50,رسوم بنكية,';
    const { lines, errors } = parseStatementCsv(raw);
    expect(errors).toHaveLength(0);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ externalId: 'TX001', amount: 1500, reference: 'REF-12' });
    expect(lines[0].transactionDate).toBeInstanceOf(Date);
    expect(lines[1]).toMatchObject({ externalId: 'TX002', amount: -320.5 });
    expect(lines[1].reference).toBeUndefined();
  });

  it('parses 4-column lines without reference', () => {
    const { lines, errors } = parseStatementCsv('2026-09-03,TX003,42,وصف');
    expect(errors).toHaveLength(0);
    expect(lines).toHaveLength(1);
    expect(lines[0].description).toBe('وصف');
  });

  it('reports invalid dates, amounts, missing ids, short rows', () => {
    const raw = [
      'not-a-date,TX010,5,وصف',
      '2026-09-04,TX011,abc,وصف',
      '2026-09-05,,7,وصف',
      '2026-09-06,TX012',
      ',,',
    ].join('\n');
    const { lines, errors } = parseStatementCsv(raw);
    expect(lines).toHaveLength(0);
    expect(errors).toHaveLength(5);
  });

  it('ignores blank lines and trims whitespace', () => {
    const raw = '\n  2026-09-07 , TX020 , 10 , وصف , REF \n\n';
    const { lines, errors } = parseStatementCsv(raw);
    expect(errors).toHaveLength(0);
    expect(lines).toHaveLength(1);
    expect(lines[0].externalId).toBe('TX020');
    expect(lines[0].amount).toBe(10);
  });

  it('returns empty result for empty input', () => {
    const { lines, errors } = parseStatementCsv('');
    expect(lines).toHaveLength(0);
    expect(errors).toHaveLength(0);
  });
});
