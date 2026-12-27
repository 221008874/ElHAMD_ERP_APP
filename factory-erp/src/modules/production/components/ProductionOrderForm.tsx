import { useEffect, useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { registerNumber } from '../../../lib/formNumber';
import { fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { productionOrderFormSchema, type ProductionOrderFormData } from '../../../schemas/productionOrderSchema';
import { useUserList } from '../../../hooks/useUsers';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { costCenterService } from '../../../services/CostCenterService';
import { productsService } from '../../../services/ProductsService';
import { tryFactorToBase } from '../../../services/UomService';
import { checkLotCapacity } from '../../../services/BatchLotCapacity';
import { costCenterOption, ensureOption, productOption, type SelectOption } from '../../../lib/selectLabels';
import { inventoryService } from '../../../services/InventoryService';
import { useRoutingsByProduct, useOpenLots } from '../hooks/useProduction';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';
import { useDefaultWarehouseId, useProductionCostTolerancePct } from '../../../hooks/useGeneralSettings';
import { reconcileMaterialCosts } from '../../../lib/productionCostReconciliation';
import type { Bom, BomItem } from '../../../types/firebase/boms';
import type { Product } from '../../../types/firebase/products';

/**
 * Warm-theme control styling.
 *
 * The shared field components own their base classes (h-10, bg-light-surface-container-lowest dark:bg-dark-surface-container,
 * border-light-outline-variant dark:border-dark-outline-variant, focus rings…), so the warm look is passed as an override and
 * merged by `cn` (tailwind-merge): later utilities win group by group. `h-auto`
 * releases the fixed 40px height so `min-h-[44px]` (the mockup's touch target)
 * decides it. Font family is inherited from the `stitch-warm` form root.
 */
const warmControlBase =
  'h-auto rounded-warm border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-on-surface-variant/70 hover:border-light-outline focus-visible:border-light-primary focus-visible:ring-light-primary/20 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant/70 dark:hover:border-dark-outline dark:focus-visible:border-dark-primary dark:focus-visible:ring-dark-primary/20';

/** Inputs, pickers and date fields: 44px minimum target. */
const warmControlClass = `min-h-[44px] ${warmControlBase}`;

/** Textareas keep their own 80px minimum height. */
const warmTextareaControlClass = warmControlBase;

/**
 * Recipe-unit → stock-unit factor per component, resolved through the SAME
 * resolver the completion guard refuses on (`UomService.tryFactorToBase`, via
 * `MaterialCostingService.assertBomUnitsResolvable`).
 *
 * Exported as a pure function so the preview's scale can be tested directly.
 * Re-deriving this from `uomConversions` alone (the previous implementation)
 * missed the canonical metric ratios (a gram-authored line against kg-held
 * stock), which made the preview report a shortage the server would never
 * raise. A line with no resolvable conversion is simply absent, which the
 * availability table treats as factor 1 while the completion guard still
 * refuses it.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function resolveStockUnitFactors(
  items: Pick<BomItem, 'productId' | 'unit'>[],
  products: Product[],
): Map<string, number> {
  const byId = new Map(products.map((p) => [p.id, p] as const));
  const factors = new Map<string, number>();
  for (const item of items) {
    const product = byId.get(item.productId);
    if (!product) continue;
    const factor = tryFactorToBase(product, item.unit ?? '');
    if (factor != null) factors.set(item.productId, factor);
  }
  return factors;
}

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
  boms?: Pick<Bom, 'id' | 'productId' | 'name' | 'version' | 'totalCost' | 'items' | 'effectiveFrom' | 'effectiveTo' | 'plantId'>[];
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
  // `assignedTo` stores the user ID (the field every downstream consumer treats
  // as an identity); the display name is carried alongside as `assignedToName`.
  // Storing the display name in `assignedTo` made the same field hold an id in
  // some records and a name in others, which every reader had to guess about.
  const userOptions = [{ value: '', label: 'غير محدد' }, ...((userList?.data ?? []).map((u) => ({ value: u.id, label: u.displayName })))];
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
  // Changing the product invalidates the chosen BOM. The picker is filtered, but
  // react-hook-form keeps the old value, so the form would submit a BOM that
  // belongs to the previous product and fail at the service with a confusing
  // "BOM belongs to a different product" error.
  useEffect(() => {
    if (!watchedProductId || !watchedBomId) return;
    if (boms.length === 0) return; // BOM list still loading
    const stillValid = boms.some((b) => b.id === watchedBomId && b.productId === watchedProductId);
    if (!stillValid) setValue('bomId', '');
  }, [watchedProductId, watchedBomId, boms, setValue]);
  const noBomForProduct = watchedProductId && filteredBomOptions.length === 0 && bomOptions.length > 0;

  // تشغيلة picker: open (planned | in_progress) lots only. A closed lot is not
  // a valid membership target — the service refuses it anyway, so hiding it
  // keeps the form honest.
  const { data: openLots } = useOpenLots();
  const lotOptions = useMemo<SelectOption[]>(
    () => (openLots ?? []).map((lot) => ({
      value: lot.id,
      label: `${lot.lotNumber} — ${lot.name}${lot.weightKg ? ` — ${Math.round(lot.weightKg * 100) / 100} كغ` : ''} (${lot.orderCount} أمر)`,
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
  const watchedLotId = useWatch({ control, name: 'lotId' });
  const selectedLot = useMemo(
    () => openLots?.find((lot) => lot.id === watchedLotId) ?? null,
    [openLots, watchedLotId],
  );
  const lotCapacity = useMemo(() => {
    if (!selectedLot?.weightKg || !selectedBom || previewQty <= 0) return null;
    return checkLotCapacity({
      lines: [{
        productId: selectedBom.productId,
        bomId: selectedBom.id,
        quantity: previewQty,
        items: selectedBom.items,
      }],
      lotWeightKg: selectedLot.weightKg,
      allocatedWeightKg: selectedLot.allocatedWeightKg,
    });
  }, [selectedLot, selectedBom, previewQty]);
  const lotBlocked = !!lotCapacity && !lotCapacity.feasible;
  /*
    Reconcile the two material-cost sources this order will carry: the routing
    standard (snapshotted as `expectedMaterialCost`) and the BOM theoretical
    cost (frozen into `bomSnapshot`). Both are kept; a gap beyond the
    configured tolerance only warns.
  */
  const costTolerancePct = useProductionCostTolerancePct();
  const materialReconciliation = useMemo(
    () =>
      selectedBom
        ? reconcileMaterialCosts(
            activeRouting?.standardMaterialCostPerUnit,
            selectedBom.totalCost,
            costTolerancePct,
          )
        : null,
    [selectedBom, activeRouting, costTolerancePct],
  );
  // The BOM's activation scope is a plant/warehouse (`plantId`), and the order
  // draws from and receives into ONE warehouse. When both are set and differ,
  // the order is running against stock outside the scope the formula was
  // activated for. A warning, not a block: a plant may own several warehouses,
  // so the mismatch can be legitimate — but it should never be silent.
  const plantMismatch =
    !!selectedBom?.plantId && !!watchedWarehouseId && selectedBom.plantId !== watchedWarehouseId;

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
  const stockUnitFactorByProduct = useMemo(
    () => resolveStockUnitFactors(
      selectedBom?.items ?? [],
      [...mergedProducts, ...(componentProducts ?? [])],
    ),
    [selectedBom, mergedProducts, componentProducts],
  );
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

  const materialRowList = materialRows ?? [];
  const shortCount = materialRowList.filter((r) => r.short).length;
  const readinessLoading = availabilityLoading && materialRowList.length === 0;
  const showReadiness = !!selectedBom && previewQty > 0 && (availabilityLoading || materialRowList.length > 0);
  const readinessScope = watchedWarehouseId ? 'المستودع المختار' : 'إجمالي المستودعات';
  const shortageLabel =
    shortCount === 1 ? 'عجز في صنف واحد' : shortCount === 2 ? 'عجز في صنفين' : `عجز في ${shortCount} أصناف`;

  const submitForm = handleSubmit((data) => {
    // Denormalize the picker's label next to its id. Falling back to any
    // pre-seeded name keeps the edit path (when it is wired) from clearing it.
    const picked = (userList?.data ?? []).find((u) => u.id === data.assignedTo);
    onSave({ ...data, assignedToName: picked?.displayName ?? data.assignedToName });
  });

  return (
    <form
      onSubmit={submitForm}
      className="stitch-warm flex flex-col gap-gutter-xl font-warm-body text-light-on-surface dark:text-dark-on-surface"
    >
      {/* 1 — بيانات الأمر */}
      <section className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <header className="mb-gutter-lg flex flex-wrap items-center gap-gutter-sm">
          <span
            aria-hidden="true"
            dir="ltr"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-light-primary font-warm-mono text-warm-mono-sm text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
          >
            1
          </span>
          <h3 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">بيانات الأمر</h3>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            المنتج، قائمة المواد، الكمية، والمستودع
          </p>
        </header>

        <div className="grid grid-cols-1 gap-gutter-lg md:grid-cols-2">
          <SelectField
            label="المنتج"
            options={productSelectOptions}
            placeholder="اختر المنتج"
            error={errors.productId?.message}
            triggerClassName={warmControlClass}
            {...register('productId')}
          />
          <SelectField
            label="قائمة المواد"
            options={filteredBomOptions}
            placeholder={noBomForProduct ? 'لا توجد قائمة مواد نشطة لهذا المنتج' : 'اختر قائمة المواد'}
            error={errors.bomId?.message}
            hint="وصفة لوحدة واحدة من المنتج — تُضرب في الكمية أدناه."
            triggerClassName={warmControlClass}
            {...register('bomId')}
          />
          {noBomForProduct && (
            <p className="rounded-warm border border-light-warning/40 bg-light-warning-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container md:col-span-2">
              لا توجد قائمة مواد نشطة لهذا المنتج — أنشئ وفعّل قائمة مواد لهذا المنتج أولاً. لن يتم عرض قوائم مواد لمنتج آخر.
            </p>
          )}
          <SelectField
            label="مركز التكلفة"
            options={costCenterOptions}
            placeholder="اختر مركز التكلفة (اختياري)"
            error={errors.costCenterId?.message}
            onSearchChange={setCostCenterSearch}
            triggerClassName={warmControlClass}
            {...register('costCenterId')}
          />
          <TextField
            label="الكمية"
            type="number"
            step="any"
            className={warmControlClass}
            hint="عدد الوحدات المطلوب إنتاجها — تُضرب بها كميات قائمة المواد."
            error={errors.quantity?.message}
            {...register('quantity', registerNumber)}
          />
          {warehouseOptions && (
            <>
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
                triggerClassName={warmControlClass}
                {...register('warehouseId')}
              />
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                منه تُصرف مواد الأمر وتُستلم المنتجات النهائية. عند بدء التنفيذ تُحجز المواد بالكامل في هذا المستودع حتى يكتمل الأمر.
              </p>
            </>
          )}
          {plantMismatch && (
            <p
              role="note"
              className="rounded-warm border border-light-warning/40 bg-light-warning-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container md:col-span-2"
            >
              تنبيه: قائمة المواد المختارة مفعّلة لمصنع/مستودع مختلف عن مستودع الإنتاج المختار. ستُصرف المواد
              وتُستلم المنتجات في المستودع المختار هنا، وقد لا يطابق نطاق تفعيل القائمة — تحقق قبل الحفظ.
            </p>
          )}
          <SelectField
            label="التشغيلة (اختياري)"
            options={lotOptions}
            placeholder="بدون تشغيلة — صرف مستقل لكل أمر"
            error={errors.lotId?.message}
            triggerClassName={warmControlClass}
            {...register('lotId')}
          />
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            التشغيلة هي حِمل مواد واحد يُدخل في الماكينة دفعة واحدة (مثل 300 كجم خلطات الشوكولاتة)، ثم تُعبَّأ منه أحجام مختلفة (200 جم، 500 جم…). كل أمر تعبئة ينشأ من التشغيلة ويُخصم منها حسب كميته.
          </p>
          {lotBlocked && lotCapacity && (
            <div role="alert" className="mt-gutter-sm rounded-warm border border-light-error/40 bg-light-error-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container">
              لا تكفي هذه التشغيلة لإنتاج الكمية المطلوبة. المطلوب تقريباً{' '}
              <bdi dir="ltr">{lotCapacity.requiredKg.toFixed(2)} كغ</bdi>، والمتاح بعد الأوامر السابقة{' '}
              <bdi dir="ltr">{lotCapacity.availableKg.toFixed(2)} كغ</bdi> (عجز{' '}
              <bdi dir="ltr">{lotCapacity.shortageKg.toFixed(2)} كغ</bdi>). الحد الأقصى المقترح:{' '}
              <bdi dir="ltr">{lotCapacity.lines[0]?.maxQuantity ?? 0}</bdi> وحدة، أو البدء بتشغيلة أكبر.
              {!lotCapacity.complete && ' بعض مكونات قائمة المواد لا تقاس بالوزن، لذلك لم يمكن التحقق الكامل.'}
            </div>
          )}
        </div>

        {/* شريط معاينة تكلفة المواد */}
        {selectedBom && previewQty > 0 && (
          <div className="mt-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md rounded-warm border border-light-outline-variant bg-light-surface-container px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <div className="flex min-w-0 items-start gap-gutter-sm">
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="mt-0.5 shrink-0 text-light-secondary dark:text-dark-secondary"
              >
                <path d="m7.5 4.27 9 5.15" />
                <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
                <path d="m3.3 7 8.7 5 8.7-5" />
                <path d="M12 22V12" />
              </svg>
              <div className="min-w-0">
                <p className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">التكلفة التقديرية للمواد</p>
                <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {selectedBom.name} — إصدار <bdi dir="ltr">{selectedBom.version}</bdi>،{' '}
                  <bdi dir="ltr" className="tabular-nums">{selectedBom.items.length}</bdi> مكونات، النافذة: {bomWindow}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-baseline gap-gutter-md">
              <span className="inline-flex items-baseline gap-gutter-xs font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                الإجمالي
                <bdi dir="ltr" className="font-warm-mono text-warm-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {fmtCurrency(selectedBom.totalCost * previewQty)}
                </bdi>
              </span>
              <span className="inline-flex items-baseline gap-gutter-xs font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                للوحدة
                <bdi dir="ltr" className="font-warm-mono text-warm-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {fmtCurrency(selectedBom.totalCost)}
                </bdi>
              </span>
            </div>
          </div>
        )}

        {materialReconciliation?.exceedsTolerance && (
          <p
            role="note"
            className="mt-gutter-md rounded-warm border border-light-warning/40 bg-light-warning-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container"
          >
            تنبيه: تكلفة المواد القياسية في المسار (
            <bdi dir="ltr">{fmtCurrency(materialReconciliation.routingStandardPerUnit)}</bdi> للوحدة) تختلف عن تكلفة
            قائمة المواد (<bdi dir="ltr">{fmtCurrency(materialReconciliation.bomTheoreticalPerUnit)}</bdi> للوحدة) بنسبة{' '}
            <bdi dir="ltr">{fmtNum(materialReconciliation.differencePct, { maximumFractionDigits: 1 })}%</bdi> — تتجاوز
            السماحية المسموحة (<bdi dir="ltr">{fmtNum(costTolerancePct, { maximumFractionDigits: 1 })}%</bdi>).
            راجع أي القيمتين صحيحة قبل الحفظ؛ الحفظ غير ممنوع.
          </p>
        )}

        {/* تلميح المسار */}
        {watchedProductId && (
          <p className="mt-gutter-md flex items-start gap-gutter-sm rounded-warm border border-light-info/30 bg-light-info-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-info-container dark:border-dark-info/30 dark:bg-dark-info-container dark:text-dark-on-info-container">
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mt-0.5 shrink-0"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4" />
              <path d="M12 8h.01" />
            </svg>
            <span>
              {activeRouting
                ? `المسار: سيُختار «${activeRouting.name}» (الإصدار ${activeRouting.version}) تلقائيًا عند الحفظ.`
                : 'المسار: لا يوجد مسار نشط لهذا المنتج — سيُنشأ الأمر بلا مراحل مسار.'}
            </span>
          </p>
        )}
      </section>

      {/* 2 — جاهزية المواد */}
      {showReadiness && (
        <section
          aria-labelledby="production-readiness-heading"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <header className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
            <div className="flex min-w-0 flex-wrap items-center gap-gutter-sm">
              <span
                aria-hidden="true"
                dir="ltr"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-light-surface-container-highest font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:bg-dark-surface-container-highest dark:text-dark-on-surface-variant"
              >
                2
              </span>
              <h3 id="production-readiness-heading" className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
                جاهزية المواد
              </h3>
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                فحص توافر مكونات قائمة المواد للكمية (<bdi dir="ltr" className="tabular-nums">{previewQty}</bdi> وحدة)
              </p>
            </div>
            {readinessLoading ? (
              <span className="inline-flex items-center gap-gutter-xs rounded-full bg-light-surface-container-high px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
                جاري الفحص…
              </span>
            ) : shortCount > 0 ? (
              <span className="inline-flex items-center gap-gutter-xs rounded-full bg-light-warning-container px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
                  <path d="M12 9v4" />
                  <path d="M12 17h.01" />
                </svg>
                {shortageLabel}
              </span>
            ) : (
              <span className="inline-flex items-center gap-gutter-xs rounded-full bg-light-success-container px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container">
                <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.801 10A10 10 0 1 1 17 3.335" />
                  <path d="m9 11 3 3L22 4" />
                </svg>
                كل المواد متوفرة
              </span>
            )}
          </header>

          {!readinessLoading && shortCount > 0 && (
            <div
              role="alert"
              className="mx-gutter-lg my-gutter-md flex items-start gap-gutter-sm rounded-warm border border-light-warning/40 bg-light-warning-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container"
            >
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 shrink-0">
                <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
                <path d="M12 9v4" />
                <path d="M12 17h.01" />
              </svg>
              <span>
                عجز في {shortCount === 1 ? 'صنف واحد' : shortCount === 2 ? 'صنفين' : `${shortCount} أصناف`} من أصناف قائمة المواد: {' '}
                <bdi dir="ltr" className="font-warm-mono tabular-nums">
                  {materialRowList.filter((r) => r.short).map((r) => r.productName).join('، ')}
                </bdi>
                . لا تكفي الأرصدة الحالية (نطاق: {readinessScope}) لتغطية الكمية المخططة ({previewQty} وحدة). 
                خيارات: خفض الكمية، نقل مخزون، أو انتظار التوريد. الحفظ غير ممنوع، لكن الأمر لن يتمكن من البدء حتى تُوفَّر المواد.
              </span>
            </div>
          )}

          {readinessLoading ? (
            <p className="px-gutter-lg py-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              جاري تحميل أرصدة المواد...
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <caption className="sr-only">توافر مكونات قائمة المواد المطلوبة للكمية المخططة</caption>
                <thead className="bg-light-surface-container dark:bg-dark-surface-container">
                  <tr className="border-b border-light-outline-variant dark:border-dark-outline-variant">
                    {['المادة الخام', 'المطلوب', 'المتاح', 'التوافر'].map((heading) => (
                      <th
                        key={heading}
                        scope="col"
                        className="whitespace-nowrap px-gutter-md py-gutter-sm text-start font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      >
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {materialRowList.map((row) => (
                    <tr
                      key={row.productId}
                      className="border-b border-light-outline-variant last:border-b-0 dark:border-dark-outline-variant"
                    >
                      <td className="break-words px-gutter-md py-gutter-md font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
                        {row.productName}
                      </td>
                      <td className="whitespace-nowrap px-gutter-md py-gutter-md font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                        <bdi dir="ltr">{row.required}</bdi> <span>{row.unit}</span>
                      </td>
                      <td
                        className={
                          row.short
                            ? 'whitespace-nowrap px-gutter-md py-gutter-md font-warm-mono text-warm-mono-sm tabular-nums text-light-error dark:text-dark-error'
                            : 'whitespace-nowrap px-gutter-md py-gutter-md font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface'
                        }
                      >
                        <bdi dir="ltr">{row.onHand}</bdi> <span>{row.unit}</span>
                      </td>
                      <td className="whitespace-nowrap px-gutter-md py-gutter-md">
                        {row.short ? (
                          <span className="inline-flex items-center gap-gutter-xs rounded-full bg-light-error-container px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
                            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="12" cy="12" r="10" />
                              <path d="M12 8v4" />
                              <path d="M12 16h.01" />
                            </svg>
                            عجز <bdi dir="ltr" className="tabular-nums">{row.shortage}</bdi> <span>{row.unit}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-gutter-xs rounded-full bg-light-success-container px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container">
                            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="12" cy="12" r="10" />
                              <path d="m9 12 2 2 4-4" />
                            </svg>
                            متوفر
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <footer className="border-t border-light-outline-variant px-gutter-lg py-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
            النطاق: {readinessScope} — للاسترشاد فقط، لا يمنع الحفظ.
          </footer>
        </section>
      )}

      {/* 3 — تفاصيل إضافية */}
      <ProgressiveDisclosure
        label="تفاصيل إضافية"
        className="rounded-warm-md border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        triggerClassName="font-warm-label text-warm-label-md text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
      >
        <div className="grid grid-cols-1 gap-gutter-lg md:grid-cols-2">
          <TextField
            label="تاريخ البداية"
            type="date"
            dir="ltr"
            className={warmControlClass}
            error={errors.startDate?.message}
            {...register('startDate')}
          />
          <SelectField
            label="مخصص لـ"
            options={userOptions}
            error={errors.assignedTo?.message}
            triggerClassName={warmControlClass}
            {...register('assignedTo')}
          />
          <div className="md:col-span-2">
            <TextAreaField
              label="ملاحظات"
              className={warmTextareaControlClass}
              error={errors.notes?.message}
              {...register('notes')}
            />
          </div>
        </div>
      </ProgressiveDisclosure>

      <div className="flex flex-wrap items-center justify-end gap-gutter-md border-t border-light-outline-variant pt-gutter-md dark:border-dark-outline-variant">
        <button
          type="submit"
          disabled={isLoading || lotBlocked}
          className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-xl font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container hover:text-light-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:hover:text-dark-on-primary-container dark:focus-visible:ring-dark-primary/40"
        >
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
            <path d="M8 5v14l11-7z" />
          </svg>
          {isLoading ? 'جاري الحفظ...' : 'حفظ'}
        </button>
      </div>
    </form>
  );
}
