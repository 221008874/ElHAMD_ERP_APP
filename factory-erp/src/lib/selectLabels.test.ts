import { describe, test, expect } from 'vitest';
import {
  supplierOption,
  customerOption,
  productOption,
  warehouseOption,
  zoneOption,
  binOption,
  lotOption,
  serialOption,
  assetOption,
  workCenterOption,
  bomOption,
  routingOption,
  productionOrderOption,
  purchaseOrderOption,
  salesOrderOption,
  goodsReceiptOption,
  supplierInvoiceOption,
  customerInvoiceOption,
  deliveryOption,
  costCenterOption,
  accountOption,
  invoiceAllocationOption,
  matchesOptionQuery,
  optionHaystack,
  ensureOption,
} from './selectLabels';
import { fmtNum as arNum } from './arLocale';

/**
 * Figures inside an option's `secondary` line are formatted through `arLocale`,
 * so they render in Arabic-Indic digits. Asserting the raw Latin literal
 * ('50,000') pinned the old `toLocaleString('en-US')` call and would fail again
 * the moment the locale is fixed; these assertions name the FORMATTER instead,
 * so the test tracks the behaviour rather than a numeral shape.
 */
const AR_DIGITS = /[٠-٩]/;

describe('selectLabels: rich human-first options', () => {
  test('supplier leads with name, code secondary + searchable', () => {
    const o = supplierOption({ id: '1', code: 'SUP-001', name: 'النور للتوريدات', phone: '0123' });
    expect(o.value).toBe('1');
    expect(o.label).toBe('النور للتوريدات');
    expect(o.code).toBe('SUP-001');
    expect(o.secondary).toContain('0123');
    expect(matchesOptionQuery(optionHaystack(o), 'النور')).toBe(true);
    expect(matchesOptionQuery(optionHaystack(o), 'SUP-001')).toBe(true);
  });

  test('customer carries credit context, no internal id', () => {
    const o = customerOption({ id: '1', code: 'CUS-7', name: 'Acme', creditLimit: 50000 });
    expect(o.label).toBe('Acme');
    expect(o.code).toBe('CUS-7');
    expect(o.secondary).toContain(arNum(50000));
    expect(o.label).not.toContain('firestore');
  });

  test('product shows name primary, SKU secondary, unit + qty context', () => {
    const o = productOption({ id: '1', code: 'SKU-1', name: 'Bolt M8', unit: 'pcs' }, { availableQty: 120 });
    expect(o.label).toBe('Bolt M8');
    expect(o.code).toBe('SKU-1');
    expect(o.secondary).toContain('pcs');
    expect(o.secondary).toContain(arNum(120));
  });

  test('warehouse name first with code + city', () => {
    const o = warehouseOption({ id: '1', code: 'WH-1', name: 'Main', city: 'Cairo' });
    expect(o).toMatchObject({ label: 'Main', code: 'WH-1', secondary: 'Cairo' });
  });

  test('cost center name first', () => {
    const o = costCenterOption({ id: '1', code: 'DEVUXC', name: 'Development UX', description: 'Product' });
    expect(o).toMatchObject({ label: 'Development UX', code: 'DEVUXC', secondary: 'Product' });
  });

  test('bin avoids duplicate name/code and adds location', () => {
    const same = binOption({ id: '1', code: 'A-01', name: 'A-01', aisle: 'A', rack: 'R1' });
    expect(same.label).toBe('A-01');
    expect(same.code).toBeUndefined();
    expect(same.secondary).toContain('A');
    const named = binOption({ id: '2', code: 'A-01', name: 'Pick Face', zoneCode: 'Z1' });
    expect(named).toMatchObject({ label: 'Pick Face', code: 'A-01', secondary: 'Z1' });
  });

  test('zone name, code, type', () => {
    expect(zoneOption({ id: '1', code: 'Z-PICK', name: 'Picking', type: 'picking' })).toMatchObject({
      label: 'Picking', code: 'Z-PICK', secondary: 'picking',
    });
  });

  test('lot number-led with product + qty + expiry context', () => {
    const o = lotOption(
      { lotNumber: 'LOT-9', availableQuantity: 40, unitOfMeasure: 'kg', expiryDate: '2026-12-31' },
      'Flour',
      'LOT-9',
    );
    expect(o.value).toBe('LOT-9');
    expect(o.label).toBe('LOT-9');
    expect(o.secondary).toContain('Flour');
    expect(o.secondary).toContain(arNum(40));
    expect(matchesOptionQuery(optionHaystack(o), 'flour')).toBe(true);
    expect(matchesOptionQuery(optionHaystack(o), 'LOT-9')).toBe(true);
  });

  test('serial number-led with product', () => {
    expect(serialOption({ id: '1', serialNumber: 'SN-123', status: 'in_stock' }, 'Motor')).toMatchObject({
      label: 'SN-123',
    });
  });

  test('asset name first, tag secondary', () => {
    const o = assetOption({ id: '1', assetTag: 'ASSET-001', name: 'Compressor', location: 'Plant A', status: 'active' });
    expect(o.label).toBe('Compressor');
    expect(o.code).toBe('ASSET-001');
    expect(o.secondary).toContain('Plant A');
  });

  test('work center name first', () => {
    expect(workCenterOption({ id: '1', code: 'WC-1', name: 'Assembly' })).toMatchObject({ label: 'Assembly', code: 'WC-1' });
  });

  test('bom / routing / production order carry product context', () => {
    expect(bomOption({ id: '1', name: 'Chair BOM', version: '3' }, 'Chair')).toMatchObject({
      label: 'Chair BOM v3', secondary: 'Chair',
    });
    expect(routingOption({ id: '1', name: 'Chair Route', version: '2', stepsCount: 5 }, 'Chair').secondary).toContain(`${arNum(5)} خطوات`);
    expect(productionOrderOption({ id: '1', orderNumber: 'PO-5', quantity: 100, status: 'approved' }, 'Chair').secondary).toContain('Chair');
  });

  test('PO/SO/GR/invoice options pair numbers with human names', () => {
    expect(purchaseOrderOption({ id: '1', poNumber: 'PO-000012', total: 12500, itemsCount: 4 }, 'النور').secondary).toContain('النور');
    expect(salesOrderOption({ id: '1', soNumber: 'SO-1', total: 900, itemsCount: 2 }, 'Acme').secondary).toContain('Acme');
    expect(goodsReceiptOption({ id: '1', grNumber: 'GR-3', itemsCount: 4 }, 'PO-000012').secondary).toContain('PO-000012');
    expect(supplierInvoiceOption({ id: '1', invoiceNumber: 'SI-1', total: 1000, balance: 400, currency: 'EGP' }, 'النور').secondary).toContain('متبقي');
    expect(customerInvoiceOption({ id: '1', invoiceNumber: 'CIN-1', total: 2000, balance: 2000, currency: 'EGP' }, 'Acme').secondary).toContain('Acme');
    expect(deliveryOption({ id: '1', deliveryNumber: 'DN-1' }, 'Acme')).toMatchObject({ label: 'DN-1', secondary: 'Acme' });
  });

  test('account name, code, type', () => {
    const o = accountOption({ id: '1', code: '1110', name: 'Cash', accountType: 'asset' });
    // The type is user-facing, so it is Arabic; the stored enum stays a
    // searchable keyword rather than the displayed text.
    expect(o).toMatchObject({ label: 'Cash', code: '1110', secondary: 'الأصول' });
    expect(o.keywords).toContain('asset');
  });

  test('invoice allocation keeps number + remaining', () => {
    const o = invoiceAllocationOption({ id: '1', invoiceNumber: 'SI-1', balance: 400, currency: 'EGP' });
    expect(o.label).toBe('SI-1');
    expect(o.secondary).toContain(`متبقي ${arNum(400)}`);
  });

  test('similar names stay distinguishable via code', () => {
    const a = supplierOption({ id: '1', code: 'SUP-001', name: 'النور' });
    const b = supplierOption({ id: '2', code: 'SUP-002', name: 'النور' });
    expect(a.label).toBe(b.label);
    expect(a.code).not.toBe(b.code);
  });

  test('matchesOptionQuery matches name + code tokens', () => {
    const o = productOption({ id: '1', code: 'SKU-42', name: 'Steel Sheet', unit: 'pcs' });
    const hay = optionHaystack(o);
    expect(matchesOptionQuery(hay, 'steel')).toBe(true);
    expect(matchesOptionQuery(hay, 'SKU-42')).toBe(true);
    expect(matchesOptionQuery(hay, 'steel SKU-42')).toBe(true);
    expect(matchesOptionQuery(hay, 'nope')).toBe(false);
  });
});

