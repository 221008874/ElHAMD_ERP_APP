import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useReactTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useMovementList, useCreateMovement } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { registerNumber } from '../../../lib/formNumber';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { arDateTime } from '../../../lib/arLocale';
import type { StockMovement } from '../../../types/firebase/stock_movements';

const movementSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  warehouseId: z.string().min(1, 'المستودع مطلوب'),
  movementType: z.enum(['in', 'out']),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).min(1, 'يجب أن تكون الكمية 1 على الأقل'),
  referenceType: z.string().min(1, 'نوع المرجع مطلوب'),
  referenceId: z.string().min(1, 'رقم المرجع مطلوب'),
  notes: z.string().optional(),
});

type MovementFormData = z.infer<typeof movementSchema>;

const REFERENCE_ROUTE_MAP: Record<string, { to: string; label: string }> = {
  purchase_order: { to: '/procurement/purchase-orders', label: 'أمر شراء' },
  goods_receipt: { to: '/procurement/goods-receipts', label: 'استلام بضائع' },
  production_order: { to: '/production/orders', label: 'أمر إنتاج' },
  sales_order: { to: '/sales/orders', label: 'أمر بيع' },
  delivery: { to: '/sales/deliveries', label: 'توصيل' },
  transfer: { to: '/inventory/transfers', label: 'تحويل' },
  adjustment: { to: '/inventory/adjustments', label: 'تعديل' },
  // Aliases for the referenceType values actually written by the services
  // (completeTransfer writes 'stock_transfers', createAdjustment writes
  // 'stock_adjustment') — display only, same list targets as above.
  stock_transfers: { to: '/inventory/transfers', label: 'تحويل' },
  stock_adjustment: { to: '/inventory/adjustments', label: 'تعديل' },
};

const referenceTypeOptions = Object.entries(REFERENCE_ROUTE_MAP).map(([value, { label }]) => ({ value, label }));

/**
 * Display-only deep-link target for a stock-movement reference.
 * `production_order` has a record-detail route (`/production/orders/:id`);
 * every other type lands on its list pre-filtered via `?search=<referenceId>`
 * (each target list seeds its existing search state from `?search=`).
 * Returns null when the type is unknown or the id is empty.
 */
// Display-only mapping exported for unit tests; no state, hooks, or behavior.
// eslint-disable-next-line react-refresh/only-export-components
export function movementReferenceTo(referenceType: string, referenceId: string): string | null {
  const mapped = REFERENCE_ROUTE_MAP[referenceType];
  if (!mapped || !referenceId) return null;
  if (referenceType === 'production_order') return `/production/orders/${referenceId}`;
  return `${mapped.to}?search=${encodeURIComponent(referenceId)}`;
}

function formatMovementDate(timestamp: unknown): string {
  // Module-local `ar-EG` formatter (audit C15): this used to be a bare
  // `toLocaleString()` with no locale, so the date fell back to the browser
  // default and the same movement read in a different numeral system on a
  // different machine than the one beside it.
  return arDateTime(timestamp, '-');
}

const typeOptions = [
  { value: 'in', label: 'وارد' },
  { value: 'out', label: 'صادر' },
];

import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

