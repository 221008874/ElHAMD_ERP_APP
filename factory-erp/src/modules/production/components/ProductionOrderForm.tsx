import { useMemo } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { registerNumber } from '../../../lib/formNumber';
import { productionOrderFormSchema, type ProductionOrderFormData } from '../../../schemas/productionOrderSchema';
import { useUserList } from '../../../hooks/useUsers';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { costCenterOption, type SelectOption } from '../../../lib/selectLabels';
import { useRoutingsByProduct } from '../hooks/useProduction';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';
import type { Bom } from '../../../types/firebase/boms';

interface ProductionOrderFormProps {
  defaultValues?: Partial<ProductionOrderFormData>;
  onSave: (data: ProductionOrderFormData) => void;
  isLoading?: boolean;
  productOptions: SelectOption[];
  bomOptions: SelectOption[];
  /** Already-loaded active BOMs (display-only filtering + cost preview, no new queries). */
  boms?: Pick<Bom, 'id' | 'productId' | 'name' | 'version' | 'totalCost' | 'items' | 'effectiveFrom' | 'effectiveTo'>[];
}

export function ProductionOrderForm({ defaultValues, onSave, isLoading, productOptions, bomOptions, boms = [] }: ProductionOrderFormProps) {
  const { register, handleSubmit, control, formState: { errors } } = useForm<ProductionOrderFormData>({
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
  const fmtCurrency = useFormatCurrency();

  const watchedProductId = useWatch({ control, name: 'productId' });
  const watchedBomId = useWatch({ control, name: 'bomId' });
  const watchedQuantity = useWatch({ control, name: 'quantity' });
  const { data: productRoutings } = useRoutingsByProduct(watchedProductId || null);
  const activeRouting = (productRoutings ?? []).find((r) => r.status === 'active') ?? null;

  const filteredBomOptions = useMemo(() => {
    if (!watchedProductId) return bomOptions;
    const allowed = new Set(boms.filter((b) => b.productId === watchedProductId).map((b) => b.id));
    const mine = bomOptions.filter((o) => allowed.has(o.value));
    return mine.length > 0 ? mine : bomOptions;
  }, [watchedProductId, bomOptions, boms]);
  const bomFiltered = useMemo(
    () => watchedProductId && filteredBomOptions.length !== bomOptions.length,
    [watchedProductId, filteredBomOptions.length, bomOptions.length],
  );

  const selectedBom = boms.find((b) => b.id === watchedBomId) ?? null;
  const previewQty = Number(watchedQuantity) > 0 ? Number(watchedQuantity) : 0;
  const bomWindow = selectedBom
    ? (() => {
        const from = selectedBom.effectiveFrom?.toDate().toLocaleDateString() ?? '—';
        const to = selectedBom.effectiveTo?.toDate().toLocaleDateString() ?? '—';
        return from === '—' && to === '—' ? 'دائم' : `${from} → ${to}`;
      })()
    : '';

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
        options={filteredBomOptions}
        placeholder="اختر قائمة المواد"
        error={errors.bomId?.message}
        {...register('bomId')}
      />
      {watchedProductId && !bomFiltered && bomOptions.length > 0 && (
        <p className="text-xs text-muted-foreground">لا توجد قائمة مواد نشطة لهذا المنتج — تُعرض كل القوائم النشطة.</p>
      )}
      {selectedBom && previewQty > 0 && (
        <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
          التكلفة التقديرية للمواد ({selectedBom.name} — إصدار {selectedBom.version}، {selectedBom.items.length} مكونات، النافذة: {bomWindow}):{' '}
          <span className="font-mono font-medium text-foreground">{fmtCurrency(selectedBom.totalCost * previewQty)}</span>
          {' '}— للوحدة: <span className="font-mono font-medium text-foreground">{fmtCurrency(selectedBom.totalCost)}</span>
        </div>
      )}
      {watchedProductId && (
        <p className="text-xs text-muted-foreground">
          {activeRouting
            ? `المسار: سيُختار «${activeRouting.name}» (الإصدار ${activeRouting.version}) تلقائيًا عند الحفظ.`
            : 'المسار: لا يوجد مسار نشط لهذا المنتج — سيُنشأ الأمر بلا مراحل مسار.'}
        </p>
      )}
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
