import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { productionOrderFormSchema, type ProductionOrderFormData } from '../../../schemas/productionOrderSchema';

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
      bomId: '',
      quantity: 1,
      startDate: '',
      assignedTo: '',
      notes: '',
      ...defaultValues,
    },
  });

  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4">
      <SelectField
        label="Product"
        options={productOptions}
        placeholder="Select product"
        error={errors.productId?.message}
        {...register('productId')}
      />
      <SelectField
        label="BOM"
        options={bomOptions}
        placeholder="Select BOM"
        error={errors.bomId?.message}
        {...register('bomId')}
      />
      <TextField
        label="Quantity"
        type="number"
        step="any"
        error={errors.quantity?.message}
        {...register('quantity', { valueAsNumber: true })}
      />
      <TextField
        label="Start Date"
        type="date"
        error={errors.startDate?.message}
        {...register('startDate')}
      />
      <TextField
        label="Assigned To"
        error={errors.assignedTo?.message}
        {...register('assignedTo')}
      />
      <TextAreaField
        label="Notes"
        error={errors.notes?.message}
        {...register('notes')}
      />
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
