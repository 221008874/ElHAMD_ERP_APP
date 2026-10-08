import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useReactTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useMovementList, useCreateAdjustment, useStockLevel } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { useUserList } from '../../../hooks/useUsers';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { registerNumber } from '../../../lib/formNumber';
import { SelectField } from '../../../components/forms/SelectField';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { arDate } from '../../../lib/arLocale';
import type { StockMovement } from '../../../types/firebase/stock_movements';

const adjustmentSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  warehouseId: z.string().min(1, 'المستودع مطلوب'),
  newQuantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).min(0, 'لا يمكن أن تكون الكمية سالبة'),
  reason: z.enum(['DAMAGE', 'LOSS', 'COUNT_CORRECTION', 'PRODUCTION_USAGE', 'OTHER']),
  notes: z.string().optional(),
});

type AdjustmentFormData = z.infer<typeof adjustmentSchema>;

const reasonOptions = [
  { value: 'DAMAGE', label: 'تلف' },
  { value: 'LOSS', label: 'خسارة' },
  { value: 'COUNT_CORRECTION', label: 'تصحيح العد' },
  { value: 'PRODUCTION_USAGE', label: 'استخدام إنتاجي' },
  { value: 'OTHER', label: 'أخرى' },
];

import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

export default function StockAdjustmentsPage() {
  const [search, setSearch] = useState('');
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);

  const pageSize = 20;
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');

  const { data: listData, isLoading, error, refetch } = useMovementList({
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    movementType: 'adjustment',
    search: search || undefined,
  });

  const adjustMutation = useCreateAdjustment();

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });
  const { data: userList } = useUserList({ pageSize: 500 });
  const defaultWarehouseId = useDefaultWarehouseId();

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  useEffect(() => {
    // Deep-link support (display only): prefill the existing local search from
    // ?search=. Absent/empty param preserves current behavior (empty search).
    const q = searchParams.get('search') ?? '';
    if (q) {
      setSearch(q);
      setPage(0);
    }
  }, [searchParams]);

  const form = useForm<AdjustmentFormData>({
    resolver: zodResolver(adjustmentSchema),
    defaultValues: { productId: '', warehouseId: '', newQuantity: 0, reason: 'COUNT_CORRECTION', notes: '' },
  });

  const { toast } = useToast();

  // Prefill the configured default warehouse (General Settings) on every open.
  const openForm = useCallback(() => {
    form.reset({ productId: '', warehouseId: defaultWarehouseId ?? '', newQuantity: 0, reason: 'COUNT_CORRECTION', notes: '' });
    setFormOpen(true);
  }, [form, defaultWarehouseId]);

    const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    try {
      const values = form.getValues();
      const product = productsData?.data?.find((p) => p.id === values.productId);
      await adjustMutation.mutateAsync({
        productId: values.productId,
        warehouseId: values.warehouseId,
        newQuantity: values.newQuantity,
        reason: values.reason,
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
        notes: values.notes,
        productName: product?.name,
        productCode: product?.code,
      });
      setFormOpen(false);
      form.reset();
      toast({ type: 'success', title: 'تم التسجيل', description: 'تم إنشاء تسوية المخزون بنجاح.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء التسوية.' }) });
    }
  }, [form, user, adjustMutation, productsData, toast]);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

   // Read-only on-hand context for the selected product+warehouse (display only).
   const watchedProductId = form.watch('productId');
   const watchedWarehouseId = form.watch('warehouseId');
   const watchedNewQuantity = form.watch('newQuantity');
   const { data: currentLevel, isLoading: levelLoading } = useStockLevel(
     watchedProductId || null,
     watchedWarehouseId || null,
   );
   const selectedProduct = productsData?.data?.find((p) => p.id === watchedProductId);
   const selectedUnit = selectedProduct?.unit || selectedProduct?.baseUnit || '';
   const currentQty = currentLevel?.quantity ?? 0;
   const newQtyNumber = Number(watchedNewQuantity) || 0;
   const deltaPreview = newQtyNumber - currentQty;

