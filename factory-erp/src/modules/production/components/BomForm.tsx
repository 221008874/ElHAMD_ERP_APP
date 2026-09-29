import { useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import type { SelectOption } from '../../../lib/selectLabels';
import { ensureOption, productOption } from '../../../lib/selectLabels';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { productsService } from '../../../services/ProductsService';
import { unitOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
import { fmtCurrency, fmtNum } from '../../../lib/arLocale';
import { bomFormSchema, type BomFormData } from '../../../schemas/bomSchema';
import type { Product } from '../../../types/firebase/products';

interface BomFormProps {
  defaultValues?: Partial<BomFormData>;
  onSave: (data: BomFormData) => void;
  isLoading?: boolean;
  productOptions: SelectOption[];
  products: Product[];
  warehouseOptions?: SelectOption[];
  /** Active BOM version per parent productId (display-only duplicate warning). */
  activeBomVersionByProduct?: Map<string, string>;
}

export function BomForm({ defaultValues, onSave, isLoading, productOptions, products, warehouseOptions = [], activeBomVersionByProduct }: BomFormProps) {
  const { register, handleSubmit, control, watch, setValue, formState: { errors } } = useForm<BomFormData>({
    resolver: zodResolver(bomFormSchema),
    defaultValues: {
      productId: '',
      name: '',
      version: '1.0',
      notes: '',
      plantId: '',
      effectiveFrom: '',
      effectiveTo: '',
      items: [],
      ...defaultValues,
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const [removeIndex, setRemoveIndex] = useState<number | null>(null);
  const items = watch('items');
  const chosenProductId = watch('productId');

  // The product picker read is capped, so the held parent product or any held
  // line product can sit off the loaded page; resolve those by id or the field
  // renders its placeholder and the value is lost on the next save.
  const mergedProducts = useSelectedReferences({
    rows: products,
    ids: [chosenProductId, ...(items ?? []).map((item) => item?.productId)],
    service: productsService,
    collection: 'products',
  });
  const productSelectOptions = useMemo(
    () => mergedProducts.reduce<SelectOption[]>((acc, p) => ensureOption(acc, productOption(p)), productOptions),
    [mergedProducts, productOptions],
  );
  const removeLabel =
    removeIndex != null
      ? items?.[removeIndex]?.productName || items?.[removeIndex]?.productCode || `البند ${removeIndex + 1}`
      : '';
  const activeVersion = chosenProductId ? activeBomVersionByProduct?.get(chosenProductId) : undefined;

  const wasteAdjustedQty = (index: number) => {
    const it = items?.[index];
    const qty = Number(it?.quantity) || 0;
    const waste = Number(it?.wastePercentage) || 0;
    return qty * (1 + waste / 100);
  };
  // Waste-inclusive, matching the total the service derives and stores
  // (quantity × unitCost × (1 + waste%)). The displayed total used to exclude
  // waste, so it never matched the stored figure for any BOM with a waste
  // percentage and the list, cost sheet and revision dialog all disagreed.
  const lineTotal = (index: number) => {
    const it = items?.[index];
    const cost = (Number(it?.quantity) || 0) * (Number(it?.unitCost) || 0);
    const waste = Number(it?.wastePercentage) || 0;
    return cost * (1 + waste / 100);
  };
  const bomTotal = (items ?? []).reduce((s, _, i) => s + lineTotal(i), 0);

  const handleRemoveItem = (index: number) => {
    setRemoveIndex(index);
  };

  const handleAddItem = () => {
    append({ productId: '', productCode: '', productName: '', quantity: 1, unit: 'قطعة', unitCost: 0 });
  };

  const handleProductSelect = (index: number, productId: string) => {
    const product = mergedProducts.find((p) => p.id === productId);
    if (product) {
      setValue(`items.${index}.productId`, product.id);
      setValue(`items.${index}.productCode`, product.code);
      setValue(`items.${index}.productName`, product.name);
      setValue(`items.${index}.unit`, product.unit);
    }
  };

  return (
    <>
    <form onSubmit={handleSubmit(onSave)} className="space-y-4">
      <SelectField
        label="المنتج"
        options={productSelectOptions}
        placeholder="اختر المنتج"
        error={errors.productId?.message}
        {...register('productId')}
      />
      {activeVersion && (
        <p role="note" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          تنبيه: هذا المنتج لديه قائمة مواد نشطة (الإصدار {activeVersion}). راجع الحاجة قبل إنشاء نسخة جديدة.
        </p>
      )}
      <TextField
        label="اسم القائمة"
        error={errors.name?.message}
        {...register('name')}
      />
      <TextField
        label="الإصدار"
        error={errors.version?.message}
        {...register('version')}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label="المصنع / المستودع (اختياري)"
          options={[{ value: '', label: 'عام — كل المصانع' }, ...warehouseOptions]}
          error={errors.plantId?.message}
          {...register('plantId')}
        />
        <TextField
          label="ساري من"
          type="date"
          error={errors.effectiveFrom?.message}
          {...register('effectiveFrom')}
        />
        <TextField
          label="ساري حتى"
          type="date"
          error={errors.effectiveTo?.message}
          {...register('effectiveTo')}
        />
      </div>
      <TextAreaField
        label="ملاحظات"
        error={errors.notes?.message}
        {...register('notes')}
      />

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-sm font-medium">عناصر القائمة</label>
          <button
            type="button"
            onClick={handleAddItem}
            className="text-xs text-blue-600 hover:underline"
          >
            + إضافة عنصر
          </button>
        </div>
        {fields.map((field, index) => (
          <div key={field.id}>
          <div className="flex items-end gap-2 rounded-md border p-3">
            <div className="flex-1">
              <SelectField
                label="منتج البند"
                options={productSelectOptions}
                placeholder="اختر المنتج"
                error={errors.items?.[index]?.productId?.message}
                value={items?.[index]?.productId ?? ''}
                onChange={(e) => handleProductSelect(index, e.target.value)}
              />
            </div>
            <div className="w-20">
              <TextField
                label="الكمية"
                type="number"
                step="any"
                {...register(`items.${index}.quantity`, registerNumber)}
                error={errors.items?.[index]?.quantity?.message}
              />
            </div>
            <div className="w-24">
              <SelectField
                label="الوحدة"
                options={unitOptions}
                {...register(`items.${index}.unit`)}
                error={errors.items?.[index]?.unit?.message}
              />
            </div>
            <div className="w-24">
              <TextField
                label="تكلفة الوحدة"
                type="number"
                step="any"
                {...register(`items.${index}.unitCost`, registerNumber)}
                error={errors.items?.[index]?.unitCost?.message}
              />
            </div>
            <div className="w-20">
              <TextField
                label="نسبة الهدر %"
                type="number"
                step="any"
                {...register(`items.${index}.wastePercentage`, registerNumber)}
              />
            </div>
            {fields.length > 1 && (
              <button
                type="button"
                onClick={() => handleRemoveItem(index)}
                className="mb-1 text-sm text-red-500 hover:underline"
              >
                إزالة
              </button>
            )}
          </div>
          <p className="pe-1 text-xs text-muted-foreground">
            {/* C15: `toLocaleString(undefined, …)` had NO locale, so these
                figures followed the browser default while every sibling total
                in the module rendered through the shared ar-EG formatter. Each
                figure+unit pair is now isolated so the neutral space between a
                numeral and an Arabic unit word cannot migrate across the run. */}
            إجمالي السطر: <bdi dir="ltr">{fmtCurrency(lineTotal(index))}</bdi>
            {' '}• الكمية مع الهالك: <bdi dir="ltr">{fmtNum(wasteAdjustedQty(index), { maximumFractionDigits: 3 })} {items?.[index]?.unit ?? ''}</bdi>
          </p>
        </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/30 px-3 py-2 text-sm">
          <span className="text-muted-foreground">إجمالي القائمة (يشمل نسبة الهدر)</span>
          <bdi dir="ltr" className="font-mono font-medium tabular-nums">{fmtCurrency(bomTotal)}</bdi>
        </div>
        <p className="text-xs text-muted-foreground">تحقق من توافر مخزون المكونات قبل الحفظ — لا يفحص النموذج الأرصدة تلقائيًا.</p>
        {errors.items?.message && (
          <p className="text-sm text-red-500">{errors.items.message}</p>
        )}
      </div>

      <div className="flex justify-end gap-3">
        <button
          type="submit"
          disabled={isLoading}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {isLoading ? 'جاري الحفظ...' : 'حفظ'}
        </button>
      </div>
    </form>
    <ConfirmDialog
      open={removeIndex !== null}
      onOpenChange={(open) => { if (!open) setRemoveIndex(null); }}
      title="إزالة البند"
      description={removeIndex !== null ? `حذف "${removeLabel}" من القائمة؟ لا يمكن التراجع بعد الحفظ.` : ''}
      confirmLabel="إزالة"
      variant="destructive"
      onConfirm={() => { if (removeIndex !== null) remove(removeIndex); setRemoveIndex(null); }}
    />
    </>
  );
}
