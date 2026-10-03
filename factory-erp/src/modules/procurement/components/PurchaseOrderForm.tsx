import { useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { unitOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
import { purchaseOrderFormSchema, type PurchaseOrderFormData } from '../../../schemas/purchaseOrderSchema';
import type { Product } from '../../../types/firebase/products';
import { supplierPaymentTermsLabel, type Supplier } from '../../../types/firebase/suppliers';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { costCenterService } from '../../../services/CostCenterService';
import { suppliersService } from '../../../services/SuppliersService';
import { productsService } from '../../../services/ProductsService';
import { costCenterOption, ensureOption, productOption, supplierOption, type SelectOption } from '../../../lib/selectLabels';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';

interface PurchaseOrderFormProps {
  defaultValues?: Partial<PurchaseOrderFormData>;
  onSave: (data: PurchaseOrderFormData) => void;
  isLoading?: boolean;
  supplierOptions: SelectOption[];
  productOptions: SelectOption[];
  products: Product[];
  /** DISPLAY ONLY: full supplier records for commercial context (terms/currency). */
  suppliers?: Supplier[];
  /** DISPLAY ONLY: approved requisitions for the existing requisitionId field. */
  requisitionOptions?: { value: string; label: string }[];
  /** DISPLAY ONLY: active warehouses for the optional receiving-warehouse field. */
  warehouseOptions?: { value: string; label: string }[];
}

export function PurchaseOrderForm({ defaultValues, onSave, isLoading, supplierOptions, productOptions, products, suppliers, requisitionOptions, warehouseOptions }: PurchaseOrderFormProps) {
  const defaultWarehouseId = useDefaultWarehouseId();
  const { register, handleSubmit, control, watch, setValue, getValues, formState: { errors } } = useForm<PurchaseOrderFormData>({
    resolver: zodResolver(purchaseOrderFormSchema),
    defaultValues: {
      supplierId: '',
      costCenterId: '',
      requisitionId: '',
      // System default warehouse (General Settings); explicit props still win.
      warehouseId: defaultWarehouseId ?? '',
      expectedDelivery: '',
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
  // The picker read is capped, so the held cost centre can sit off the page;
  // resolve it by id or the field would render its placeholder and lose the value.
  const costCenterRows = useSelectedReferences({
    rows: costCenters?.data,
    ids: [watch('costCenterId')],
    service: costCenterService,
    collection: 'costCenters',
  });
  const costCenterOptions = costCenterRows.map((c) => costCenterOption(c));

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const items = watch('items');
  const supplierId = watch('supplierId');
  const selectedSupplier = (suppliers ?? []).find((s) => s.id === supplierId) ?? null;

  // Same off-page problem for the two row-level pickers: a line product (or the
  // supplier) outside the loaded page must still show its label.
  const mergedProducts = useSelectedReferences({
    rows: products,
    ids: items?.map((item) => item?.productId) ?? [],
    service: productsService,
    collection: 'products',
  });
  const mergedSuppliers = useSelectedReferences({
    rows: suppliers,
    ids: [supplierId],
    service: suppliersService,
    collection: 'suppliers',
  });
  const supplierSelectOptions = useMemo(
    () => mergedSuppliers.reduce<SelectOption[]>((acc, s) => ensureOption(acc, supplierOption(s)), supplierOptions),
    [mergedSuppliers, supplierOptions],
  );
  const productSelectOptions = useMemo(
    () => mergedProducts.reduce<SelectOption[]>((acc, p) => ensureOption(acc, productOption(p)), productOptions),
    [mergedProducts, productOptions],
  );

  const supplierTerms = selectedSupplier
    ? supplierPaymentTermsLabel(selectedSupplier.paymentTerms, selectedSupplier.paymentTermsText)
    : '';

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
        label="المورد"
        options={supplierSelectOptions}
        placeholder="اختر المورد..."
        error={errors.supplierId?.message}
        {...register('supplierId')}
      />
      {selectedSupplier ? (
        <div className="rounded-md border bg-muted/30 p-2 text-xs text-muted-foreground">
          <span>شروط الدفع: {supplierTerms || '—'}</span>
          <span> · العملة: {selectedSupplier.currency || '—'}</span>
        </div>
      ) : null}
      {requisitionOptions !== undefined ? (
        <SelectField
          label="طلب الاحتياج"
          options={requisitionOptions}
          placeholder="اختر طلب الاحتياج المعتمد (اختياري)"
          error={errors.requisitionId?.message}
          {...register('requisitionId')}
        />
      ) : null}
      <SelectField
        label="مركز التكلفة"
        options={costCenterOptions}
        placeholder="اختر مركز التكلفة (اختياري)"
        error={errors.costCenterId?.message}
        onSearchChange={setCostCenterSearch}
        {...register('costCenterId')}
      />
      {warehouseOptions !== undefined ? (
        <SelectField
          label="المستودع"
          options={warehouseOptions}
          placeholder="اختر المستودع (اختياري)"
          error={errors.warehouseId?.message}
          {...register('warehouseId')}
        />
      ) : null}
      <TextField
        label="التسليم المتوقع"
        type="date"
        error={errors.expectedDelivery?.message}
        {...register('expectedDelivery')}
      />
      <ProgressiveDisclosure label="تفاصيل إضافية">
        <TextAreaField
          label="ملاحظات"
          error={errors.notes?.message}
          {...register('notes')}
        />
      </ProgressiveDisclosure>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-sm font-medium">بنود أمر الشراء</label>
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
          <div key={field.id} className="grid grid-cols-1 items-end gap-2 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-[1fr_80px_80px_100px_100px_auto]">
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
        ))}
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
