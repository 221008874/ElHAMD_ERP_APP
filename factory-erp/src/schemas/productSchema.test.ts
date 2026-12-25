/**
 * Product form validation.
 *
 * The messages are what the operator reads next to the field, so the tests pin
 * the ones that used to slip through: a name made of spaces (`.min(1)` accepted
 * it), a `NaN` price (an empty number input), and the unit/pack combinations
 * that would only be refused later by the service.
 */
import { describe, it, expect } from 'vitest';
import { productFormSchema, productImportSchema } from './productSchema';

const valid = {
  code: 'PRD-0001',
  name: 'صامولة',
  categoryId: 'cat-1',
  unit: 'كجم',
  unitPrice: 10,
  costPrice: 7,
  itemType: 'raw_material' as const,
};

const messagesOf = (input: unknown): string[] => {
  const result = productFormSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

describe('productFormSchema', () => {
  it('accepts a complete product', () => {
    expect(productFormSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects a name made only of spaces', () => {
    expect(messagesOf({ ...valid, name: '   ' })).toContain('الاسم مطلوب');
  });

  it('rejects a missing item type', () => {
    expect(messagesOf({ ...valid, itemType: undefined }))
      .toContain('نوع الصنف مطلوب (مادة خام / نصف مصنّع / منتج نهائي)');
  });

  it('rejects NaN and negative prices', () => {
    expect(messagesOf({ ...valid, unitPrice: Number.NaN })).toContain('سعر الوحدة مطلوب');
    expect(messagesOf({ ...valid, costPrice: -1 })).toContain('تكلفة الوحدة يجب أن يكون صفراً أو أكثر');
  });

  it('rejects a barcode containing spaces', () => {
    expect(messagesOf({ ...valid, barcode: '622 123' })).toContain('الباركود لا يحتوي مسافات');
  });

  it('rejects a pack label with no pack size', () => {
    expect(messagesOf({ ...valid, packageUnit: 'عبوة 200 جم' }))
      .toContain('أدخل حجم العبوة عند تحديد اسم العبوة');
    expect(productFormSchema.safeParse({ ...valid, packageUnit: 'عبوة', packageSize: 0.2 }).success).toBe(true);
  });

  it('rejects a duplicated conversion source unit', () => {
    expect(messagesOf({
      ...valid,
      uomConversions: [{ fromUnit: 'جرام', factor: 0.001 }, { fromUnit: ' جرام ', factor: 0.01 }],
    })).toContain('يوجد تحويل مكرر من هذه الوحدة');
  });

  it('rejects a conversion from the stock unit itself', () => {
    expect(messagesOf({ ...valid, uomConversions: [{ fromUnit: 'كجم', factor: 1000 }] }))
      .toContain('هذه هي وحدة المخزون نفسها — لا حاجة لتحويل منها');
  });

  it('accepts a conversion from the display unit when the stock unit differs', () => {
    expect(productFormSchema.safeParse({
      ...valid, unit: 'box', baseUnit: 'pcs', uomConversions: [{ fromUnit: 'box', factor: 12 }],
    }).success).toBe(true);
  });

  it('rejects a zero conversion factor', () => {
    expect(messagesOf({ ...valid, uomConversions: [{ fromUnit: 'جرام', factor: 0 }] }))
      .toContain('معامل التحويل يجب أن يكون أكبر من صفر');
  });
});

describe('productImportSchema', () => {
  it('tolerates a row without an item type (bulk import from Excel)', () => {
    expect(productImportSchema.safeParse({ ...valid, itemType: undefined }).success).toBe(true);
  });

  it('enforces cross-field validation for provided import values', () => {
    expect(productImportSchema.safeParse({ ...valid, itemType: undefined, packageUnit: 'box' }).success).toBe(false);
    expect(productImportSchema.safeParse({
      ...valid, itemType: undefined, uomConversions: [{ fromUnit: 'كجم', factor: 1000 }],
    }).success).toBe(false);
  });

  it('still enforces the required columns', () => {
    expect(productImportSchema.safeParse({ ...valid, name: '' }).success).toBe(false);
  });
});
