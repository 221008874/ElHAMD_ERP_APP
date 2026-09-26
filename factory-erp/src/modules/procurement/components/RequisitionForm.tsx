import { useMemo } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, TextAreaField, SelectField } from '../../../components/forms';
import { unitOptions, departmentOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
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
        {fields.map((field, index) => (
          <div key={field.id} className="grid grid-cols-[1fr_80px_80px_100px_100px_auto] items-end gap-2 rounded-md border p-3">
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
        <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2 text-sm">
          <span className="text-muted-foreground">الإجمالي التقديري للطلب ({fields.length} بنود)</span>
          <span className="font-bold">{grandTotal}</span>
        </div>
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
