import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { unitOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
import { goodsReceiptFormSchema, type GoodsReceiptFormData } from '../../../schemas/goodsReceiptSchema';
import type { Product } from '../../../types/firebase/products';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { costCenterOption } from '../../../lib/selectLabels';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';

interface GoodsReceiptFormProps {
  defaultValues?: Partial<GoodsReceiptFormData>;
  onSave: (data: GoodsReceiptFormData) => void;
  isLoading?: boolean;
  purchaseOrderOptions: { value: string; label: string }[];
  warehouseOptions: { value: string; label: string }[];
  productOptions: { value: string; label: string }[];
  products: Product[];
  inheritedCostCenterFrom?: string;
}

export function GoodsReceiptForm({ defaultValues, onSave, isLoading, purchaseOrderOptions, warehouseOptions, productOptions, products, inheritedCostCenterFrom }: GoodsReceiptFormProps) {
  const { register, handleSubmit, control, watch, setValue, formState: { errors } } = useForm<GoodsReceiptFormData>({
    resolver: zodResolver(goodsReceiptFormSchema),
    defaultValues: {
      purchaseOrderId: '',
      warehouseId: '',
      costCenterId: '',
      notes: '',
      items: [],
      ...defaultValues,
    },
  });

  const { data: costCenters } = useCostCenterList({ pageSize: 200 });
  const costCenterOptions = (costCenters?.data ?? []).filter(c => c.isActive).map((c) => costCenterOption(c));

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const items = watch('items');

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
    const product = products.find((p) => p.id === productId);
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
      <SelectField
        label="Cost Center"
        options={costCenterOptions}
        placeholder="اختر مركز التكلفة (اختياري)"
        error={errors.costCenterId?.message}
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
        {fields.map((field, index) => (
          <div key={field.id} className="grid grid-cols-[1fr_80px_80px_100px_100px_auto] items-end gap-2 rounded-md border p-3">
            <div>
              <SelectField
                label="المنتج"
                options={productOptions}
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