export default function StockMovementsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const referenceIdFilter = searchParams.get('referenceId') ?? '';

  const [search, setSearch] = useState('');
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
    search: search || undefined,
    referenceId: referenceIdFilter || undefined,
  });

  const createMutation = useCreateMovement();
  const { productName, warehouseName } = useReferenceData();
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });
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

  const form = useForm<MovementFormData>({
    resolver: zodResolver(movementSchema),
    defaultValues: {
      productId: '', warehouseId: '', movementType: 'in', quantity: 1,
      referenceType: '', referenceId: '', notes: '',
    },
  });

  const { toast } = useToast();

  // Prefill the configured default warehouse (General Settings) on every open.
  const openForm = useCallback(() => {
    form.reset({
      productId: '', warehouseId: defaultWarehouseId ?? '', movementType: 'in', quantity: 1,
      referenceType: '', referenceId: '', notes: '',
    });
    setFormOpen(true);
  }, [form, defaultWarehouseId]);

    const handleSave = useCallback(async () => {
    // Submit bypasses react-hook-form (FormDialog's footer button calls onSave
    // directly, it is not a <form> submit), so validation has to be triggered
    // explicitly. Without it an empty required picker was submitted as-is and
    // came back as an opaque service error instead of the inline field error
    // the dialog is already wired to render.
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    try {
      await createMutation.mutateAsync({
        data: {
          productId: values.productId,
          warehouseId: values.warehouseId,
          movementType: values.movementType,
           quantity: values.movementType === 'out'
             ? -Math.abs(values.quantity)
             : Math.abs(values.quantity),
          referenceType: values.referenceType,
          referenceId: values.referenceId,
          notes: values.notes,
        },
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      setFormOpen(false);
      form.reset();
      toast({ type: 'success', title: 'تم التسجيل', description: 'تم تسجيل حركة المخزون بنجاح.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تسجيل الحركة.' }) });
    }
  }, [form, user, createMutation, toast]);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const columns = useMemo<ColumnDef<StockMovement>[]>(() => {
    const typeLabels: Record<string, string> = { in: 'وارد', out: 'صادر', adjustment: 'تعديل', transfer_in: 'وارد تحويل', transfer_out: 'صادر تحويل', receipt: 'استلام', issue: 'صرف', initial: 'افتتاحي' };
    // Secondary columns (audit E2/E12) — `meta.className` lands on both the `th`
    // and the `td`. Always-visible: النوع (identity), المنتج, الكمية (the signed
    // figure the page exists for) and رقم المرجع (the trace link).
    const SECONDARY = 'hidden lg:table-cell' as const;
    const SECONDARY_MD = 'hidden md:table-cell' as const;
    return [
    {
      id: 'movementType',
      header: 'النوع',
      enableSorting: true,
      cell: ({ row }) => (
        <span>{typeLabels[row.original.movementType] ?? <bdi dir="ltr">{row.original.movementType}</bdi>}</span>
      ),
    },
    {
      id: 'productId',
      header: 'المنتج',
      enableSorting: true,
      cell: ({ row }) => productName(row.original.productId),
    },
    {
      id: 'warehouseId',
      header: 'المستودع',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => warehouseName(row.original.warehouseId),
    },
    {
      id: 'quantity',
      header: 'الكمية',
      enableSorting: true,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: ({ row }) => {
        const q = row.original.quantity;
        return (
          <span className={q > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}>
            {/*
              C3 (CRITICAL): the sign is INSIDE the `dir="ltr"` isolate with the
              digits. A bidi-neutral `-` written before a Latin digit run inside
              an RTL paragraph is placed on the WRONG side, so an OUTBOUND
              movement of 5 rendered `5-` and read as an inbound one — the single
              most consequential mis-read in the inventory module.
            */}
            <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{q > 0 ? '+' : ''}{q}</bdi>
          </span>
        );
      },
    },
    {
      accessorKey: 'referenceType',
      header: 'نوع المرجع',
      enableSorting: true,
      meta: { className: SECONDARY_MD },
      cell: ({ row }) => {
        const refType = row.original.referenceType;
        const mapped = REFERENCE_ROUTE_MAP[refType];
        return mapped ? (
          <Link to={mapped.to} className="text-primary hover:underline text-xs">{mapped.label}</Link>
        ) : (
          <span className="text-xs"><bdi dir="ltr">{refType || '-'}</bdi></span>
        );
      },
    },
    {
      accessorKey: 'referenceId',
      header: 'رقم المرجع',
      enableSorting: true,
      meta: { className: 'max-w-[12rem]' },
      cell: ({ row }) => {
        const refType = row.original.referenceType;
        const refId = row.original.referenceId;
        const mapped = REFERENCE_ROUTE_MAP[refType];
        const to = movementReferenceTo(refType, refId);
        // C13: `{label}: {refId}` — the `:` is bidi-neutral, so in an RTL run it
        // migrates to the far side of the sentence and a 20-char Firestore id
        // widens the column. The id is isolated in a `bdi`, truncated, and the
        // full pair stays in the `title`.
        return mapped && refId && to ? (
          <Link
            to={to}
            className="block truncate text-xs text-primary hover:underline"
            title={`${mapped.label}: ${refId}`}
          >
            <span className="text-muted-foreground">{mapped.label}: </span>
            <bdi dir="ltr">{refId}</bdi>
          </Link>
        ) : (
          <span className="block truncate text-xs" title={refId || undefined}><bdi dir="ltr">{refId || '-'}</bdi></span>
        );
      },
    },
    {
      accessorKey: 'createdAt',
      header: 'التاريخ',
      enableSorting: true,
      meta: { className: SECONDARY_MD },
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs tabular-nums">{formatMovementDate(row.original.createdAt)}</span>
      ),
    },
    {
      // C13: `createdBy` is a raw uid or email — a Latin token with no natural
      // width and no cap, so one long value set the width of the table.
      accessorKey: 'createdBy',
      header: 'بواسطة',
      enableSorting: true,
      meta: { className: 'max-w-[10rem]' },
      cell: ({ row }) => {
        const by = row.original.createdBy;
        if (!by) return '—';
        return <span className="block truncate text-xs" title={by}><bdi dir="ltr">{by}</bdi></span>;
      },
    },
    ];
  }, [productName, warehouseName]);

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
      title="حركات المخزون"
      description="تتبع سجل حركات المخزون"
      actions={canWrite ? (
        <button onClick={openForm} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          تسجيل حركة
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في الحركات..." />
      {referenceIdFilter && (
        // E7/D5: the raw 20-char Firestore id used to sit in a non-wrapping
        // `flex items-center gap-2` row with no cap, so the "إزالة الفلتر" button
        // was pushed out of the banner. `flex-wrap` + `min-w-0` + `truncate`
        // with a `title` keeps the button reachable AND the id recoverable.
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md bg-primary/10 px-3 py-1.5 text-sm">
          <span>مرجع: <strong className="min-w-0 break-all" title={referenceIdFilter}><bdi dir="ltr">{referenceIdFilter}</bdi></strong></span>
          <button
            onClick={() => { setSearchParams({}); setPage(0); setPageCursors({}); }}
            className="shrink-0 text-xs text-primary hover:underline"
          >
            إزالة الفلتر
          </button>
        </div>
      )}
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} enableColumnResizing />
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
        title="تسجيل حركة مخزون"
        onSave={handleSave}
        isLoading={createMutation.isPending}
      >
        <SelectField label="المنتج" options={productOptions} error={form.formState.errors.productId?.message} {...form.register('productId')} placeholder="اختر المنتج" />
        <SelectField label="المستودع" options={warehouseOptions} error={form.formState.errors.warehouseId?.message} {...form.register('warehouseId')} placeholder="اختر المستودع" />
        <SelectField
          label="نوع الحركة"
          options={typeOptions}
          error={form.formState.errors.movementType?.message}
          {...form.register('movementType')}
        />
        <div className="space-y-1">
          <TextField label="الكمية" type="number" min={1} error={form.formState.errors.quantity?.message} {...form.register('quantity', registerNumber)} />
           <p className="text-xs text-muted-foreground">تُحفظ الكمية سالبة تلقائيًا لنوع الصادر.</p>
        </div>
        <SelectField label="نوع المرجع" options={referenceTypeOptions} error={form.formState.errors.referenceType?.message} {...form.register('referenceType')} placeholder="اختر نوع المرجع" />
        <TextField label="رقم المرجع" error={form.formState.errors.referenceId?.message} {...form.register('referenceId')} placeholder="مثال: PO-123" />
        <TextAreaField label="ملاحظات" error={form.formState.errors.notes?.message} {...form.register('notes')} />
      </FormDialog>
    </EntityPageLayout>
  );
}