describe('selectLabels: ensureOption keeps a selected reference label visible', () => {
  // A picker read is capped and search-scoped, so the entity a form currently
  // holds can sit outside the loaded options. Without this, SelectField renders
  // its placeholder — which reads as "nothing selected" and silently drops the
  // value on the next save.
  const onPage = [
    { value: 'p1', label: 'Steel Sheet' },
    { value: 'p2', label: 'Aluminium Sheet' },
  ];

  test('appends the option when the selected row is off the page', () => {
    const off = productOption({ id: 'p9', code: 'SKU-9', name: 'Copper Sheet' });
    const merged = ensureOption(onPage, off);
    expect(merged).toHaveLength(3);
    expect(merged[2]?.value).toBe('p9');
  });

  test('is idempotent: an already-offered option is not duplicated', () => {
    const already = productOption({ id: 'p1', code: 'SKU-1', name: 'Steel Sheet' });
    expect(ensureOption(onPage, already)).toBe(onPage);
  });

  test('ignores a missing or valueless option instead of adding a junk row', () => {
    expect(ensureOption(onPage, null)).toBe(onPage);
    expect(ensureOption(onPage, undefined)).toBe(onPage);
    expect(ensureOption(onPage, { value: '', label: 'none' })).toBe(onPage);
  });

  test('does not mutate the caller list', () => {
    const before = onPage.length;
    ensureOption(onPage, productOption({ id: 'p9', code: 'SKU-9', name: 'Copper Sheet' }));
    expect(onPage).toHaveLength(before);
  });

  test('works with the richer option builders too', () => {
    const merged = ensureOption([], costCenterOption({ id: 'cc1', code: 'CC-1', name: 'Production' }));
    expect(merged).toHaveLength(1);
    expect(merged[0]?.label).toBe('Production');
  });
});

