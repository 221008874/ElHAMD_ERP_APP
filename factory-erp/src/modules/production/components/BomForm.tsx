import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { registerNumber } from '../../../lib/formNumber';
import { bomFormSchema, type BomFormData } from '../../../schemas/bomSchema';

interface BomFormProps {
  defaultValues?: Partial<BomFormData>;
  onSave: (data: BomFormData) => void;
  isLoading?: boolean;
  productOptions: { value: string; label: string }[];
}

export function BomForm({ defaultValues, onSave, isLoading, productOptions }: BomFormProps) {
  const { register, handleSubmit, control, formState: { errors } } = useForm<BomFormData>({
    resolver: zodResolver(bomFormSchema),
    defaultValues: {
      productId: '',
      name: '',
      version: '1.0',
      notes: '',
      items: [],
      ...defaultValues,
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });

  const handleAddItem = () => {
    append({ productId: '', productCode: '', productName: '', quantity: 1, unit: 'pcs', unitCost: 0 });
  };

  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4">
      <SelectField
        label="المنتج"
        options={productOptions}
        placeholder="اختر المنتج"
        error={errors.productId?.message}
        {...register('productId')}
      />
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
          <div key={field.id} className="flex items-end gap-2 rounded-md border p-3">
            <div className="flex-1">
              <TextField
                label="رقم المنتج"
                {...register(`items.${index}.productId`)}
                error={errors.items?.[index]?.productId?.message}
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
              <TextField
                label="الوحدة"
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
                onClick={() => remove(index)}
                className="mb-1 text-sm text-red-500 hover:underline"
              >
                إزالة
              </button>
            )}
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
