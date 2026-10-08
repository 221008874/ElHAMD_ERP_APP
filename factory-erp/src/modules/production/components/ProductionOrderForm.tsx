import { useEffect, useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { registerNumber } from '../../../lib/formNumber';
import { fmtDateShort } from '../../../lib/arLocale';
import { productionOrderFormSchema, type ProductionOrderFormData } from '../../../schemas/productionOrderSchema';
import { useUserList } from '../../../hooks/useUsers';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { costCenterService } from '../../../services/CostCenterService';
import { productsService } from '../../../services/ProductsService';
import { costCenterOption, ensureOption, productOption, type SelectOption } from '../../../lib/selectLabels';
import { inventoryService } from '../../../services/InventoryService';
import { useRoutingsByProduct, useOpenLots } from '../hooks/useProduction';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import type { Bom, BomItem } from '../../../types/firebase/boms';
import type { Product } from '../../../types/firebase/products';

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
  /**
   * Recipe-unit factor per component (1 = the line is authored in the unit
   * stock is held in). On-hand stock is held in the component's STOCK unit,
   * while the row is displayed in the line's RECIPE unit — so onHand is
   * DIVIDED by the factor before comparing. A gram-authored line against
   * kg-held stock with factor 0.001 must compare 2g of requirement against
   * 2000g of on-hand, not 2 against 2000.
   */
  stockUnitFactorByProductId?: ReadonlyMap<string, number>,
): MaterialAvailabilityRow[] {
  const lookup = (pid: string) =>
    onHandByProductId instanceof Map ? (onHandByProductId.get(pid) ?? 0) : (onHandByProductId[pid] ?? 0);
  return items.map((item) => {
    const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
    const required = Math.round(item.quantity * orderQuantity * wasteMultiplier * 100) / 100;
    const factor = stockUnitFactorByProductId?.get(item.productId) ?? 1;
    const rawOnHand = lookup(item.productId);
    // Express the STOCK-held quantity in the line's recipe unit; a line with
    // no resolvable conversion keeps factor 1 and compares unscaled, which the
    // completion-time unit guard still polices.
    const onHand = factor !== 1 ? rawOnHand / factor : rawOnHand;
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

/**
 * Active-BOM options narrowed to the selected product.
 *
 * Returns ONLY the BOMs that belong to the product. It never falls back to the
 * full active list: a BOM for a different product would fail the
 * `bom.productId === productId` guard in `createProductionOrder`, so showing it
 * as selectable is a trap. When nothing matches, the list is empty and the
 * caller tells the user to create/activate a BOM for that product.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function filterBomOptionsForProduct(
  bomOptions: SelectOption[],
  boms: Array<Pick<Bom, 'id' | 'productId'>>,
  productId: string,
): SelectOption[] {
  if (!productId) return bomOptions;
  const allowed = new Set(boms.filter((b) => b.productId === productId).map((b) => b.id));
  return bomOptions.filter((o) => allowed.has(o.value));
}

interface ProductionOrderFormProps {
  defaultValues?: Partial<ProductionOrderFormData>;
  onSave: (data: ProductionOrderFormData) => void;
  isLoading?: boolean;
  productOptions: SelectOption[];
  bomOptions: SelectOption[];
  /** Already-loaded product rows, used only to resolve a selected product that fell off the capped picker page. */
  products?: Product[];
  /** Already-loaded active BOMs (display-only filtering + cost preview, no new queries). */
  boms?: Pick<Bom, 'id' | 'productId' | 'name' | 'version' | 'totalCost' | 'items' | 'effectiveFrom' | 'effectiveTo'>[];
  /** Optional receiving-warehouse options (already loaded by the caller). Rendered only when provided. */
  warehouseOptions?: SelectOption[];
}

export function ProductionOrderForm({ defaultValues, onSave, isLoading, productOptions, bomOptions, products = [], boms = [], warehouseOptions }: ProductionOrderFormProps) {
  const defaultWarehouseId = useDefaultWarehouseId();
  const { register, handleSubmit, control, setValue, getValues, formState: { errors } } = useForm<ProductionOrderFormData>({
    resolver: zodResolver(productionOrderFormSchema),
    defaultValues: {
      productId: '',
      costCenterId: '',
      // System default warehouse (General Settings); explicit props still win.
      warehouseId: defaultWarehouseId ?? '',
      bomId: '',
      lotId: '',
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
  const userOptions = [{ value: '', label: 'غير محدد' }, ...((userList?.data ?? []).map((u) => ({ value: u.displayName, label: u.displayName })))];
  const watchedCostCenterId = useWatch({ control, name: 'costCenterId' });
  const [costCenterSearch, setCostCenterSearch] = useState('');
  const { data: costCenters } = useCostCenterList({ pageSize: 200, search: costCenterSearch });
  // The read is capped, so the held cost centre can sit off the page; resolve it
  // by id or the field renders its placeholder and silently loses the value.
  const costCenterRows = useSelectedReferences({
    rows: costCenters?.data,
    ids: [watchedCostCenterId],
    service: costCenterService,
    collection: 'costCenters',
  });
  const costCenterOptions = costCenterRows.map((c) => costCenterOption(c));
  const fmtCurrency = useFormatCurrency();

  const watchedProductId = useWatch({ control, name: 'productId' });
  const watchedBomId = useWatch({ control, name: 'bomId' });
  const watchedQuantity = useWatch({ control, name: 'quantity' });
  const watchedWarehouseId = useWatch({ control, name: 'warehouseId' });
  const { data: productRoutings } = useRoutingsByProduct(watchedProductId || null);
  const activeRouting = (productRoutings ?? []).find((r) => r.status === 'active') ?? null;

  const filteredBomOptions = useMemo(
    () => filterBomOptionsForProduct(bomOptions, boms, watchedProductId),
    [watchedProductId, bomOptions, boms],
  );
  const noBomForProduct = watchedProductId && filteredBomOptions.length === 0 && bomOptions.length > 0;

  // تشغيلة picker: open (planned | in_progress) lots only. A closed lot is not
  // a valid membership target — the service refuses it anyway, so hiding it
  // keeps the form honest.
  const { data: openLots } = useOpenLots();
  const lotOptions = useMemo<SelectOption[]>(
    () => (openLots ?? []).map((lot) => ({
      value: lot.id,
      label: `${lot.lotNumber} — ${lot.name} (${lot.orderCount} أمر)`,
    })),
    [openLots],
  );

  // The product picker read is capped, so the held product can sit off the
  // page; resolve it by id or the field renders its placeholder and loses the value.
  const mergedProducts = useSelectedReferences({
    rows: products,
    ids: [watchedProductId],
    service: productsService,
    collection: 'products',
  });
  const productSelectOptions = useMemo(
    () => mergedProducts.reduce<SelectOption[]>((acc, p) => ensureOption(acc, productOption(p)), productOptions),
    [mergedProducts, productOptions],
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
  // Product masters for the selected BOM's components: needed to resolve each
  // line's recipe unit into the unit its stock is held in (the same resolution
  // completion performs). Products already on the form's page are reused.
  const { data: componentProducts } = useQuery({
    queryKey: ['production', 'component-product-masters', componentIds],
    queryFn: async () => {
      const perProduct = await Promise.all(componentIds.map((pid) => productsService.getById(pid)));
      return perProduct.filter((p): p is Product => !!p);
    },
    enabled: componentIds.length > 0,
    placeholderData: (prev) => prev,
  });
  const stockUnitFactorByProduct = useMemo(() => {
    const byId = new Map<string, Product>(
      [
        ...mergedProducts,
        ...(componentProducts ?? []),
      ].map((p) => [p.id, p] as const),
    );
    const norm = (u: string) => u.trim().toLowerCase();
    const factors = new Map<string, number>();
    for (const item of selectedBom?.items ?? []) {
      const product = byId.get(item.productId);
      if (!product) continue;
      const base = product.baseUnit?.trim() ? product.baseUnit : product.unit;
      if (norm(item.unit) === norm(product.unit) || norm(item.unit) === norm(base)) {
        factors.set(item.productId, 1);
        continue;
      }
      const conv = (product.uomConversions ?? []).find((c) => norm(c.fromUnit) === norm(item.unit));
      if (conv && conv.factor > 0) factors.set(item.productId, conv.factor);
    }
    return factors;
  }, [selectedBom, mergedProducts, componentProducts]);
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
    return computeMaterialAvailability(selectedBom.items, previewQty, onHandByProductId, stockUnitFactorByProduct);
  }, [selectedBom, previewQty, availabilityLevels, watchedWarehouseId, stockUnitFactorByProduct]);
  /**
   * The BOM's effective window, as a JSX range rather than a string.
   *
   * C12: `→` (U+2192) is bidi-NEUTRAL, so a `${from} → ${to}` template literal
   * inside an RTL paragraph reorders around it and the range renders with the
   * arrow on the wrong side. An `inline-flex` row with an explicit chevron
   * (`rtl:scale-x-[-1]`) keeps `from` on the reading-origin side in both
   * directions. C15: the operands go through the shared ar-EG formatter.
   */
  const bomWindow = useMemo(() => {
    if (!selectedBom) return null;
    const from = selectedBom.effectiveFrom?.toDate() ? fmtDateShort(selectedBom.effectiveFrom.toDate()) : null;
    const to = selectedBom.effectiveTo?.toDate() ? fmtDateShort(selectedBom.effectiveTo.toDate()) : null;
    if (!from && !to) return <span>دائم</span>;
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        {from && <bdi dir="ltr">{from}</bdi>}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="inline-block shrink-0 rtl:scale-x-[-1]"
        >
          <polyline points="9 18 15 12 9 6" />
        </svg>
        {to && <bdi dir="ltr">{to}</bdi>}
      </span>
    );
  }, [selectedBom]);

  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4">
      <SelectField
        label="المنتج"
        options={productSelectOptions}
        placeholder="اختر المنتج"
        error={errors.productId?.message}
        {...register('productId')}
      />
      <SelectField
        label="مركز التكلفة"
        options={costCenterOptions}
        placeholder="اختر مركز التكلفة (اختياري)"
        error={errors.costCenterId?.message}
        onSearchChange={setCostCenterSearch}
        {...register('costCenterId')}
      />
      <SelectField
        label="قائمة المواد"
        options={filteredBomOptions}
        placeholder={noBomForProduct ? 'لا توجد قائمة مواد نشطة لهذا المنتج' : 'اختر قائمة المواد'}
        error={errors.bomId?.message}
        {...register('bomId')}
      />
      {noBomForProduct && (
        <p className="text-xs text-muted-foreground">
          لا توجد قائمة مواد نشطة لهذا المنتج — أنشئ وفعّل قائمة مواد لهذا المنتج أولاً. لن يتم عرض قوائم مواد لمنتج آخر.
        </p>
      )}
      <SelectField
        label="التشغيلة (اختياري)"
        options={lotOptions}
        placeholder="بدون تشغيلة — صرف مستقل لكل أمر"
        error={errors.lotId?.message}
        {...register('lotId')}
      />
      <p className="text-xs text-muted-foreground">
        التشغيلة هي حِمل مواد واحد يُدخل في الماكينة دفعة واحدة (مثل 300 كجم خلطات الشوكولاتة)، ثم تُعبَّأ منه أحجام مختلفة (200 جم، 500 جم…). كل أمر تعبئة ينشأ من التشغيلة ويُخصم منها حسب كميته.
      </p>
      {selectedBom && previewQty > 0 && (
        <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
          التكلفة التقديرية للمواد ({selectedBom.name} — إصدار {selectedBom.version}، {selectedBom.items.length} مكونات، النافذة: {bomWindow}):{' '}
          <bdi dir="ltr" className="font-mono font-medium tabular-nums text-foreground">{fmtCurrency(selectedBom.totalCost * previewQty)}</bdi>
          {' '}— للوحدة: <bdi dir="ltr" className="font-mono font-medium tabular-nums text-foreground">{fmtCurrency(selectedBom.totalCost)}</bdi>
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
          // Not "optional" any more, and not merely a receiving warehouse: this is
          // the PRODUCTION warehouse. Components are drawn from it, finished goods
          // are received into it, and `startProduction` takes the order's whole
          // material recipe as a hold in it. An order without one cannot be
          // started at all, so leaving the field optional only moved the failure
          // from this form to the shop floor.
          label="مستودع الإنتاج (مطلوب)"
          options={warehouseOptions}
          placeholder="اختر مستودع الإنتاج"
          error={errors.warehouseId?.message}
          {...register('warehouseId')}
        />
      )}
      <p className="-mt-1 text-xs text-muted-foreground">
        منه تُصرف مواد الأمر وتُستلم المنتجات النهائية. عند بدء التنفيذ تُحجز المواد بالكامل في هذا المستودع حتى يكتمل الأمر.
      </p>
      <ProgressiveDisclosure label="تفاصيل إضافية">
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
