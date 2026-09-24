import { useEffect, useMemo } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { registerNumber } from '../../../lib/formNumber';
import { productionOrderFormSchema, type ProductionOrderFormData } from '../../../schemas/productionOrderSchema';
import { useUserList } from '../../../hooks/useUsers';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { costCenterOption, type SelectOption } from '../../../lib/selectLabels';
import { inventoryService } from '../../../services/InventoryService';
import { useRoutingsByProduct } from '../hooks/useProduction';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import type { Bom, BomItem } from '../../../types/firebase/boms';

export interface MaterialAvailabilityRow {
  productId: string;
  productName: string;
  unit: string;
  /** Required for the planned quantity (waste-adjusted, mirrors completion math). */
  required: number;
  /** On-hand across the scoped warehouses (available falls back to quantity). */
  onHand: number;
  short: boolean;
  shortage: number;
}

/**
 * Pure required-vs-on-hand math for the create-dialog preview.
 * Display-only: callers must never gate saving on its output.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function computeMaterialAvailability(
  items: Pick<BomItem, 'productId' | 'productName' | 'unit' | 'quantity' | 'wastePercentage'>[],
  orderQuantity: number,
  onHandByProductId: Map<string, number> | Record<string, number>,
): MaterialAvailabilityRow[] {
  const lookup = (pid: string) =>
    onHandByProductId instanceof Map ? (onHandByProductId.get(pid) ?? 0) : (onHandByProductId[pid] ?? 0);
  return items.map((item) => {
    const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
    const required = Math.round(item.quantity * orderQuantity * wasteMultiplier * 100) / 100;
    const onHand = lookup(item.productId);
    const shortage = Math.round(Math.max(0, required - onHand) * 100) / 100;
    return {
      productId: item.productId,
      productName: item.productName,
      unit: item.unit,
      required,
      onHand,
      short: shortage > 0,
      shortage,
    };
  });
}

interface ProductionOrderFormProps {
  defaultValues?: Partial<ProductionOrderFormData>;
  onSave: (data: ProductionOrderFormData) => void;
  isLoading?: boolean;
  productOptions: SelectOption[];
  bomOptions: SelectOption[];
  /** Already-loaded active BOMs (display-only filtering + cost preview, no new queries). */
  boms?: Pick<Bom, 'id' | 'productId' | 'name' | 'version' | 'totalCost' | 'items' | 'effectiveFrom' | 'effectiveTo'>[];
  /** Optional receiving-warehouse options (already loaded by the caller). Rendered only when provided. */
  warehouseOptions?: SelectOption[];
}

export function ProductionOrderForm({ defaultValues, onSave, isLoading, productOptions, bomOptions, boms = [], warehouseOptions }: ProductionOrderFormProps) {
  const defaultWarehouseId = useDefaultWarehouseId();
  const { register, handleSubmit, control, setValue, getValues, formState: { errors } } = useForm<ProductionOrderFormData>({
    resolver: zodResolver(productionOrderFormSchema),
    defaultValues: {
      productId: '',
      costCenterId: '',
      // System default warehouse (General Settings); explicit props still win.
      warehouseId: defaultWarehouseId ?? '',
      bomId: '',
      quantity: 1,
      startDate: '',
      assignedTo: '',
      notes: '',
      ...defaultValues,
    },
  });

  // Settings may resolve after mount — prefill once known, never overriding a choice.
  useEffect(() => {
    if (defaultWarehouseId && !getValues('warehouseId')) {
      setValue('warehouseId', defaultWarehouseId);
    }
  }, [defaultWarehouseId, getValues, setValue]);

  const { data: userList } = useUserList({ pageSize: 500 });
  const userOptions = [{ value: '', label: 'اختياري' }, ...((userList?.data ?? []).map((u) => ({ value: u.displayName, label: u.displayName })))]
  const { data: costCenters } = useCostCenterList({ pageSize: 200 });
  const costCenterOptions = (costCenters?.data ?? []).filter((c) => c.isActive).map((c) => costCenterOption(c));
  const fmtCurrency = useFormatCurrency();

  const watchedProductId = useWatch({ control, name: 'productId' });
  const watchedBomId = useWatch({ control, name: 'bomId' });
  const watchedQuantity = useWatch({ control, name: 'quantity' });
  const watchedWarehouseId = useWatch({ control, name: 'warehouseId' });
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

  // Display-only material-availability preview (ONE read, warnings only, never gates saving).
  const componentIds = useMemo(
    () => (selectedBom ? [...new Set(selectedBom.items.map((i) => i.productId))] : []),
    [selectedBom],
  );
  const { data: availabilityLevels, isLoading: availabilityLoading } = useQuery({
    queryKey: ['production', 'material-availability', componentIds],
    queryFn: async () => {
      const perProduct = await Promise.all(componentIds.map((pid) => inventoryService.getStockLevelsByProduct(pid)));
      return perProduct.flat();
    },
    enabled: componentIds.length > 0,
    placeholderData: (prev) => prev,
  });
  const materialRows = useMemo(() => {
    if (!selectedBom || previewQty <= 0 || !availabilityLevels) return null;
    const scoped = watchedWarehouseId
      ? availabilityLevels.filter((l) => l.warehouseId === watchedWarehouseId)
      : availabilityLevels;
    const onHandByProductId = new Map<string, number>();
    for (const level of scoped) {
      const onHand = typeof level.availableQuantity === 'number' ? level.availableQuantity : level.quantity;
      onHandByProductId.set(level.productId, (onHandByProductId.get(level.productId) ?? 0) + onHand);
    }
    return computeMaterialAvailability(selectedBom.items, previewQty, onHandByProductId);
  }, [selectedBom, previewQty, availabilityLevels, watchedWarehouseId]);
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
      {selectedBom && previewQty > 0 && availabilityLoading && !materialRows && (
        <p className="text-xs text-muted-foreground">جاري تحميل أرصدة المواد...</p>
      )}
      {materialRows && materialRows.length > 0 && (
        <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
          <p className="font-medium">
            جاهزية المواد{watchedWarehouseId ? ' (المستودع المختار)' : ' (إجمالي المستودعات)'} — للاسترشاد فقط، لا يمنع الحفظ:
          </p>
          <ul className="mt-1 space-y-1 text-muted-foreground">
            {materialRows.map((row) => (
              <li key={row.productId}>
                {row.productName} — المطلوب: <span className="font-mono font-medium text-foreground">{row.required} {row.unit}</span>
                {' '}— المتاح: <span className="font-mono font-medium text-foreground">{row.onHand} {row.unit}</span>
                {row.short && (
                  <span className="font-medium text-amber-700 dark:text-amber-400"> ⚠️ عجز {row.shortage} {row.unit}</span>
                )}
              </li>
            ))}
          </ul>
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
      {warehouseOptions && (
        <SelectField
          label="المستودع (مستودع الاستلام — اختياري)"
          options={warehouseOptions}
          placeholder="اختر المستودع (اختياري)"
          error={errors.warehouseId?.message}
          {...register('warehouseId')}
        />
      )}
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
