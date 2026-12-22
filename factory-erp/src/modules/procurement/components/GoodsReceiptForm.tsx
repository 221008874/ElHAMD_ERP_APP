import { Fragment, useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import type { SelectOption } from '../../../lib/selectLabels';
import { unitOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
import { purchasePriceOf, purchasePriceSource } from '../../../lib/purchasePrice';
import { goodsReceiptFormSchema, type GoodsReceiptFormData } from '../../../schemas/goodsReceiptSchema';
import type { Product } from '../../../types/firebase/products';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { costCenterService } from '../../../services/CostCenterService';
import { productsService } from '../../../services/ProductsService';
import { procurementService } from '../../../services/ProcurementService';
import { costCenterOption, ensureOption, productOption } from '../../../lib/selectLabels';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { usePurchaseOrderById } from '../hooks/useProcurement';

/** Display-only PO context for the receipt form (no payload effect). */
export interface PoLineHint {
  productId: string;
  quantity: number;
  unit: string;
  /** The ordered price, so the receipt starts priced like the order. */
  unitPrice?: number;
}

export interface PoDisplayHint {
  supplierName?: string;
  expectedDelivery?: string;
  itemsCount?: number;
  total?: number;
  lines: PoLineHint[];
}

interface GoodsReceiptFormProps {
  defaultValues?: Partial<GoodsReceiptFormData>;
  onSave: (data: GoodsReceiptFormData) => void;
  isLoading?: boolean;
  purchaseOrderOptions: SelectOption[];
  warehouseOptions: { value: string; label: string }[];
  productOptions: SelectOption[];
  products: Product[];
  inheritedCostCenterFrom?: string;
  /** Read-only PO context keyed by PO id (supplier/delivery/ordered lines). */
  poHints?: Record<string, PoDisplayHint>;
}

export function GoodsReceiptForm({ defaultValues, onSave, isLoading, purchaseOrderOptions, warehouseOptions, productOptions, products, inheritedCostCenterFrom, poHints }: GoodsReceiptFormProps) {
  const defaultWarehouseId = useDefaultWarehouseId();
  const { register, handleSubmit, control, watch, setValue, getValues, formState: { errors } } = useForm<GoodsReceiptFormData>({
    resolver: zodResolver(goodsReceiptFormSchema),
    defaultValues: {
      purchaseOrderId: '',
      // System default warehouse (General Settings); explicit props still win.
      warehouseId: defaultWarehouseId ?? '',
      costCenterId: '',
      notes: '',
      items: [],
      ...defaultValues,
    },
  });

  // Settings may resolve after mount — prefill once known, never overriding a choice.
  useEffect(() => {
    if (defaultWarehouseId && !getValues('warehouseId')) {
      setValue('warehouseId', defaultWarehouseId);
    }
  }, [defaultWarehouseId, getValues, setValue]);

  const [costCenterSearch, setCostCenterSearch] = useState('');
  const { data: costCenters } = useCostCenterList({ pageSize: 200, search: costCenterSearch });
  // The picker read is capped, so a held cost centre (inherited from the PO, or
  // picked earlier) can sit off the page; resolve it by id or the field renders
  // its placeholder and silently drops the inherited value.
  const costCenterRows = useSelectedReferences({
    rows: costCenters?.data,
    ids: [watch('costCenterId'), inheritedCostCenterFrom],
    service: costCenterService,
    collection: 'costCenters',
  });
  const costCenterOptions = costCenterRows.map((c) => costCenterOption(c));

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const items = watch('items');
  const selectedPoId = watch('purchaseOrderId');
  const poHint = selectedPoId ? poHints?.[selectedPoId] : undefined;

  // Fetch full PO object for service calls that require it (e.g., getReceivedByProductInPoUnits)
  const { data: selectedPO } = usePurchaseOrderById(selectedPoId || null);

  // Store received quantities for display
  const [receivedByProduct, setReceivedByProduct] = useState<Map<string, number>>(new Map());

  // A line product outside the loaded page must still show its label.
  const mergedProducts = useSelectedReferences({
    rows: products,
    ids: items?.map((item) => item?.productId) ?? [],
    service: productsService,
    collection: 'products',
  });
  const productSelectOptions = useMemo(
    () => mergedProducts.reduce<SelectOption[]>((acc, p) => ensureOption(acc, productOption(p)), productOptions),
    [mergedProducts, productOptions],
  );

  // When a PO is selected, prefill the form with PO lines minus already received quantities
  useEffect(() => {
    if (selectedPoId && poHint && poHint.lines && selectedPO && (items ?? []).length === 0) {
      // Fetch received quantities for this PO
      procurementService.getReceivedByProductInPoUnits(selectedPO).then((received) => {
        setReceivedByProduct(received);
        // Received is reported per PRODUCT, so it must be allocated across the
        // PO's lines once. Subtracting the full received quantity from every
        // line of the same product under-fills the receipt (or skips lines that
        // are still outstanding).
        const remainingReceived = new Map(received);
        const newItems = poHint.lines
          .map((poLine) => {
            const outstanding = remainingReceived.get(poLine.productId) ?? 0;
            const receivedQty = Math.min(poLine.quantity, outstanding);
            remainingReceived.set(poLine.productId, outstanding - receivedQty);
            const remaining = Math.max(0, poLine.quantity - receivedQty);
            // Only add lines with remaining quantity > 0
            if (remaining > 0) {
              // The code and the name are REQUIRED by `goodsReceiptFormSchema`,
              // and nothing else fills them: the comment used to say
              // "Will be filled by handleProductSelect", but the prefill never
              // calls it, so every line was rejected and the receipt could not
              // be saved at all. Resolve them from the loaded product list.
              const product = mergedProducts.find((p) => p.id === poLine.productId);
              const unitPrice = poLine.unitPrice;
              const priced = typeof unitPrice === 'number' && Number.isFinite(unitPrice);
              return {
                productId: poLine.productId,
                productCode: product?.code ?? poLine.productId,
                productName: product?.name ?? poLine.productId,
                quantity: remaining,
                unit: poLine.unit || product?.unit || '',
                ...(priced ? { unitPrice, totalPrice: remaining * unitPrice } : { totalPrice: 0 }),
              };
            }
            return null; // Skip fully received lines
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);
        
        // Only update if we have items to add
        if (newItems.length > 0) {
          // Clear existing items and add new ones
          for (let i = fields.length - 1; i >= 0; i--) {
            remove(i);
          }
          newItems.forEach((item) => append(item));
        }
      }).catch((error) => {
        console.warn('Failed to fetch received quantities for PO:', error);
        setReceivedByProduct(new Map());
        // Continue with empty form if service call fails
      });
    } else if (!selectedPoId) {
      setReceivedByProduct(new Map());
    }
  }, [selectedPoId, poHint, items, selectedPO, append, remove, fields]);

  /**
   * A fresh line starts UNPRICED, not priced at 0.
   *
   * On a receipt the consequence of a seeded 0 was worse than on a purchase
   * order: `postGoodsReceipt` re-derives `unitCost` from this price and posts it
   * as `Dr Inventory`, so an unpriced receipt line raised the stock quantity
   * with a value of zero. See `purchaseOrderFormSchema` for the full rationale.
   */
  const handleAddItem = () => {
    append({
      productId: '',
      productCode: '',
      productName: '',
      quantity: 1,
      unit: '',
      totalPrice: 0,
    });
  };

  /**
   * Seed the line from the picked product.
   *
   * The price used to be `product.unitPrice` — the RETAIL price — so receiving
   * goods booked inventory at the price the company sells them for. `costPrice`
   * is the purchase cost and is what the receipt's `Dr Inventory` should carry.
   *
   * NOTE (left as-is, tracked as its own defect): this seeds from the PRODUCT
   * MASTER even though the receipt is explicitly linked to a purchase order and
   * `ProcurementService.assertReceiptPricesMatchPo` validates against the PO
   * line. When a PO was priced by negotiation the two disagree and the service
   * rejects the form's own autofill. Inheriting the PO line price is the correct
   * fix and is deliberately not bundled here, because it changes which document
   * is authoritative for a price and is a business decision.
   *
   * Re-selection is guarded the way `BomForm` guards a component cost: a price
   * the user typed is preserved; a price we seeded is replaced.
   */
  const handleProductSelect = (index: number, productId: string) => {
    const product = mergedProducts.find((p) => p.id === productId);
    if (!product) return;
    const previousId = items?.[index]?.productId ?? '';
    const previousAutoPrice = purchasePriceOf(mergedProducts.find((p) => p.id === previousId));
    const currentPrice = Number(items?.[index]?.unitPrice);
    const stillAutoFilled =
      previousAutoPrice != null && Number.isFinite(currentPrice) && Math.abs(currentPrice - previousAutoPrice) < 0.005;

    setValue(`items.${index}.productId`, product.id);
    setValue(`items.${index}.productCode`, product.code);
    setValue(`items.${index}.productName`, product.name);
    setValue(`items.${index}.unit`, product.unit);

    const seeded = purchasePriceOf(product);
    if (seeded != null && (currentPrice <= 0 || !Number.isFinite(currentPrice) || stillAutoFilled)) {
      setValue(`items.${index}.unitPrice`, seeded);
      const qty = items?.[index]?.quantity ?? 1;
      setValue(`items.${index}.totalPrice`, qty * seeded);
    } else if (seeded == null && stillAutoFilled) {
      setValue(`items.${index}.unitPrice`, undefined);
      setValue(`items.${index}.totalPrice`, 0);
    }
  };

  const handleQuantityChange = (index: number, qty: number) => {
    const unitPrice = items?.[index]?.unitPrice ?? 0;
    setValue(`items.${index}.totalPrice`, qty * unitPrice);
  };

  /** Lines with no usable price — the receipt cannot be posted until these are priced. */
  const unpricedLines = (items ?? [])
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => !(Number(it?.unitPrice) > 0) && !!it?.productId)
    .map(({ i }) => i);
  const unpricedLabels = (indices: number[]): string =>
    indices
      .map((i) => items?.[i]?.productName || items?.[i]?.productCode || `البند ${i + 1}`)
      .join('، ');

  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4">
      <SelectField
        label="أمر الشراء"
        options={purchaseOrderOptions}
        placeholder="اختر أمر الشراء"
        error={errors.purchaseOrderId?.message}
        {...register('purchaseOrderId')}
      />
      {poHint && (
        <div className="rounded-warm border bg-muted/30 p-3 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <div>المورد: {poHint.supplierName ?? '—'} · التسليم المتوقع: {poHint.expectedDelivery ?? '—'}</div>
          <div>الأصناف: {poHint.itemsCount ?? poHint.lines.length} · إجمالي الأمر: {poHint.total ?? '—'}</div>
          {poHint.lines.length > 0 && (
            <div>
              المستلم سابقاً: {poHint.lines.map(l => receivedByProduct.get(l.productId) ?? 0).reduce((a, b) => a + b, 0)} /
              مطلوب: {poHint.lines.map(l => l.quantity).reduce((a, b) => a + b, 0)}
            </div>
          )}
        </div>
      )}
      <SelectField
        label="مركز التكلفة"
        options={costCenterOptions}
        placeholder="اختر مركز التكلفة (اختياري)"
        error={errors.costCenterId?.message}
        onSearchChange={setCostCenterSearch}
        value={watch('costCenterId') ?? ''}
        onChange={(e) => setValue('costCenterId', e.target.value)}
      />
      {inheritedCostCenterFrom && defaultValues?.costCenterId ? (
        <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">موروث من {inheritedCostCenterFrom}</p>
      ) : null}
      <SelectField
        label="المستودع"
        options={warehouseOptions}
        placeholder="اختر المستودع"
        error={errors.warehouseId?.message}
        {...register('warehouseId')}
      />
      <ProgressiveDisclosure label="تفاصيل إضافية">
        <TextAreaField
          label="ملاحظات"
          error={errors.notes?.message}
          {...register('notes')}
        />
      </ProgressiveDisclosure>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-sm font-medium">بنود الاستلام</label>
          <button
            type="button"
            onClick={handleAddItem}
            className="text-xs text-blue-600 hover:underline"
          >
            + إضافة عنصر
          </button>
        </div>
        <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم التشغيلة والتسلسلي وتاريخ الانتهاء اختيارية لكل بند (تُستخدم لتتبع الدفعات).</p>
        {fields.map((field, index) => {
          const lineProductId = items?.[index]?.productId ?? '';
          const ordered = lineProductId ? poHint?.lines.find((l) => l.productId === lineProductId) : undefined;
          const enteredQty = items?.[index]?.quantity ?? 0;
          return (
          <Fragment key={field.id}>
          {/* `grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_80px_80px_100px_100px_auto]`.
              The bare six-track template was 468px of non-negotiable width (360px
              of fixed tracks + 40px of gaps + 24px of padding + ~44px for the
              remove button) inside a `max-w-2xl` FormDialog whose body is only
              ~240px at a 320px viewport: the `1fr` product column collapsed to 0
              and every numeric field was clipped and unreachable. One column per
              field below `sm`, two at `sm`, and the original one-line-per-item
              layout from `lg` up. `items-end` is kept on every step so the
              labels/controls of a wrapped row still baseline-align. */}
          <div className="grid grid-cols-1 items-end gap-2 rounded-warm border p-3 sm:grid-cols-2 lg:grid-cols-[1fr_80px_80px_100px_100px_auto]">
            <div>
              <SelectField
                label="المنتج"
                options={productSelectOptions}
                placeholder="اختر..."
                error={errors.items?.[index]?.productId?.message}
                value={items?.[index]?.productId ?? ''}
                onChange={(e) => handleProductSelect(index, e.target.value)}
              />
            </div>
            <div>
              <TextField
                label="الكمية"
                type="number"
                step="any"
                {...register(`items.${index}.quantity`, {
                  ...registerNumber,
                  onChange: (e) => handleQuantityChange(index, Number(e.target.value)),
                })}
                error={errors.items?.[index]?.quantity?.message}
              />
            </div>
            <div>
              <SelectField
                label="الوحدة"
                options={unitOptions}
                {...register(`items.${index}.unit`)}
                error={errors.items?.[index]?.unit?.message}
              />
            </div>
            <div>
              <TextField
                label="سعر الوحدة"
                type="number"
                step="any"
                {...register(`items.${index}.unitPrice`, {
                  ...registerNumber,
                  onChange: (e) => {
                    const price = Number(e.target.value);
                    const qty = items?.[index]?.quantity ?? 1;
                    setValue(`items.${index}.totalPrice`, qty * price);
                  },
                })}
                error={errors.items?.[index]?.unitPrice?.message}
                placeholder={(() => {
                  const seeded = purchasePriceOf(mergedProducts.find((p) => p.id === items?.[index]?.productId));
                  return seeded != null ? String(seeded) : 'أدخل السعر';
                })()}
                hint={(() => {
                  const product = mergedProducts.find((p) => p.id === items?.[index]?.productId);
                  if (!product) return undefined;
                  const source = purchasePriceSource(product);
                  if (source === 'cost') return 'تكلفة المنتج (سعر الشراء)';
                  if (source === 'sale') return 'المنتج بلا تكلفة مخزنية — المعروض سعر البيع';
                  return 'المنتج بلا سعر مسجل — أدخل سعر الشراء يدويًا';
                })()}
              />
            </div>
            <div>
              <TextField
                label="الإجمالي"
                type="number"
                step="any"
                {...register(`items.${index}.totalPrice`, registerNumber)}
                error={errors.items?.[index]?.totalPrice?.message}
                readOnly
              />
            </div>
            <button
              type="button"
              onClick={() => remove(index)}
              className="mb-1 text-sm text-red-500 hover:underline"
            >
              إزالة
            </button>
          </div>
          {/* Same reason as the row above. The optional lot / serial / expiry
              grid was `grid-cols-3` with no responsive variant, and a native
              `type="date"` control carries a large intrinsic minimum width, so
              at a 66px track it was clipped with no way to scroll to it. */}
          <div className="grid grid-cols-1 items-end gap-2 rounded-warm border border-dashed p-3 sm:grid-cols-3">
            <div>
              <TextField
                label="رقم التشغيلة (اختياري)"
                placeholder="LOT-..."
                {...register(`items.${index}.lotNumber`)}
                error={errors.items?.[index]?.lotNumber?.message}
              />
            </div>
            <div>
              <TextField
                label="الرقم التسلسلي (اختياري)"
                placeholder="SN-..."
                {...register(`items.${index}.serialNumber`)}
                error={errors.items?.[index]?.serialNumber?.message}
              />
            </div>
            <div>
              <TextField
                label="تاريخ الانتهاء (اختياري)"
                type="date"
                {...register(`items.${index}.expiryDate`)}
                error={errors.items?.[index]?.expiryDate?.message}
              />
            </div>
          </div>
          {ordered && (
            <p className="-mt-1 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
              المطلوب في أمر الشراء: {ordered.quantity} {ordered.unit} ·
              المستلم سابقاً: {receivedByProduct.get(lineProductId) ?? 0} {ordered.unit} ·
              المتبقي: {Math.max(0, ordered.quantity - (receivedByProduct.get(lineProductId) ?? 0))} {ordered.unit}
            </p>
          )}
          {ordered && enteredQty > Math.max(0, ordered.quantity - (receivedByProduct.get(lineProductId) ?? 0)) && (
            <p className="-mt-1 text-xs text-amber-700">تنبيه: الكمية تتجاوز المتبقي في أمر الشراء — تحقق قبل الحفظ.</p>
          )}
          </Fragment>
          );
        })}
        {unpricedLines.length > 0 && (
          <p role="alert" className="text-sm text-light-error dark:text-dark-error">
            بنود بلا سعر شراء: {unpricedLabels(unpricedLines)} — سعر الوحدة مطلوب لكل بند قبل الحفظ.
          </p>
        )}
        {errors.items?.message && (
          <p className="text-sm text-red-500">{errors.items.message}</p>
        )}
      </div>

      <div className="flex justify-end gap-3">
        <button
          type="submit"
          disabled={isLoading}
          className="rounded-warm bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-medium text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-container dark:hover:bg-dark-primary-container disabled:opacity-50"
        >
          {isLoading ? 'جاري الحفظ...' : 'حفظ'}
        </button>
      </div>
    </form>
  );
}
