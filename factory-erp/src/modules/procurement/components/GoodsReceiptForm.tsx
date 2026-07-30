import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { SelectField, TextAreaField } from '../../../components/forms';
import { goodsReceiptFormSchema, type GoodsReceiptFormData } from '../../../schemas/goodsReceiptSchema';

interface GoodsReceiptFormProps {
  defaultValues?: Partial<GoodsReceiptFormData>;
  onSave: (data: GoodsReceiptFormData) => void;
  isLoading?: boolean;
  purchaseOrderOptions: { value: string; label: string }[];
  warehouseOptions: { value: string; label: string }[];
}

export function GoodsReceiptForm({ defaultValues, onSave, isLoading, purchaseOrderOptions, warehouseOptions }: GoodsReceiptFormProps) {
  const { register, handleSubmit, formState: { errors } } = useForm<GoodsReceiptFormData>({
    resolver: zodResolver(goodsReceiptFormSchema),
    defaultValues: {
      purchaseOrderId: '',
      warehouseId: '',
      notes: '',
      items: [],
      ...defaultValues,
    },
  });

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
        label="المستودع"
        options={warehouseOptions}
        placeholder="اختر المستودع"
        error={errors.warehouseId?.message}
        {...register('warehouseId')}
      />
      <TextAreaField
        label="ملاحظات"
        error={errors.notes?.message}
        {...register('notes')}
      />
      {errors.items?.message && (
        <p className="text-sm text-red-500">{errors.items.message}</p>
      )}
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
