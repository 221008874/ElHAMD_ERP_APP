import { describe, test, expect } from 'vitest';
import { resolveGrSupplierName, buildNcrReceiptOption } from './ncrReceiptOptions';
import { fmtNum as arNum } from '../../../lib/arLocale';

const poNumbers = new Map([['po-1', 'PO-000012']]);
const poSupplier = new Map([['po-1', 'sup-1']]);
const suppliers = new Map([['sup-1', 'النور للتوريدات']]);

describe('G09 resolveGrSupplierName (GR → PO → supplier, read-only)', () => {
  test('resolves the supplier name through the PO join', () => {
    expect(resolveGrSupplierName('po-1', poSupplier, suppliers)).toBe('النور للتوريدات');
  });

  test('falls back to — when the PO is unknown (never raw ids)', () => {
    expect(resolveGrSupplierName('po-missing', poSupplier, suppliers)).toBe('—');
  });

  test('falls back to — when the supplier is unknown (never raw ids)', () => {
    expect(resolveGrSupplierName('po-1', poSupplier, new Map())).toBe('—');
  });

  test('falls back to — when the GR has no PO', () => {
    expect(resolveGrSupplierName(undefined, poSupplier, suppliers)).toBe('—');
    expect(resolveGrSupplierName('', poSupplier, suppliers)).toBe('—');
  });
});

describe('G09 buildNcrReceiptOption (receipt option label mapping)', () => {
  test('secondary carries supplier + PO number + item count + date', () => {
    const o = buildNcrReceiptOption(
      { id: 'gr-1', grNumber: 'GR-0007', purchaseOrderId: 'po-1', itemsCount: 3, receivedDate: '2026-09-01' },
      poNumbers,
      poSupplier,
      suppliers,
    );
    expect(o.value).toBe('gr-1');
    expect(o.label).toBe('GR-0007');
    expect(o.secondary).toContain('المورد: النور للتوريدات');
    expect(o.secondary).toContain('PO-000012');
    expect(o.secondary).toContain(`${arNum(3)} أصناف`);
    expect(o.secondary).toContain('2026-09-01');
  });

  test('unresolvable join shows المورد: — and never raw ids', () => {
    const o = buildNcrReceiptOption(
      { id: 'gr-9', grNumber: 'GR-0009', purchaseOrderId: 'po-missing', itemsCount: 1 },
      poNumbers,
      poSupplier,
      suppliers,
    );
    expect(o.secondary).toContain('المورد: —');
    expect(o.secondary).not.toContain('po-missing');
    expect(o.secondary).not.toContain('sup-');
    expect(o.label).not.toContain('po-missing');
  });

  test('supplier name is searchable via keywords', () => {
    const o = buildNcrReceiptOption(
      { id: 'gr-1', grNumber: 'GR-0007', purchaseOrderId: 'po-1' },
      poNumbers,
      poSupplier,
      suppliers,
    );
    expect(o.keywords?.join(' ')).toContain('النور للتوريدات');
  });
});
