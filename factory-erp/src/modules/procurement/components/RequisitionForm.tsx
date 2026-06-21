import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, TextAreaField } from '../../../components/forms';
import { requisitionFormSchema, type RequisitionFormData } from '../../../schemas/requisitionSchema';

interface RequisitionFormProps {
  defaultValues?: Partial<RequisitionFormData>;
  onSave: (data: RequisitionFormData) => void;
  isLoading?: boolean;
}

export function RequisitionForm({ defaultValues, onSave, isLoading }: RequisitionFormProps) {
  const { register, handleSubmit, formState: { errors } } = useForm<RequisitionFormData>({
    resolver: zodResolver(requisitionFormSchema),
    defaultValues: {
      requestedBy: '',
      department: '',
      notes: '',
      items: [],
      ...defaultValues,
    },
  });

  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="Requested By"
          error={errors.requestedBy?.message}
          {...register('requestedBy')}
        />
        <TextField
          label="Department"
          error={errors.department?.message}
          {...register('department')}
        />
      </div>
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
