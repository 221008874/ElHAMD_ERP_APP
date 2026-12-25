import { useEffect, useMemo, useRef, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { TextField, SelectField, TextAreaField } from '../../../components/forms';
import { unitOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
import { purchasePriceOf, purchasePriceSource } from '../../../lib/purchasePrice';
import { purchaseOrderFormSchema, type PurchaseOrderFormData } from '../../../schemas/purchaseOrderSchema';
import type { Product } from '../../../types/firebase/products';
import type { PurchaseRequisition } from '../../../types/firebase/purchase_requisitions';
import { supplierPaymentTermsLabel, type Supplier } from '../../../types/firebase/suppliers';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { costCenterService } from '../../../services/CostCenterService';
import { suppliersService } from '../../../services/SuppliersService';
import { productsService } from '../../../services/ProductsService';
import { procurementService } from '../../../services/ProcurementService';
import { costCenterOption, ensureOption, productOption, supplierOption, type SelectOption } from '../../../lib/selectLabels';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';

interface PurchaseOrderFormProps {
  defaultValues?: Partial<PurchaseOrderFormData>;
  onSave: (data: PurchaseOrderFormData) => void;
  isLoading?: boolean;
  supplierOptions: SelectOption[];
  productOptions: SelectOption[];
  products: Product[];
  /** DISPLAY ONLY: full supplier records for commercial context (terms/currency). */
  suppliers?: Supplier[];
  /** DISPLAY ONLY: approved requisitions for the existing requisitionId field. */
  requisitionOptions?: { value: string; label: string }[];
  /** DISPLAY ONLY: active warehouses for the optional receiving-warehouse field. */
  warehouseOptions?: { value: string; label: string }[];
}

export function PurchaseOrderForm({ defaultValues, onSave, isLoading, supplierOptions, productOptions, products, suppliers, requisitionOptions, warehouseOptions }: PurchaseOrderFormProps) {
  const defaultWarehouseId = useDefaultWarehouseId();
  const { register, handleSubmit, control, watch, setValue, getValues, formState: { errors } } = useForm<PurchaseOrderFormData>({
    resolver: zodResolver(purchaseOrderFormSchema),
    defaultValues: {
      supplierId: '',
      costCenterId: '',
      requisitionId: '',
      // System default warehouse (General Settings); explicit props still win.
      warehouseId: defaultWarehouseId ?? '',
      expectedDelivery: '',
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
  // The picker read is capped, so the held cost centre can sit off the page;
  // resolve it by id or the field would render its placeholder and lose the value.
  const costCenterRows = useSelectedReferences({
    rows: costCenters?.data,
    ids: [watch('costCenterId')],
    service: costCenterService,
    collection: 'costCenters',
  });
  const costCenterOptions = costCenterRows.map((c) => costCenterOption(c));

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const items = watch('items');
  const supplierId = watch('supplierId');
  const selectedSupplier = (suppliers ?? []).find((s) => s.id === supplierId) ?? null;

  // Same off-page problem for the two row-level pickers: a line product (or the
  // supplier) outside the loaded page must still show its label.
  const mergedProducts = useSelectedReferences({
    rows: products,
    ids: items?.map((item) => item?.productId) ?? [],
    service: productsService,
    collection: 'products',
  });
  const mergedSuppliers = useSelectedReferences({
    rows: suppliers,
    ids: [supplierId],
    service: suppliersService,
    collection: 'suppliers',
  });
  const supplierSelectOptions = useMemo(
    () => mergedSuppliers.reduce<SelectOption[]>((acc, s) => ensureOption(acc, supplierOption(s)), supplierOptions),
    [mergedSuppliers, supplierOptions],
  );
  const productSelectOptions = useMemo(
    () => mergedProducts.reduce<SelectOption[]>((acc, p) => ensureOption(acc, productOption(p)), productOptions),
    [mergedProducts, productOptions],
  );

  const requisitionId = watch('requisitionId');
  const lastPrefilledRequisitionId = useRef<string | null>(null);

  // When a requisition is selected, prefill the form with requisition details.
  // Runs ONCE per requisition id: the items rewrite below changes `fields`, so
  // a `fields` dependency here would re-trigger the effect in an endless
  // fetch/rewrite loop that wipes anything the user edits in the dialog.
  useEffect(() => {
    if (!requisitionId || lastPrefilledRequisitionId.current === requisitionId) return;
    lastPrefilledRequisitionId.current = requisitionId;
    procurementService.requisitions.getById(requisitionId).then((requisition: PurchaseRequisition | null) => {
      if (!requisition) return;

      // Populate notes with requisition notes and department
      const requisitionNotes = [
        requisition.notes,
        requisition.department ? `القسم: ${requisition.department}` : null,
      ].filter(Boolean).join('\n');
      if (requisitionNotes && !getValues('notes')) {
        setValue('notes', requisitionNotes);
      }

      // Populate items from requisition (replace existing items)
      if ((requisition.items ?? []).length > 0) {
        // Clear existing items
        for (let i = fields.length - 1; i >= 0; i--) {
          remove(i);
        }

        // Add requisition items
        requisition.items.forEach((reqItem) => {
          append({
            productId: reqItem.productId,
            productCode: reqItem.productCode || '',
            productName: reqItem.productName || '',
            quantity: reqItem.quantity,
            unit: reqItem.unit || '',
            totalPrice: 0, // Will be calculated when unitPrice is set
          });
        });
      }
    }).catch((error: unknown) => {
      console.warn('Failed to fetch requisition details:', error);
      // Continue with empty form if service call fails
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per requisition id; `fields` would self-retrigger
  }, [requisitionId]);

  const supplierTerms = selectedSupplier
    ? supplierPaymentTermsLabel(selectedSupplier.paymentTerms, selectedSupplier.paymentTermsText)
    : '';

  /**
   * A fresh line starts with NO price rather than a price of 0.
   *
   * `unitPrice: 0` was indistinguishable from a deliberately free line once the
   * input was cleared, and it passed the schema's `.min(0)` — so a purchase
   * order nobody priced was a valid purchase order, and posting its receipt
   * booked `Dr Inventory 0 / Cr Accounts Payable 0` while still raising the
   * stock quantity. `purchaseOrderFormSchema` now leaves the field optional in
   * the input type and refines it back at the boundary, which is what lets the
   * blank state exist.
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
   * Seed the line from the picked product, and say which price it came from.
   *
   * The price used to be `product.unitPrice` — the RETAIL price. Accepting that
   * autofill capitalised the entire sales margin into purchased inventory,
   * because `postGoodsReceipt` books the receipt's price as `Dr Inventory`.
   * `costPrice` is the purchase cost, so it is the figure shown.
   *
   * Overwrite-on-reselect is guarded the same way `BomForm` guards a component
   * cost: a price the user typed for THIS product is preserved, and a price we
   * put there ourselves is replaced. Without the guard, correcting a mis-selected
   * product silently discarded a negotiated price.
   */
  const handleProductSelect = (index: number, productId: string) => {
    const product = mergedProducts.find((p) => p.id === productId);
    if (!product) return;
    const previousId = items?.[index]?.productId ?? '';
    const previousAutoPrice = purchasePriceOf(mergedProducts.find((p) => p.id === previousId));
    const currentPrice = Number(items?.[index]?.unitPrice);
    // True while the field still holds OUR figure rather than the user's own.
    const stillAutoFilled =
      previousAutoPrice != null && Number.isFinite(currentPrice) && Math.abs(currentPrice - previousAutoPrice) < 0.005;

    setValue(`items.${index}.productId`, product.id);
    setValue(`items.${index}.productCode`, product.code);
    setValue(`items.${index}.productName`, product.name);
    setValue(`items.${index}.unit`, product.unit);

    const seeded = purchasePriceOf(product);
    // Never leave the previous product's price sitting on the new line: a stale
    // auto-fill is exactly the "priced but wrong" state. A typed price survives.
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

  /**
   * Lines with no usable price. Surfaced explicitly, because the symptom is
   * otherwise invisible: an unpriced line looks like any other line until the
   * receipt posts inventory at zero.
   */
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
        label="المورد"
        options={supplierSelectOptions}
        placeholder="اختر المورد..."
        error={errors.supplierId?.message}
        {...register('supplierId')}
      />
      {selectedSupplier ? (
        <div className="rounded-warm border bg-muted/30 p-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <span>شروط الدفع: {supplierTerms || '—'}</span>
          <span> · العملة: {selectedSupplier.currency || '—'}</span>
        </div>
      ) : null}
      {requisitionOptions !== undefined ? (
        <SelectField
          label="طلب الاحتياج"
          options={requisitionOptions}
          placeholder="اختر طلب الاحتياج المعتمد (اختياري)"
          error={errors.requisitionId?.message}
          {...register('requisitionId')}
        />
      ) : null}
      <SelectField
        label="مركز التكلفة"
        options={costCenterOptions}
        placeholder="اختر مركز التكلفة (اختياري)"
        error={errors.costCenterId?.message}
        onSearchChange={setCostCenterSearch}
        {...register('costCenterId')}
      />
      {warehouseOptions !== undefined ? (
        <SelectField
          label="المستودع"
          options={warehouseOptions}
          placeholder="اختر المستودع (اختياري)"
          error={errors.warehouseId?.message}
          {...register('warehouseId')}
        />
      ) : null}
      <TextField
        label="التسليم المتوقع"
        type="date"
        error={errors.expectedDelivery?.message}
        {...register('expectedDelivery')}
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
          <label className="text-sm font-medium">بنود أمر الشراء</label>
          <button
            type="button"
            onClick={handleAddItem}
            className="text-xs text-blue-600 hover:underline"
          >
            + إضافة عنصر
          </button>
        </div>
        {/*
          The row is sized by the DIALOG, not the viewport.

          It used to be `lg:grid-cols-[1fr_80px_80px_100px_100px_auto]` -- a
          VIEWPORT breakpoint -- inside a `max-w-2xl` FormDialog. At a desktop
          viewport that is 468px of non-negotiable tracks plus gaps, so the
          product column collapsed and the numeric fields were clipped. A
          full-width product row plus a 2-up numeric grid stays legible at every
          dialog width, and the remove action moves into the card header where
          it cannot be misread as a dialog-level cancel.
        */}
        {fields.map((field, index) => (
          <div key={field.id} className="flex flex-col gap-2 rounded-warm border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
                بند {index + 1}
              </span>
              <button
                type="button"
                onClick={() => remove(index)}
                className="inline-flex min-h-[44px] items-center rounded-warm px-2 text-sm font-medium text-light-error transition-colors hover:bg-light-error-container/40 dark:text-dark-error dark:hover:bg-dark-error-container/40"
              >
                إزالة
              </button>
            </div>
            <SelectField
              label="المنتج"
              options={productSelectOptions}
              placeholder="اختر..."
              error={errors.items?.[index]?.productId?.message}
              value={items?.[index]?.productId ?? ''}
              onChange={(e) => handleProductSelect(index, e.target.value)}
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
              <SelectField
                label="الوحدة"
                options={unitOptions}
                {...register(`items.${index}.unit`)}
                error={errors.items?.[index]?.unit?.message}
              />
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
              <TextField
                label="الإجمالي"
                type="number"
                step="any"
                {...register(`items.${index}.totalPrice`, registerNumber)}
                error={errors.items?.[index]?.totalPrice?.message}
                readOnly
              />
            </div>
          </div>
        ))}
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
