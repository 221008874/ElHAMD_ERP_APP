import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { purchaseOrderFormSchema, type PurchaseOrderFormData } from '../../../schemas/purchaseOrderSchema';

interface PurchaseOrderFormProps {
  defaultValues?: Partial<PurchaseOrderFormData>;
  onSave: (data: PurchaseOrderFormData) => void;
  isLoading?: boolean;
  supplierOptions: { value: string; label: string }[];
}

export function PurchaseOrderForm({ defaultValues, onSave, isLoading, supplierOptions }: PurchaseOrderFormProps) {
  const { register, handleSubmit, formState: { errors } } = useForm<PurchaseOrderFormData>({
    resolver: zodResolver(purchaseOrderFormSchema),
    defaultValues: {
      supplierId: '',
      requisitionId: '',
      expectedDelivery: '',
      notes: '',
      items: [],
      ...defaultValues,
    },
  });

  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4">
      <SelectField
        label="Supplier"
        options={supplierOptions}
        placeholder="Select supplier"
        error={errors.supplierId?.message}
        {...register('supplierId')}
      />
      <TextField
        label="Expected Delivery"
        type="date"
        error={errors.expectedDelivery?.message}
        {...register('expectedDelivery')}
      />
      <TextAreaField
        label="Notes"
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
          {isLoading ? 'Saving...' : 'Save'}
        </button>
      </div>
    </form>
  );
}