describe('selectLabels: legacy documents with absent optional fields', () => {
  // Regression: a production purchase-order line stored no `productCode`, which
  // flowed into productOption's keywords and crashed the whole supplier-invoices
  // page with "can't access property trim, e is undefined". Callers legitimately
  // pass raw document fields, so a missing one must be tolerated, not fatal.
  test('productOption survives a line with no productCode', () => {
    const o = productOption({ id: 'PRODWF2-20260928-cut3g-prod', code: undefined as unknown as string, name: 'Probe Widget', unit: 'pcs' });
    expect(o.value).toBe('PRODWF2-20260928-cut3g-prod');
    expect(o.label).toBe('Probe Widget');
    expect(o.code).toBeUndefined();
    expect(o.keywords).toContain('Probe Widget');
    expect(o.keywords).not.toContain(undefined as unknown as string);
  });

  test('every keyword is a string, never undefined/null', () => {
    const builders = [
      () => supplierOption({ id: 's1', code: undefined as unknown as string, name: 'ACME' }),
      () => customerOption({ id: 'c1', code: undefined as unknown as string, name: 'Globex' }),
      () => productOption({ id: 'p1', code: undefined as unknown as string, name: 'Widget' }),
      () => warehouseOption({ id: 'w1', code: undefined as unknown as string, name: 'Main' }),
      () => zoneOption({ id: 'z1', code: undefined as unknown as string, name: 'Zone A' }),
      () => binOption({ id: 'b1', code: undefined as unknown as string, name: 'Bin 1' }),
      () => costCenterOption({ id: 'cc1', code: undefined as unknown as string, name: 'Prod' }),
      () => workCenterOption({ id: 'wc1', code: undefined as unknown as string, name: 'Line 1' }),
    ];
    for (const build of builders) {
      const o = build();
      expect(o.keywords).toBeDefined();
      for (const k of o.keywords ?? []) expect(typeof k).toBe('string');
    }
  });

  test('blank and whitespace-only fields are dropped from keywords', () => {
    const o = productOption({ id: 'p2', code: '   ', name: 'Widget', unit: '' });
    expect(o.keywords).toContain('Widget');
    expect(o.keywords).not.toContain('   ');
    expect(o.keywords).not.toContain('');
  });

  test('a fully absent name/code still yields a usable option', () => {
    const o = productOption({ id: 'p3', code: undefined as unknown as string, name: undefined as unknown as string });
    expect(o.value).toBe('p3');
    expect(o.keywords).toEqual([]);
  });
});
