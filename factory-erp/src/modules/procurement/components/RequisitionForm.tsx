import { useMemo } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, TextAreaField, SelectField } from '../../../components/forms';
import { unitOptions, departmentOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
import { purchasePriceOf, purchasePriceSource } from '../../../lib/purchasePrice';
import { requisitionFormSchema, type RequisitionFormData } from '../../../schemas/requisitionSchema';
import type { Product } from '../../../types/firebase/products';
import { ensureOption, productOption, type SelectOption } from '../../../lib/selectLabels';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { productsService } from '../../../services/ProductsService';

interface RequisitionFormProps {
  defaultValues?: Partial<RequisitionFormData>;
  onSave: (data: RequisitionFormData) => void;
  isLoading?: boolean;
  productOptions: SelectOption[];
  products: Product[];
}

export function RequisitionForm({ defaultValues, onSave, isLoading, productOptions, products }: RequisitionFormProps) {
  const { register, handleSubmit, control, watch, setValue, formState: { errors } } = useForm<RequisitionFormData>({
    resolver: zodResolver(requisitionFormSchema),
    defaultValues: {
      department: '',
      notes: '',
      items: [],
      ...defaultValues,
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const items = watch('items');
  const grandTotal = (items ?? []).reduce((s, it) => s + (Number(it?.totalPrice) || 0), 0);

  // The product picker read is capped, so a held line product can sit off the
  // loaded page; resolve it by id or the row shows its placeholder and the id is
  // lost on the next save.
  const mergedProducts = useSelectedReferences({
    rows: products,
    ids: items?.map((item) => item?.productId) ?? [],
    service: productsService,
    collection: 'products',
  });
  const productSelectOptions = useMemo(
    () => mergedProducts.reduce<SelectOption[]>((acc, p) => ensureOption(acc, productOption(p)), productOptions),
    [mergedProducts, productOptions],
  );

  /**
   * A fresh line starts UNPRICED, not priced at 0 — see
   * `purchaseOrderFormSchema` for why a seeded 0 is worse than a blank. A
   * requisition converted to a purchase order copies this price, and the
   * conversion path does not re-validate, so a zero here became a zero-priced
   * purchase order.
   */
  const handleAddItem = () => {
    append({
      productId: '',
      productCode: '',
      productName: '',
      quantity: 1,
      unit: '',
      totalPrice: 0,
    });
  };

  /**
   * Seed the line from the picked product's PURCHASE cost.
   *
   * The price used to be `product.unitPrice` — the RETAIL price — and a
   * requisition's line price is carried verbatim into the purchase order it
   * becomes, so the sales margin travelled into the purchase chain too.
   *
   * Re-selection is guarded the way `BomForm` guards a component cost: a price
   * the user typed is preserved; a price we seeded is replaced.
   */
  const handleProductSelect = (index: number, productId: string) => {
    const product = mergedProducts.find((p) => p.id === productId);
    if (!product) return;
    const previousId = items?.[index]?.productId ?? '';
    const previousAutoPrice = purchasePriceOf(mergedProducts.find((p) => p.id === previousId));
    const currentPrice = Number(items?.[index]?.unitPrice);
    const stillAutoFilled =
      previousAutoPrice != null && Number.isFinite(currentPrice) && Math.abs(currentPrice - previousAutoPrice) < 0.005;

    setValue(`items.${index}.productId`, product.id);
    setValue(`items.${index}.productCode`, product.code);
    setValue(`items.${index}.productName`, product.name);
    setValue(`items.${index}.unit`, product.unit);

    const seeded = purchasePriceOf(product);
    if (seeded != null && (currentPrice <= 0 || !Number.isFinite(currentPrice) || stillAutoFilled)) {
      setValue(`items.${index}.unitPrice`, seeded);
      const qty = items?.[index]?.quantity ?? 1;
      setValue(`items.${index}.totalPrice`, qty * seeded);
    } else if (seeded == null && stillAutoFilled) {
      setValue(`items.${index}.unitPrice`, undefined);
      setValue(`items.${index}.totalPrice`, 0);
    }
  };

  const handleQuantityChange = (index: number, qty: number) => {
    const unitPrice = items?.[index]?.unitPrice ?? 0;
    setValue(`items.${index}.totalPrice`, qty * unitPrice);
  };

  /** Lines with no usable price. */
  const unpricedLines = (items ?? [])
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => !(Number(it?.unitPrice) > 0) && !!it?.productId)
    .map(({ i }) => i);
  const unpricedLabels = (indices: number[]): string =>
    indices
      .map((i) => items?.[i]?.productName || items?.[i]?.productCode || `البند ${i + 1}`)
      .join('، ');

  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4">
      <div className="grid grid-cols-1 gap-4">
        <SelectField
          label="القسم"
          options={departmentOptions}
          placeholder="اختر القسم..."
          error={errors.department?.message}
          {...register('department')}
        />
      </div>
      <TextAreaField
        label="ملاحظات"
        error={errors.notes?.message}
        {...register('notes')}
      />

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-sm font-medium">بنود الطلب</label>
          <button
            type="button"
            onClick={handleAddItem}
            className="text-xs text-blue-600 hover:underline"
          >
            + إضافة عنصر
          </button>
        </div>
        {/* `grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_80px_80px_100px_100px_auto]`.
            The bare six-track template was 468px of non-negotiable width inside
            a `max-w-2xl` FormDialog whose body is only ~240px at a 320px
            viewport — the `1fr` product column collapsed to 0 and the quantity /
            unit-price / total fields were clipped and unreachable. The original
            one-line-per-item layout is preserved from `lg` up.

            This comment must stay OUTSIDE the arrow function's parenthesised
            return: a JSX comment inside those parens is a second expression,
            which is a hard syntax error. */}
        {fields.map((field, index) => (
          <div key={field.id} className="grid grid-cols-1 items-end gap-2 rounded-warm border p-3 sm:grid-cols-2 lg:grid-cols-[1fr_80px_80px_100px_100px_auto]">
            <div>
              <SelectField
                label="المنتج"
                options={productSelectOptions}
                placeholder="اختر..."
                error={errors.items?.[index]?.productId?.message}
                value={items?.[index]?.productId ?? ''}
                onChange={(e) => handleProductSelect(index, e.target.value)}
              />
            </div>
            <div>
              <TextField
                label="الكمية"
                type="number"
                step="any"
                {...register(`items.${index}.quantity`, {
                  ...registerNumber,
                  onChange: (e) => handleQuantityChange(index, Number(e.target.value)),
                })}
                error={errors.items?.[index]?.quantity?.message}
              />
            </div>
            <div>
              <SelectField
                label="الوحدة"
                options={unitOptions}
                {...register(`items.${index}.unit`)}
                error={errors.items?.[index]?.unit?.message}
              />
            </div>
            <div>
              <TextField
                label="سعر الوحدة"
                type="number"
                step="any"
                {...register(`items.${index}.unitPrice`, {
                  ...registerNumber,
                  onChange: (e) => {
                    const price = Number(e.target.value);
                    const qty = items?.[index]?.quantity ?? 1;
                    setValue(`items.${index}.totalPrice`, qty * price);
                  },
                })}
                error={errors.items?.[index]?.unitPrice?.message}
                placeholder={(() => {
                  const seeded = purchasePriceOf(mergedProducts.find((p) => p.id === items?.[index]?.productId));
                  return seeded != null ? String(seeded) : 'أدخل السعر';
                })()}
                hint={(() => {
                  const product = mergedProducts.find((p) => p.id === items?.[index]?.productId);
                  if (!product) return undefined;
                  const source = purchasePriceSource(product);
                  if (source === 'cost') return 'تكلفة المنتج (سعر الشراء)';
                  if (source === 'sale') return 'المنتج بلا تكلفة مخزنية — المعروض سعر البيع';
                  return 'المنتج بلا سعر مسجل — أدخل سعر الشراء يدويًا';
                })()}
              />
            </div>
            <div>
              <TextField
                label="الإجمالي"
                type="number"
                step="any"
                {...register(`items.${index}.totalPrice`, registerNumber)}
                error={errors.items?.[index]?.totalPrice?.message}
                readOnly
              />
            </div>
            <button
              type="button"
              onClick={() => remove(index)}
              className="mb-1 text-sm text-red-500 hover:underline"
            >
              إزالة
            </button>
          </div>
        ))}
        {unpricedLines.length > 0 && (
          <p role="alert" className="text-sm text-light-error dark:text-dark-error">
            بنود بلا سعر شراء: {unpricedLabels(unpricedLines)} — سعر الوحدة مطلوب لكل بند قبل الحفظ.
          </p>
        )}
        {errors.items?.message && (
          <p className="text-sm text-red-500">{errors.items.message}</p>
        )}
        {/* `flex-wrap` + `gap-x-2` so the long Arabic label and the figure stack
            instead of the figure being pushed out of a 240px dialog body. */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-warm border bg-muted/30 px-3 py-2 text-sm">
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجمالي التقديري للطلب ({fields.length} بنود)</span>
          <span className="font-bold">
            <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{grandTotal}</bdi>
          </span>
        </div>
      </div>

      <div className="flex justify-end gap-3">
        <button
          type="submit"
          disabled={isLoading}
          className="rounded-warm bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-medium text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-container dark:hover:bg-dark-primary-container disabled:opacity-50"
        >
          {isLoading ? 'جاري الحفظ...' : 'حفظ'}
        </button>
      </div>
    </form>
  );
}
