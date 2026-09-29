import { Fragment, useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import type { SelectOption } from '../../../lib/selectLabels';
import { unitOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
import { goodsReceiptFormSchema, type GoodsReceiptFormData } from '../../../schemas/goodsReceiptSchema';
import type { Product } from '../../../types/firebase/products';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { costCenterService } from '../../../services/CostCenterService';
import { productsService } from '../../../services/ProductsService';
import { costCenterOption, ensureOption, productOption } from '../../../lib/selectLabels';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';

/** Display-only PO context for the receipt form (no payload effect). */
export interface PoLineHint {
  productId: string;
  quantity: number;
  unit: string;
}

export interface PoDisplayHint {
  supplierName?: string;
  expectedDelivery?: string;
  itemsCount?: number;
  total?: number;
  lines: PoLineHint[];
}

interface GoodsReceiptFormProps {
  defaultValues?: Partial<GoodsReceiptFormData>;
  onSave: (data: GoodsReceiptFormData) => void;
  isLoading?: boolean;
  purchaseOrderOptions: SelectOption[];
  warehouseOptions: { value: string; label: string }[];
  productOptions: SelectOption[];
  products: Product[];
  inheritedCostCenterFrom?: string;
  /** Read-only PO context keyed by PO id (supplier/delivery/ordered lines). */
  poHints?: Record<string, PoDisplayHint>;
}

export function GoodsReceiptForm({ defaultValues, onSave, isLoading, purchaseOrderOptions, warehouseOptions, productOptions, products, inheritedCostCenterFrom, poHints }: GoodsReceiptFormProps) {
  const defaultWarehouseId = useDefaultWarehouseId();
  const { register, handleSubmit, control, watch, setValue, getValues, formState: { errors } } = useForm<GoodsReceiptFormData>({
    resolver: zodResolver(goodsReceiptFormSchema),
    defaultValues: {
      purchaseOrderId: '',
      // System default warehouse (General Settings); explicit props still win.
      warehouseId: defaultWarehouseId ?? '',
      costCenterId: '',
      notes: '',
      items: [],
      ...defaultValues,
    },
  });

  // Settings may resolve after mount — prefill once known, never overriding a choice.
  useEffect(() => {
    if (defaultWarehouseId && !getValues('warehouseId')) {
      setValue('warehouseId', defaultWarehouseId);
    }
  }, [defaultWarehouseId, getValues, setValue]);

  const [costCenterSearch, setCostCenterSearch] = useState('');
  const { data: costCenters } = useCostCenterList({ pageSize: 200, search: costCenterSearch });
  // The picker read is capped, so a held cost centre (inherited from the PO, or
  // picked earlier) can sit off the page; resolve it by id or the field renders
  // its placeholder and silently drops the inherited value.
  const costCenterRows = useSelectedReferences({
    rows: costCenters?.data,
    ids: [watch('costCenterId'), inheritedCostCenterFrom],
    service: costCenterService,
    collection: 'costCenters',
  });
  const costCenterOptions = costCenterRows.map((c) => costCenterOption(c));

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const items = watch('items');
  const selectedPoId = watch('purchaseOrderId');
  const poHint = selectedPoId ? poHints?.[selectedPoId] : undefined;

  // A line product outside the loaded page must still show its label.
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

  const handleAddItem = () => {
    append({
      productId: '',
      productCode: '',
      productName: '',
      quantity: 1,
      unit: '',
      unitPrice: 0,
      totalPrice: 0,
    });
  };

  const handleProductSelect = (index: number, productId: string) => {
    const product = mergedProducts.find((p) => p.id === productId);
    if (product) {
      setValue(`items.${index}.productId`, product.id);
      setValue(`items.${index}.productCode`, product.code);
      setValue(`items.${index}.productName`, product.name);
      setValue(`items.${index}.unit`, product.unit);
      setValue(`items.${index}.unitPrice`, product.unitPrice);
      const qty = items?.[index]?.quantity ?? 1;
      setValue(`items.${index}.totalPrice`, qty * product.unitPrice);
    }
  };

  const handleQuantityChange = (index: number, qty: number) => {
    const unitPrice = items?.[index]?.unitPrice ?? 0;
    setValue(`items.${index}.totalPrice`, qty * unitPrice);
  };

  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4">
      <SelectField
        label="أمر الشراء"
        options={purchaseOrderOptions}
        placeholder="اختر أمر الشراء"
        error={errors.purchaseOrderId?.message}
        {...register('purchaseOrderId')}
      />
      {poHint && (
        <div className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">
          <div>المورد: {poHint.supplierName ?? '—'} · التسليم المتوقع: {poHint.expectedDelivery ?? '—'}</div>
          <div>الأصناف: {poHint.itemsCount ?? poHint.lines.length} · إجمالي الأمر: {poHint.total ?? '—'}</div>
          <div>الكميات المستلمة سابقاً لهذا الأمر غير معروضة في النموذج — تحقق من المتبقي قبل الحفظ.</div>
        </div>
      )}
      <SelectField
        label="Cost Center"
        options={costCenterOptions}
        placeholder="اختر مركز التكلفة (اختياري)"
        error={errors.costCenterId?.message}
        onSearchChange={setCostCenterSearch}
        value={watch('costCenterId') ?? ''}
        onChange={(e) => setValue('costCenterId', e.target.value)}
      />
      {inheritedCostCenterFrom && defaultValues?.costCenterId ? (
        <p className="text-xs text-muted-foreground">Inherited from {inheritedCostCenterFrom}</p>
      ) : null}
      <SelectField
        label="المستودع"
        options={warehouseOptions}
        placeholder="اختر المستودع"
        error={errors.warehouseId?.message}
        {...register('warehouseId')}
      />
      <ProgressiveDisclosure label="More details">
        <TextAreaField
          label="ملاحظات"
          error={errors.notes?.message}
          {...register('notes')}
        />
      </ProgressiveDisclosure>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-sm font-medium">بنود الاستلام</label>
          <button
            type="button"
            onClick={handleAddItem}
            className="text-xs text-blue-600 hover:underline"
          >
            + إضافة عنصر
          </button>
        </div>
        <p className="text-xs text-muted-foreground">رقم التشغيلة والتسلسلي وتاريخ الانتهاء اختيارية لكل بند (تُستخدم لتتبع الدفعات).</p>
        {fields.map((field, index) => {
          const lineProductId = items?.[index]?.productId ?? '';
          const ordered = lineProductId ? poHint?.lines.find((l) => l.productId === lineProductId) : undefined;
          const enteredQty = items?.[index]?.quantity ?? 0;
          return (
          <Fragment key={field.id}>
          {/* `grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_80px_80px_100px_100px_auto]`.
              The bare six-track template was 468px of non-negotiable width (360px
              of fixed tracks + 40px of gaps + 24px of padding + ~44px for the
              remove button) inside a `max-w-2xl` FormDialog whose body is only
              ~240px at a 320px viewport: the `1fr` product column collapsed to 0
              and every numeric field was clipped and unreachable. One column per
              field below `sm`, two at `sm`, and the original one-line-per-item
              layout from `lg` up. `items-end` is kept on every step so the
              labels/controls of a wrapped row still baseline-align. */}
          <div className="grid grid-cols-1 items-end gap-2 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-[1fr_80px_80px_100px_100px_auto]">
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
          {/* Same reason as the row above. The optional lot / serial / expiry
              grid was `grid-cols-3` with no responsive variant, and a native
              `type="date"` control carries a large intrinsic minimum width, so
              at a 66px track it was clipped with no way to scroll to it. */}
          <div className="grid grid-cols-1 items-end gap-2 rounded-md border border-dashed p-3 sm:grid-cols-3">
            <div>
              <TextField
                label="رقم التشغيلة (اختياري)"
                placeholder="LOT-..."
                {...register(`items.${index}.lotNumber`)}
                error={errors.items?.[index]?.lotNumber?.message}
              />
            </div>
            <div>
              <TextField
                label="الرقم التسلسلي (اختياري)"
                placeholder="SN-..."
                {...register(`items.${index}.serialNumber`)}
                error={errors.items?.[index]?.serialNumber?.message}
              />
            </div>
            <div>
              <TextField
                label="تاريخ الانتهاء (اختياري)"
                type="date"
                {...register(`items.${index}.expiryDate`)}
                error={errors.items?.[index]?.expiryDate?.message}
              />
            </div>
          </div>
          {ordered && (
            <p className="-mt-1 text-xs text-muted-foreground">المطلوب في أمر الشراء: {ordered.quantity} {ordered.unit}</p>
          )}
          {ordered && enteredQty > ordered.quantity && (
            <p className="-mt-1 text-xs text-amber-700">تنبيه: الكمية تتجاوز المطلوب في أمر الشراء — تحقق قبل الحفظ.</p>
          )}
          </Fragment>
          );
        })}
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
  );
}
