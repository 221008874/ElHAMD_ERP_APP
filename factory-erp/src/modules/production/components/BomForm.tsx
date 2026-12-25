import { useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TriangleAlert } from 'lucide-react';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import type { SelectOption } from '../../../lib/selectLabels';
import { ensureOption, productOption } from '../../../lib/selectLabels';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { productsService } from '../../../services/ProductsService';
import { unitOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
import { fmtCurrency, fmtNum } from '../../../lib/arLocale';
import { tryFactorToBase, baseUnitOf } from '../../../services/UomService';
import { bomFormSchema, type BomFormData } from '../../../schemas/bomSchema';
import type { Product } from '../../../types/firebase/products';

/* ── Warm control classes (the BOM dialogs use the warm design system) ───── */
const warmField =
  'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-warm-body-sm focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:focus-visible:ring-dark-primary';
const warmTrigger =
  'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-warm-body-sm focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

interface BomFormProps {
  defaultValues?: Partial<BomFormData>;
  onSave: (data: BomFormData) => void;
  isLoading?: boolean;
  productOptions: SelectOption[];
  /**
   * Options for COMPONENT lines (raw materials + sub-assemblies). Defaults to
   * `productOptions` so an unclassified deployment behaves as before.
   */
  componentOptions?: SelectOption[];
  products: Product[];
  warehouseOptions?: SelectOption[];
  /** Active BOM version per parent productId (display-only duplicate warning). */
  activeBomVersionByProduct?: Map<string, string>;
}

export function BomForm({ defaultValues, onSave, isLoading, productOptions, componentOptions, products, warehouseOptions = [], activeBomVersionByProduct }: BomFormProps) {
  const { register, handleSubmit, control, watch, setValue, reset, formState: { errors } } = useForm<BomFormData>({
    resolver: zodResolver(bomFormSchema),
    defaultValues: {
      productId: '',
      name: '',
      version: '1.0',
      notes: '',
      plantId: '',
      effectiveFrom: '',
      effectiveTo: '',
      items: [],
      ...defaultValues,
    },
  });

  /**
   * Re-seed when the caller swaps which BOM is being edited (the same dialog
   * instance serves both create and edit). Without this the form kept the
   * previously opened BOM's lines, because react-hook-form only reads
   * `defaultValues` on mount.
   */
  const seedKey = JSON.stringify(defaultValues ?? null);
  useEffect(() => {
    reset({
      productId: '',
      name: '',
      version: '1.0',
      notes: '',
      plantId: '',
      effectiveFrom: '',
      effectiveTo: '',
      items: [],
      ...defaultValues,
    });
    // `seedKey` rather than `defaultValues` itself: the parent rebuilds this
    // object on every render, so depending on it would reset the form while the
    // user is typing into it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedKey, reset]);

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const [removeIndex, setRemoveIndex] = useState<number | null>(null);
  const items = watch('items');
  const chosenProductId = watch('productId');
  /**
   * A BOM's parent product is its identity: `updateBom` has no `productId` in
   * its payload and `firestore.rules` does not allow changing it, so offering an
   * editable picker in edit mode would silently drop the change. It is locked.
   */
  const isEdit = !!defaultValues?.productId;

  // The product picker read is capped, so the held parent product or any held
  // line product can sit off the loaded page; resolve those by id or the field
  // renders its placeholder and the value is lost on the next save.
  const mergedProducts = useSelectedReferences({
    rows: products,
    ids: [chosenProductId, ...(items ?? []).map((item) => item?.productId)],
    service: productsService,
    collection: 'products',
  });
  const productSelectOptions = useMemo(
    () => mergedProducts.reduce<SelectOption[]>((acc, p) => ensureOption(acc, productOption(p)), productOptions),
    [mergedProducts, productOptions],
  );
  // Component lines draw from the CONSUMABLE side (raw materials + sub-assemblies).
  // The merged rows are re-added so an already-selected component outside the
  // filtered list still renders its label instead of a bare id.
  const componentSelectOptions = useMemo(
    () => mergedProducts.reduce<SelectOption[]>((acc, p) => ensureOption(acc, productOption(p)), componentOptions ?? productOptions),
    [mergedProducts, componentOptions, productOptions],
  );
  const removeLabel =
    removeIndex != null
      ? items?.[removeIndex]?.productName || items?.[removeIndex]?.productCode || `البند ${removeIndex + 1}`
      : '';
  const activeVersion = chosenProductId ? activeBomVersionByProduct?.get(chosenProductId) : undefined;

  const wasteAdjustedQty = (index: number) => {
    const it = items?.[index];
    const qty = Number(it?.quantity) || 0;
    const waste = Number(it?.wastePercentage) || 0;
    return qty * (1 + waste / 100);
  };

  /**
   * Line-unit options = the shared unit list PLUS every unit already used on
   * a line. The dropdown used to offer only the generic list, so a line
   * opened for edit with a recipe unit outside it (e.g. 'جرام' against a
   * kg-stocked component) fell back to the first option and silently
   * corrupted the recipe on save — the exact failure `ensureOption` exists
   * to prevent for product pickers.
   */
  const lineUnitOptions = useMemo(() => {
    const used = new Set((items ?? []).map((it) => it?.unit).filter((u): u is string => !!u && !unitOptions.some((o) => o.value === u)));
    return [...unitOptions, ...[...used].map((u) => ({ value: u, label: u }))];
  }, [items]);

  /**
   * Stock-conversion readout for a line: does the recipe unit resolve to the
   * component's stocking unit, and at what factor?
   *
   * DELIBERATELY DELEGATES to `UomService.tryFactorToBase` — the same resolver
   * `MaterialCostingService.assertBomUnitsResolvable` refuses a completion on.
   * This used to re-derive the answer from `uomConversions` alone, which meant
   * the form and the guard could disagree: a recipe line in grams against a
   * kg-stocked component was flagged here as unresolvable, while the guard —
   * now that `tryFactorToBase` knows a kilogram IS a thousand grams — accepts
   * it. A hint that contradicts the gate is worse than no hint, because it
   * sends the author off to edit master data the system does not need.
   *
   * Unresolvable stays a refusal-worthy state and is stated as such; it is not
   * a save-blocker here, but production completion WILL abort on it.
   */
  const unitHint = (index: number): string | undefined => {
    const it = items?.[index];
    if (!it?.productId || !it.unit) return undefined;
    const product = mergedProducts.find((p) => p.id === it.productId);
    if (!product) return undefined;
    const factor = tryFactorToBase(product, it.unit);
    if (factor === null) {
      return `تنبيه: المنتج مخزَّن بوحدة «${product.unit}» ولا يوجد تحويل معلن من «${it.unit}» — أضف التحويل في بطاقة المنتج أو استخدم وحدة المخزون.`;
    }
    if (factor === 1) return undefined;
    const inBase = (Number(it.quantity) || 0) * factor;
    return `يُخصم من المخزون: ${fmtNum(inBase, { maximumFractionDigits: 6 })} ${baseUnitOf(product)} للقطعة.`;
  };

  /**
   * Per-line unit hints, resolved once per render.
   *
   * `useFieldArray`'s `fields` length is known before the map runs, so the
   * whole array is computed up front — the render body previously called
   * `unitHint(index)` twice per row (once to test, once to print), which ran
   * the product lookup and the resolver twice for no benefit.
   */
  const unitHints = useMemo(
    () => fields.map((_f, i) => unitHint(i)),
    // `fields` is the array-length signal; the hint reads `items`/`mergedProducts`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fields, items, mergedProducts],
  );
  // Waste-inclusive, matching the total the service derives and stores
  // (quantity × unitCost × (1 + waste%)). The displayed total used to exclude
  // waste, so it never matched the stored figure for any BOM with a waste
  // percentage and the list, cost sheet and revision dialog all disagreed.
  const lineTotal = (index: number) => {
    const it = items?.[index];
    const cost = (Number(it?.quantity) || 0) * (Number(it?.unitCost) || 0);
    const waste = Number(it?.wastePercentage) || 0;
    return cost * (1 + waste / 100);
  };
  const bomTotal = (items ?? []).reduce((s, _, i) => s + lineTotal(i), 0);

  /**
   * Lines with no usable unit cost. Surfaced explicitly because the symptom is
   * otherwise invisible: a missing cost renders as an empty box, the row total
   * reads 0, and the BOM saves as valid — then `MaterialCostingService` aborts
   * production completion, or worse, books the material at zero.
   */
  const unpricedLines = (items ?? [])
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => !(Number(it?.unitCost) > 0) && !!it?.productId)
    .map(({ i }) => i);
  const unpricedLabels = (indices: number[]): string =>
    indices
      .map((i) => items?.[i]?.productName || items?.[i]?.productCode || `البند ${i + 1}`)
      .join('، ');

  const handleRemoveItem = (index: number) => {
    setRemoveIndex(index);
  };

  const masterCostOf = (productId: string | undefined): number | null => {
    const value = mergedProducts.find((row) => row.id === productId)?.costPrice;
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
  };

  /** The figure the costing stage would actually book for this line. */
  const costPlaceholder = (index: number): string => {
    const master = masterCostOf(items?.[index]?.productId);
    return master != null ? fmtNum(master) : 'أدخل التكلفة';
  };

  /**
   * State what the figure in this box WILL BE, so nobody has to guess whether it
   * survives to production.
   *
   * `BomItem.unitCost` is the AUTHORITATIVE formula cost: it is what the BOM total,
   * the cost sheet and the production material issue all use. Whatever is saved
   * here is what gets booked, permanently — production orders freeze it at
   * creation, and a later change to the product's master cost will NOT re-price
   * this BOM or any order already raised against it.
   *
   * The product master's `costPrice` is therefore an AUTHORING AID only: it
   * pre-fills this box so nobody retypes a figure the app already holds, and then
   * it is out of the picture. That is the opposite of the previous behaviour, where
   * `MaterialCostingService` preferred the master cost at completion — which meant
   * a typed figure here could be silently overruled later, with nothing shown and
   * nothing to approve.
   */
  const costSourceLabel = (index: number): string | undefined => {
    const it = items?.[index];
    if (!it?.productId) return undefined;
    const master = masterCostOf(it.productId);
    const typed = Number(it.unitCost);
    if (master == null) {
      return Number.isFinite(typed) && typed > 0
        ? 'تكلفة من القائمة (المنتج بلا تكلفة مخزنية)'
        : 'المنتج بلا تكلفة مخزنية — أدخل التكلفة يدويًا';
    }
    if (!Number.isFinite(typed) || typed < 0) {
      return `مقترحة من تكلفة المنتج: ${fmtNum(master)}`;
    }
    return Math.abs(typed - master) < 0.005
      ? 'مقترحة من تكلفة المنتج — ستُحفظ وتُستخدم كما هي'
      : `مستخدمة: تكلفة القائمة (المنتج الحالي ${fmtNum(master)})`;
  };

  /**
   * `unitCost` starts UNSET (undefined), not 0.
   *
   * It was seeded to 0, which is indistinguishable from a deliberately-zero
   * price once `registerNumber` maps a cleared input to `undefined`. With 0 the
   * field rendered a confident `0` and the schema (`.min(0)`) accepted it, so a
   * component whose cost nobody filled in produced a valid zero-cost BOM. It
   * now renders blank and stays invalid until a cost is known — which is the
   * honest state, and matches how `wastePercentage` already behaves.
   *
   * `bomFormSchema` is relaxed only in its INPUT type; a `.refine()` on the
   * object still refuses to save a BOM with any unpriced line, so "no line
   * without a cost" is unchanged — what changed is that the form can now
   * represent "not entered yet" instead of pre-seeding a misleading 0.
   */
  const handleAddItem = () => {
    append({ productId: '', productCode: '', productName: '', quantity: 1, unit: 'قطعة' });
  };

  /**
   * Auto-fill a component line's cost from the product master's inventory cost.
   *
   * The user had to retype, for every line, a figure the app already held: the
   * selected `Product` carries `costPrice` and this handler read four fields off
   * it and discarded the fifth. Every sibling form already does this —
   * `PurchaseOrderForm:121`, `GoodsReceiptForm:117`, `RequisitionForm:69` all set
   * their price from the picked product — the BOM form was simply the outlier.
   *
   * The auto-fill is an AUTHORING AID, not a live price feed. The figure written
   * here becomes `BomItem.unitCost`, which is the authoritative formula cost: it is
   * what the BOM total, the cost sheet and the production material issue all use,
   * and a production order freezes it at creation. Nothing re-reads
   * `Product.costPrice` at completion any more, so the saved value is exactly what
   * gets booked — which is why the label says "مقترحة" (suggested) and tells the
   * user to review it rather than implying a live rate.
   *
   *   - costPrice > 0  -> offer it as the starting figure. It is a reasonable
   *     default, not an authority: the user can override it freely.
   *   - costPrice 0    -> KEEP whatever is on the line. A component with no
   *     inventory cost still needs a cost from somewhere (freight, a landed
   *     price, a quote). Zeroing the field would destroy a typed value.
   *
   * Cost is only auto-filled while the field still holds the value WE put there.
   * Re-picking must never silently discard a figure the user typed on purpose,
   * and must never leave the previous product's price sitting on the new
   * product's line — so the cost is overwritten when it is zero, or when it
   * still equals the previously-selected product's master cost (i.e. untouched
   * since the auto-fill), and preserved in every other case.
   */
  const handleProductSelect = (index: number, productId: string) => {
    const previousId = items?.[index]?.productId ?? '';
    const product = mergedProducts.find((p) => p.id === productId);
    if (!product) return;
    setValue(`items.${index}.productId`, product.id);
    setValue(`items.${index}.productCode`, product.code);
    setValue(`items.${index}.productName`, product.name);
    // NOTE: the line's `unit` is deliberately NOT overwritten here.
    //
    // A BOM line's unit is the RECIPE unit — how much of this component one
    // piece of the product consumes — not the unit the component happens to
    // be stocked in. Those are different questions: a product stocked in kg
    // can easily consume 2 grams per piece, so `quantity: 2, unit: 'جرام'`
    // is a complete, correct line. Overwriting the unit with `product.unit`
    // (as this once did) silently reinterpreted a typed quantity on a
    // 1000x-different scale whenever the two units diverged.
    //
    // The unit is only seeded when it is still the EMPTY default a freshly
    // appended line carries — i.e. the user has not chosen one yet. Storage
    // scales the recipe quantity to the stock unit at completion via the
    // product master's `uomConversions`
    // (`MaterialCostingService.assertBomUnitsResolvable`), and the hint under
    // the unit field tells the author whether their pick will resolve.
    const currentUnit = items?.[index]?.unit;
    if (!currentUnit || currentUnit === 'قطعة') {
      setValue(`items.${index}.unit`, product.unit);
    }

    const incomingCost = masterCostOf(product.id);
    const currentUnitCost = Number(items?.[index]?.unitCost) || 0;
    const previousCost = masterCostOf(previousId);
    // True while the field still holds OUR figure rather than the user's own.
    const stillAutoFilled = previousCost != null && Math.abs(currentUnitCost - previousCost) < 0.005;

    if (incomingCost != null) {
      if (currentUnitCost <= 0 || stillAutoFilled) {
        setValue(`items.${index}.unitCost`, incomingCost);
      }
      return;
    }

    // The new product has NO master cost. A stale auto-fill from the previous
    // product must be cleared, or its price silently becomes this component's
    // price — the exact "priced but wrong" state the field-level source label
    // exists to expose. A figure the user typed is preserved.
    if (stillAutoFilled) {
      setValue(`items.${index}.unitCost`, undefined);
    }
  };

  return (
    <>
    <form onSubmit={handleSubmit(onSave)} className="flex flex-col gap-gutter-md font-warm-body">
      <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-3">
        <SelectField
          label="المنتج"
          options={productSelectOptions}
          placeholder="اختر المنتج"
          disabled={isEdit}
          error={errors.productId?.message}
          triggerClassName={warmTrigger}
          {...register('productId')}
        />
        <TextField
          label="اسم القائمة"
          error={errors.name?.message}
          className={warmField}
          {...register('name')}
        />
        <TextField
          label="الإصدار"
          error={errors.version?.message}
          className={`${warmField} font-warm-mono`}
          {...register('version')}
        />
      </div>
      {activeVersion && (
        <p
          role="note"
          className="flex items-start gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-warning-container px-gutter-md py-gutter-sm font-warm-label text-warm-label-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>تنبيه: هذا المنتج لديه قائمة مواد نشطة (الإصدار {activeVersion}). راجع الحاجة قبل إنشاء نسخة جديدة.</span>
        </p>
      )}
      <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-3">
        <SelectField
          label="المصنع / المستودع (اختياري)"
          options={[{ value: '', label: 'عام — كل المصانع' }, ...warehouseOptions]}
          error={errors.plantId?.message}
          triggerClassName={warmTrigger}
          {...register('plantId')}
        />
        <TextField
          label="ساري من"
          type="date"
          error={errors.effectiveFrom?.message}
          className={`${warmField} font-warm-mono`}
          {...register('effectiveFrom')}
        />
        <TextField
          label="ساري حتى"
          type="date"
          error={errors.effectiveTo?.message}
          className={`${warmField} font-warm-mono`}
          {...register('effectiveTo')}
        />
      </div>

      <div className="flex flex-col gap-gutter-sm">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="min-w-0">
            <h3 className="font-warm-headline text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">
              عناصر القائمة ({fields.length})
            </h3>
            <p className="mt-0.5 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              الكميات لكل <strong>وحدة واحدة</strong> من المنتج النهائي: لكل بند منتج وكمية ووحدة وتكلفة. أمر الإنتاج يضرب هذه الوصفة في الكمية المطلوبة. البنود المكررة لنفس المنتج تُجمع عند الحفظ.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddItem}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant px-gutter-sm font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
          >
            + إضافة عنصر
          </button>
        </div>
        {fields.map((field, index) => {
          const hint = unitHints[index];
          return (
          <div key={field.id} className="flex flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
            {/*
              The layout is driven by the DIALOG's width, never the viewport's.

              This row used to switch to six columns at `lg` -- a VIEWPORT
              breakpoint -- while the dialog is only `max-w-2xl`. At a desktop
              viewport the six tracks (100 + 150 + 150 + 110 + gaps + the remove
              button) filled the entire content box, leaving the product select
              about 14px wide: its label stacked one letter per line and the row
              grew to the height in the bug report. A full-width product row plus
              a 2-up grid for the numbers is legible at every width the dialog
              can have, and the remove action sits in the card header where it
              cannot be mistaken for a dialog-level cancel.
            */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-warm-label text-warm-label-lg text-light-on-surface dark:text-dark-on-surface">
                بند {index + 1}
              </span>
              {fields.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleRemoveItem(index)}
                  aria-label={`إزالة بند ${items?.[index]?.productName || items?.[index]?.productCode || index + 1}`}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-warm px-2 font-warm-label text-warm-label-sm text-light-error transition-colors hover:bg-light-error-container/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:text-dark-error dark:hover:bg-dark-error-container/40 dark:focus-visible:ring-dark-error"
                >
                  إزالة
                </button>
              )}
            </div>

            <SelectField
              label="منتج البند"
              options={componentSelectOptions}
              placeholder="اختر المنتج"
              error={errors.items?.[index]?.productId?.message}
              value={items?.[index]?.productId ?? ''}
              onChange={(e) => handleProductSelect(index, e.target.value)}
              triggerClassName={warmTrigger}
            />

            <div className="grid grid-cols-1 gap-gutter-sm sm:grid-cols-2">
              <TextField
                label="الكمية لكل وحدة"
                type="number"
                step="any"
                {...register(`items.${index}.quantity`, registerNumber)}
                error={errors.items?.[index]?.quantity?.message}
                className={warmField}
              />
              <SelectField
                label="وحدة الاستهلاك للقطعة"
                options={lineUnitOptions}
                {...register(`items.${index}.unit`)}
                error={errors.items?.[index]?.unit?.message}
                triggerClassName={warmTrigger}
              />
              <TextField
                label="تكلفة الوحدة"
                type="number"
                step="any"
                {...register(`items.${index}.unitCost`, registerNumber)}
                error={errors.items?.[index]?.unitCost?.message}
                placeholder={costPlaceholder(index)}
                hint={costSourceLabel(index)}
                className={warmField}
              />
              <TextField
                label="نسبة الهدر %"
                type="number"
                step="any"
                {...register(`items.${index}.wastePercentage`, registerNumber)}
                className={warmField}
              />
            </div>
          {hint && (
            <p role="note" className="pe-1 font-warm-body text-warm-body-sm text-light-warning dark:text-dark-warning">{hint}</p>
          )}
          <p className="pe-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {/* C15: `toLocaleString(undefined, …)` had NO locale, so these
                figures followed the browser default while every sibling total
                in the module rendered through the shared ar-EG formatter. Each
                figure+unit pair is now isolated so the neutral space between a
                numeral and an Arabic unit word cannot migrate across the run. */}
            إجمالي السطر: <bdi dir="ltr">{fmtCurrency(lineTotal(index))}</bdi>
            {' '}• الكمية مع الهالك: <bdi dir="ltr">{fmtNum(wasteAdjustedQty(index), { maximumFractionDigits: 3 })} {items?.[index]?.unit ?? ''}</bdi>
          </p>
        </div>
          );
        })}
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container px-gutter-md py-gutter-sm font-warm-label text-warm-label-lg dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">إجمالي القائمة لكل وحدة (يشمل نسبة الهدر)</span>
          <bdi dir="ltr" className="font-warm-mono text-warm-mono-md font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface">{fmtCurrency(bomTotal)}</bdi>
        </div>
        <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">تحقق من توافر مخزون المكونات قبل الحفظ — لا يفحص النموذج الأرصدة تلقائيًا.</p>
        {unpricedLines.length > 0 && (
          <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
            بنود بلا تكلفة وحدة: {unpricedLabels(unpricedLines)} — تكلفة الوحدة مطلوبة لكل بند قبل الحفظ.
          </p>
        )}
        {errors.items?.message && (
          <p className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">{errors.items.message}</p>
        )}
      </div>

      <TextAreaField
        label="ملاحظات"
        error={errors.notes?.message}
        rows={2}
        placeholder="تعليمات الخلط أو التجميع..."
        className={warmField}
        {...register('notes')}
      />

      <div className="flex flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant pt-gutter-sm dark:border-dark-outline-variant">
        <button
          type="submit"
          disabled={isLoading}
          className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
        >
          {isLoading ? 'جاري الحفظ...' : 'حفظ'}
        </button>
      </div>
    </form>
    <ConfirmDialog
      open={removeIndex !== null}
      onOpenChange={(open) => { if (!open) setRemoveIndex(null); }}
      title="إزالة البند"
      description={removeIndex !== null ? `حذف "${removeLabel}" من القائمة؟ لا يمكن التراجع بعد الحفظ.` : ''}
      confirmLabel="إزالة"
      variant="destructive"
      onConfirm={() => { if (removeIndex !== null) remove(removeIndex); setRemoveIndex(null); }}
    />
    </>
  );
}
