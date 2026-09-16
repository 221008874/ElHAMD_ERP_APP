import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { registerNumber } from '../../../lib/formNumber';
import { productionOrderFormSchema, type ProductionOrderFormData } from '../../../schemas/productionOrderSchema';
import { useUserList } from '../../../hooks/useUsers';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { costCenterOption } from '../../../lib/selectLabels';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';

interface ProductionOrderFormProps {
  defaultValues?: Partial<ProductionOrderFormData>;
  onSave: (data: ProductionOrderFormData) => void;
  isLoading?: boolean;
  productOptions: { value: string; label: string }[];
  bomOptions: { value: string; label: string }[];
}

export function ProductionOrderForm({ defaultValues, onSave, isLoading, productOptions, bomOptions }: ProductionOrderFormProps) {
  const { register, handleSubmit, formState: { errors } } = useForm<ProductionOrderFormData>({
    resolver: zodResolver(productionOrderFormSchema),
    defaultValues: {
      productId: '',
      costCenterId: '',
      bomId: '',
      quantity: 1,
      startDate: '',
      assignedTo: '',
      notes: '',
      ...defaultValues,
    },
  });

  const { data: userList } = useUserList({ pageSize: 500 });
  const userOptions = [{ value: '', label: 'اختياري' }, ...((userList?.data ?? []).map((u) => ({ value: u.displayName, label: u.displayName })))]
  const { data: costCenters } = useCostCenterList({ pageSize: 200 });
  const costCenterOptions = (costCenters?.data ?? []).filter((c) => c.isActive).map((c) => costCenterOption(c));

  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4">
      <SelectField
        label="المنتج"
        options={productOptions}
        placeholder="اختر المنتج"
        error={errors.productId?.message}
        {...register('productId')}
      />
      <SelectField
        label="Cost Center"
        options={costCenterOptions}
        placeholder="اختر مركز التكلفة (اختياري)"
        error={errors.costCenterId?.message}
        {...register('costCenterId')}
      />
      <SelectField
        label="قائمة المواد"
        options={bomOptions}
        placeholder="اختر قائمة المواد"
        error={errors.bomId?.message}
        {...register('bomId')}
      />
      <TextField
        label="الكمية"
        type="number"
        step="any"
        error={errors.quantity?.message}
        {...register('quantity', registerNumber)}
      />
      <ProgressiveDisclosure label="More details">
        <TextField
          label="تاريخ البداية"
          type="date"
          error={errors.startDate?.message}
          {...register('startDate')}
        />
        <SelectField
          label="مخصص لـ"
          options={userOptions}
          error={errors.assignedTo?.message}
          {...register('assignedTo')}
        />
        <TextAreaField
          label="ملاحظات"
          error={errors.notes?.message}
          {...register('notes')}
        />
      </ProgressiveDisclosure>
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