// Prefill newQuantity with current quantity when product/warehouse changes
    useEffect(() => {
      if (watchedProductId && watchedWarehouseId && !levelLoading) {
        form.setValue('newQuantity', currentQty, { shouldValidate: false });
      }
    }, [watchedProductId, watchedWarehouseId, currentQty, levelLoading, form]);

  // A ten-column table with no column hidden at any breakpoint (audit E2/E12).
  // `meta.className` is applied by `DataTable` to BOTH the `th` and the `td`.
  // Always-visible: النوع (identity), المنتج, الحالة-less rows keep the change +
  // before/after figures, and the notes column stays reachable via its `title`.
  const SECONDARY = 'hidden lg:table-cell' as const;
  const SECONDARY_MD = 'hidden md:table-cell' as const;

  const columns = useMemo<ColumnDef<StockMovement>[]>(() => [
    {
      id: 'type',
      header: 'النوع',
      cell: () => <span>تعديل</span>,
    },
    {
      id: 'product',
      header: 'المنتج',
      enableSorting: true,
      cell: ({ row }) => productsData?.data?.find((p) => p.id === row.original.productId)?.name ?? '—',
    },
    {
      id: 'warehouse',
      header: 'المستودع',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => warehousesData?.data?.find((w) => w.id === row.original.warehouseId)?.name ?? '—',
    },
    {
      id: 'quantity',
      header: 'التغيير',
      enableSorting: true,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: ({ row }) => {
        const q = row.original.quantity;
        const unit = productsData?.data?.find((p) => p.id === row.original.productId)?.unit
          || productsData?.data?.find((p) => p.id === row.original.productId)?.baseUnit
          || '';
        return (
          <span className={q >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}>
            {/*
              C3 (CRITICAL): the SIGN goes inside the same `dir="ltr"` isolate as
              the digits. `{q > 0 ? '+' : ''}{q}` put a bidi-neutral `-` in front
              of a Latin digit run inside an RTL paragraph, where it is placed on
              the WRONG side: a stock WRITE-OFF of 5 rendered `5-` and read as a
              stock increase. `tabular-nums` keeps the column aligned.
            */}
            <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{q > 0 ? '+' : ''}{q}</bdi>
            {unit ? ` ${unit}` : ''}
          </span>
        );
      },
    },
    {
      id: 'beforeAfter',
      // C12: the bare `←` was replaced by an SVG chevron with
      // `rtl:scale-x-[-1]`, so the "before → after" direction is unambiguous in
      // RTL. (A `←` used as a direction cue is also mirrored by the bidi
      // algorithm when it sits inside an RTL run, so it pointed the wrong way.)
      header: () => (
        <span className="inline-flex items-center gap-1">
          <span>قبل</span>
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
            className="shrink-0 rtl:scale-x-[-1]"
          >
            <line x1="5" y1="12" x2="19" y2="12" />
            <polyline points="12 5 19 12 12 19" />
          </svg>
          <span>بعد</span>
        </span>
      ),
      enableSorting: true,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: ({ row }) => {
        const { oldQuantity, newQuantity } = row.original;
        if (typeof oldQuantity !== 'number' || !Number.isFinite(oldQuantity)
          || typeof newQuantity !== 'number' || !Number.isFinite(newQuantity)) {
          return <span className="text-muted-foreground">—</span>;
        }
        const unit = productsData?.data?.find((p) => p.id === row.original.productId)?.unit
          || productsData?.data?.find((p) => p.id === row.original.productId)?.baseUnit
          || '';
        // Flex (not raw text): keeps old/arrow/new order deterministic under
        // RTL bidi when the unit is an Arabic word mixed with digits.
        return (
          <span className="inline-flex items-center justify-end gap-1 text-xs tabular-nums">
            <bdi dir="ltr">{oldQuantity}{unit ? ` ${unit}` : ''}</bdi>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="shrink-0 rtl:scale-x-[-1]"
            >
              <line x1="5" y1="12" x2="19" y2="12" />
              <polyline points="12 5 19 12 12 19" />
            </svg>
            <bdi dir="ltr">{newQuantity}{unit ? ` ${unit}` : ''}</bdi>
          </span>
        );
      },
    },
    {
      id: 'referenceType',
      header: 'نوع المرجع',
      enableSorting: true,
      meta: { className: SECONDARY_MD },
      cell: ({ row }) => {
        const refType = row.original.referenceType;
        if (!refType) return '—';
        if (refType === 'stock_adjustment') return <span className="text-xs">تسوية مخزون</span>;
        return <span className="text-xs"><bdi dir="ltr">{refType}</bdi></span>;
      },
    },
    {
      id: 'referenceId',
      header: 'رقم المرجع',
      enableSorting: true,
      meta: { className: 'max-w-[10rem]' },
      cell: ({ row }) => {
        const refId = row.original.referenceId;
        if (!refId) return '—';
        if (row.original.referenceType === 'stock_adjustment') {
          return (
            <Link
              to={`/inventory/movements?referenceId=${encodeURIComponent(refId)}`}
              className="block truncate text-xs text-primary hover:underline"
              title={refId}
            >
              <bdi dir="ltr">{refId}</bdi>
            </Link>
          );
        }
        return <span className="block truncate text-xs" title={refId}><bdi dir="ltr">{refId}</bdi></span>;
      },
    },
    {
      // E7: free text with no cap — ONE long note used to set the width of the
      // entire 10-column table. `truncate` on the cell + `title` with the full
      // text (a `truncate` without a `title` is a dead end: audit D5).
      accessorKey: 'notes',
      header: 'ملاحظات',
      enableSorting: true,
      meta: { className: 'max-w-[220px]' },
      cell: ({ row }) => (
        <span className="block truncate" title={row.original.notes || undefined}>{row.original.notes || '-'}</span>
      ),
    },
    {
      accessorKey: 'createdBy',
      header: 'بواسطة',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => {
        const by = row.original.createdBy;
        if (!by) return '—';
        const u = (userList?.data ?? []).find((x) => x.id === by || x.email === by);
        return <span className="block max-w-[10rem] truncate" title={u?.displayName ?? by}>{u?.displayName ?? by}</span>;
      },
    },
    {
      id: 'createdAt',
      header: 'التاريخ',
      enableSorting: true,
      meta: { className: SECONDARY_MD },
      cell: ({ row }) => (
        <span className="whitespace-nowrap tabular-nums">{arDate(row.original.createdAt)}</span>
      ),
    },
  ], [productsData, warehousesData, userList]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount: listData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  return (
    <EntityPageLayout
      title="تعديلات المخزون"
      description="تصحيح كميات المخزون"
      actions={canWrite ? (
        <button onClick={openForm} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          تعديل جديد
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في التعديلات..." />
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="إنشاء تعديل مخزون"
        onSave={handleSave}
        isLoading={adjustMutation.isPending}
      >
        <SelectField label="المنتج" options={productOptions} error={form.formState.errors.productId?.message} {...form.register('productId')} placeholder="اختر المنتج" />
        <SelectField label="المستودع" options={warehouseOptions} error={form.formState.errors.warehouseId?.message} {...form.register('warehouseId')} placeholder="اختر المستودع" />
        <TextField label="الكمية الجديدة" type="number" min={0} error={form.formState.errors.newQuantity?.message} {...form.register('newQuantity', registerNumber)} />
        {watchedProductId && watchedWarehouseId && (
          <div className="rounded-md bg-muted/50 px-3 py-2 text-sm">
            <div>
              الكمية الحالية: {levelLoading ? 'جارٍ التحميل...' : <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{`${currentQty}${selectedUnit ? ` ${selectedUnit}` : ''}`}</bdi>}
              {!levelLoading && !currentLevel ? ' (لا يوجد رصيد بعد — سيُنشأ مستوى جديد)' : ''}
            </div>
            <div className="flex flex-wrap items-baseline gap-x-1">
              <span>الفرق:</span>
              {/*
                C3 (CRITICAL): `{deltaPreview > 0 ? '+' : ''}{deltaPreview}` put a
                bidi-neutral sign in FRONT of a Latin digit run inside this RTL
                paragraph, so it was placed on the wrong side — a −5 adjustment
                rendered `5-` and read as a +5 increase. The sign is now INSIDE
                the `dir="ltr"` isolate, together with the digits.
              */}
              <span className={deltaPreview >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}>
                <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{deltaPreview > 0 ? '+' : ''}{deltaPreview}</bdi>
              </span>
              {/* C12/C3: the same expression read "10 − 25" with the operands
                  visually SWAPPED, i.e. the inverse of what it said. One LTR
                  isolate around the whole `new − current` expression pins both
                  operands and the operator in the authored order. */}
              <span className="text-muted-foreground">
                (<bdi dir="ltr" className="tabular-nums whitespace-nowrap">{`${newQtyNumber} − ${currentQty}`}</bdi>)
              </span>
            </div>
            <div className="text-muted-foreground">سيؤدي الحفظ إلى ترحيل حركة مخزون موقعة بقيمة الفرق.</div>
          </div>
        )}
        <SelectField label="السبب" options={reasonOptions} error={form.formState.errors.reason?.message} {...form.register('reason')} />
        <TextAreaField label="ملاحظات" error={form.formState.errors.notes?.message} {...form.register('notes')} placeholder="ملاحظات التعديل" />
      </FormDialog>
    </EntityPageLayout>
  );
}
