import { z } from 'zod';

/** Unit names compare the way `UomService` compares them. */
const normUnit = (unit: string) => unit.trim().toLowerCase();

/**
 * A price in the company's currency: a real, finite, non-negative amount.
 *
 * `.finite()` matters: an empty number input registered with `valueAsNumber`
 * yields `NaN`, and `NaN` satisfies neither `min(0)` nor any other bound, so
 * without it the message would be the generic "required" one.
 */
const money = (label: string) =>
  z.number({ message: `${label} مطلوب` }).finite(`${label} غير صالح`).min(0, `${label} يجب أن يكون صفراً أو أكثر`);

const productBaseSchema = z.object({
  code: z.string().trim().min(1, 'الكود مطلوب').max(64, 'الكود طويل جداً'),
  // `.trim()` before `.min()`: a name of spaces passed the old `.min(1)`.
  name: z.string().trim().min(1, 'الاسم مطلوب').max(160, 'الاسم طويل جداً'),
  categoryId: z.string().min(1, 'الفئة مطلوبة'),
  unit: z.string().min(1, 'الوحدة مطلوبة'),
  /**
   * Base (stock) unit. Optional: absent means "same as `unit`" for legacy rows.
   * Exposed because inventory draws and production completion resolve every
   * recipe unit against it (`UomService`); without a UI the conversion data
   * could only be set by a direct database write.
   */
  baseUnit: z.string().optional(),
  /** Alternate-unit → base-unit conversions (quantityInBase = qty × factor). */
  uomConversions: z.array(z.object({
    fromUnit: z.string().trim().min(1, 'الوحدة مطلوبة'),
    factor: z.number({ message: 'أدخل معامل تحويل صحيح' }).finite('معامل التحويل غير صالح').positive('معامل التحويل يجب أن يكون أكبر من صفر'),
  })).optional(),
  supplierId: z.string().optional(),
  unitPrice: money('سعر الوحدة'),
  costPrice: money('تكلفة الوحدة'),
  abcClass: z.enum(['A', 'B', 'C']).optional(),
  /** Material consumption timing for production orders. Defaults to 'backward'. */
  flushingMethod: z.enum(['manual', 'forward', 'backward']).optional(),
  /** Manufacturing batch unit: production output unit, separate from stock unit. */
  batchUnit: z.string().trim().max(64, 'وحدة الدفعة طويلة جداً').optional(),
  /**
   * What the item is in the material flow. Required: it is what keeps raw
   * materials out of the finished-product pickers (and vice versa). Legacy
   * documents without it stay selectable everywhere until re-saved.
   */
  itemType: z.enum(['raw_material', 'semi_finished', 'finished_product'], {
    message: 'نوع الصنف مطلوب (مادة خام / نصف مصنّع / منتج نهائي)',
  }),
  description: z.string().max(1000, 'الوصف طويل جداً').optional(),
  barcode: z
    .string()
    .trim()
    .max(64, 'الباركود طويل جداً')
    .refine((value) => !/\s/.test(value), 'الباركود لا يحتوي مسافات')
    .optional(),
  notes: z.string().max(2000, 'الملاحظات طويلة جداً').optional(),
  packageSize: z.number({ message: 'الرجاء إدخال حجم صحيح' }).finite('حجم العبوة غير صالح').positive('حجم العبوة يجب أن يكون أكبر من صفر').optional(),
  packageUnit: z.string().trim().max(64, 'اسم العبوة طويل جداً').optional(),
});

/**
 * Cross-field rules for the product form.
 *
 * These MIRROR the service boundary (`uomValidation.assertUomCoherent`, and the
 * warehouse hold rules) so the operator sees the problem in the field while
 * typing instead of getting a save-time refusal after filling the form. The
 * service stays authoritative.
 */
function refineProduct(data: Omit<z.infer<typeof productBaseSchema>, 'itemType'>, ctx: z.RefinementCtx): void {
  // A pack label without a pack size has no meaning (and the pack cost sheet
  // would divide by nothing).
  if (data.packageUnit && data.packageSize == null) {
    ctx.addIssue({
      path: ['packageSize'],
      code: 'custom',
      message: 'أدخل حجم العبوة عند تحديد اسم العبوة',
    });
  }

  const stockUnits = new Set([normUnit(data.baseUnit?.trim() || data.unit)]);
  const seen = new Set<string>();
  (data.uomConversions ?? []).forEach((conversion, index) => {
    const from = normUnit(conversion.fromUnit);
    if (stockUnits.has(from)) {
      ctx.addIssue({
        path: ['uomConversions', index, 'fromUnit'],
        code: 'custom',
        message: 'هذه هي وحدة المخزون نفسها — لا حاجة لتحويل منها',
      });
    }
    if (seen.has(from)) {
      ctx.addIssue({
        path: ['uomConversions', index, 'fromUnit'],
        code: 'custom',
        message: 'يوجد تحويل مكرر من هذه الوحدة',
      });
    }
    seen.add(from);
  });
}

/** The form contract: base fields plus the cross-field rules. */
export const productFormSchema = productBaseSchema.superRefine(refineProduct);

/**
 * The bulk-import contract: same field rules, but the item type may be absent
 * (an Excel file does not carry it; imported rows stay unclassified and
 * selectable everywhere); supplied fields retain the form's cross-field rules.
 */
export const productImportSchema = productBaseSchema.partial({ itemType: true }).superRefine(refineProduct);

export type ProductFormData = z.infer<typeof productFormSchema>;
