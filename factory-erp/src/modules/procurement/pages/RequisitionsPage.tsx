import { useCallback, useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useRequisitionList, usePurchaseOrderList, useCreateRequisition, useSubmitRequisition, useApproveRequisition, useRejectRequisition, useCancelRequisition, useCreatePurchaseOrderFromRequisition } from '../hooks/useProcurement';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { useProductList } from '../../../hooks/useProducts';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { RequisitionForm } from '../components/RequisitionForm';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { PurchaseRequisition } from '../../../types/firebase/purchase_requisitions';
import type { RequisitionFormData } from '../../../schemas/requisitionSchema';
import { productOption, supplierOption } from '../../../lib/selectLabels';
import { SelectField } from '../../../components/forms/SelectField';
import { useDialogDismiss } from '../../../lib/useDialogDismiss';
import { arDate } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

const columnHelper = createColumnHelper<PurchaseRequisition>();

export default function RequisitionsPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [submitId, setSubmitId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [createPORequisitionId, setCreatePORequisitionId] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useRequisitionList({ cursor, pageSize: 20, status: statusFilter || undefined, search: search || undefined });
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: suppliersData } = useSupplierList({ pageSize: 200 });
  // DISPLAY ONLY: POs grouped by requisitionId (read-only trace PR → PO).
  const { data: poData } = usePurchaseOrderList({ pageSize: 200 });

  const poByRequisition = useMemo(() => {
    const m = new Map<string, { poNumber: string; status: string }>();
    for (const po of poData?.data ?? []) {
      if (!po.requisitionId || m.has(po.requisitionId)) continue;
      m.set(po.requisitionId, { poNumber: po.poNumber, status: po.status });
    }
    return m;
  }, [poData?.data]);

  const createMutation = useCreateRequisition();
  const submitMutation = useSubmitRequisition();
  const approveMutation = useApproveRequisition();
  const rejectMutation = useRejectRequisition();
  const cancelMutation = useCancelRequisition();
  const createPOMutation = useCreatePurchaseOrderFromRequisition();

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    // Deep-link support (display only): prefill the existing local search from
    // ?search=. Absent/empty param preserves current behavior (empty search).
    const q = searchParams.get('search') ?? '';
    if (q) {
      setSearch(q);
      setPage(0);
    }
  }, [searchParams]);

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleCreate = async (data: RequisitionFormData) => {
    if (!user) return;
    try {
      await createMutation.mutateAsync({
        data: {
          ...data,
          // `unitPrice` is optional in the FORM type so a fresh line can stay
          // blank instead of being seeded 0 — see PurchaseOrdersPage for the
          // full rationale. `requisitionFormSchema` refines every line back to a
          // finite number before this runs, so `?? 0` is a TYPE NARROWING ONLY;
          // `ProcurementService.validateProcurementLines` refuses an absent price
          // at the service boundary. This matters twice over here, because the
          // requisition→PO conversion copies this price verbatim onto the
          // purchase order line.
          items: data.items.map((i) => ({ ...i, unitPrice: i.unitPrice ?? 0 })),
        },
        userId: user.id,
        userEmail: user.email,
      });
      setFormOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء طلب الشراء.' }) });
    }
  };

  const handleSubmit = async () => {
    if (!user || !submitId) return;
    try {
      await submitMutation.mutateAsync({ id: submitId, userId: user.id, userEmail: user.email });
      setSubmitId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إرسال طلب الشراء.' }) });
    }
  };

  const handleApprove = async () => {
    if (!user || !approveId) return;
    try {
      await approveMutation.mutateAsync({ id: approveId, userId: user.id, userEmail: user.email });
      setApproveId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الموافقة على طلب الشراء.' }) });
    }
  };

  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const handleReject = async () => {
    if (!user || !rejectId) return;
    try {
      await rejectMutation.mutateAsync({ id: rejectId, userId: user.id, userEmail: user.email, reason: rejectReason || 'Rejected' });
      setRejectId(null);
      setRejectReason('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل رفض طلب الشراء.' }) });
    }
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    try {
      await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
      setCancelId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إلغاء طلب الشراء.' }) });
    }
  };

  const supplierOptions = useMemo(
    () => (suppliersData?.data ?? []).map((s) => supplierOption(s)),
    [suppliersData]
  );

  const findReq = (id: string | null) =>
    (listData?.data ?? []).find((r) => r.id === id) ?? null;
  const reqTotal = (r: PurchaseRequisition) =>
    (r.items ?? []).reduce((s, it) => s + (it.totalPrice ?? 0), 0);
  const submitReq = findReq(submitId);
  const approveReq = findReq(approveId);
  const rejectReq = findReq(rejectId);
  const cancelReq = findReq(cancelId);
  const createPOReq = findReq(createPORequisitionId);

  const reqSummary = (r: PurchaseRequisition | null) =>
    r ? (
      <div className="rounded-md border bg-muted/30 p-3 text-sm">
        <div><span className="text-muted-foreground">رقم الطلب: </span><span className="font-medium">{r.prNumber}</span></div>
        <div><span className="text-muted-foreground">مقدم الطلب: </span>{r.requestedBy || '—'}<span className="text-muted-foreground"> · القسم: </span>{r.department || '—'}</div>
        <div><span className="text-muted-foreground">البنود: </span>{r.items?.length ?? 0}<span className="text-muted-foreground"> · الإجمالي التقديري: </span><bdi dir="ltr" className="tabular-nums whitespace-nowrap">{reqTotal(r)}</bdi></div>
      </div>
    ) : null;

  const handleCreatePO = async () => {
    if (!user || !createPORequisitionId || !supplierId) return;
    try {
      const po = await createPOMutation.mutateAsync({
        requisitionId: createPORequisitionId,
        supplierId,
        userId: user.id,
        userEmail: user.email,
      });
      toast({ type: 'success', title: 'تم إنشاء أمر الشراء', description: `رقم الأمر: ${po.poNumber}` });
      closeCreatePO();
      navigate('/procurement/purchase-orders');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء أمر الشراء.' }) });
    }
  };

  /**
   * Escape-to-dismiss for the hand-rolled "create PO from requisition" overlay.
   * Its two sibling overlays in `GoodsReceiptsPage` both had one; this one had
   * none, so the only exit was a small footer button that the F9 fix below used
   * to push off-screen. Registered with the shared modal stack so one Escape
   * press closes the topmost layer only.
   */
  const closeCreatePO = useCallback(() => {
    setCreatePORequisitionId(null);
    setSupplierId('');
  }, []);
  useDialogDismiss(!!createPORequisitionId, closeCreatePO);

  const isMutationLoading = createMutation.isPending || submitMutation.isPending || approveMutation.isPending || rejectMutation.isPending || cancelMutation.isPending || createPOMutation.isPending;

  const productOptions = (productsData?.data ?? []).map((p) => productOption(p));

  // Secondary columns are removed below `lg` (`meta.className` lands on both the
  // `th` and the `td`); رقم الطلب (identity), الحالة (status) and إجراءات
  // (actions) always stay. Audit E2/E12.
  const SECONDARY = 'hidden lg:table-cell' as const;

  const columns = [
    columnHelper.accessor('prNumber', { header: 'رقم الطلب', enableSorting: true }),
    columnHelper.accessor('requestedBy', {
      header: 'مقدم الطلب',
      meta: { className: 'max-w-[10rem]' },
      cell: (info) => {
        const v = info.getValue();
        // `truncate` + `title`: a raw uid/email is a Latin token with no natural
        // width, and without a cap one long value set the width of the column.
        return <span className="block truncate text-xs" title={v || 'مقدم الطلب'}>{v || '—'}</span>;
      },
    }),
    columnHelper.accessor('department', { header: 'القسم', meta: { className: SECONDARY } }),
    columnHelper.display({
      id: 'itemsSummary',
      header: 'البنود',
      meta: { className: SECONDARY },
      cell: (info) => {
        const items = info.row.original.items ?? [];
        if (items.length === 0) return <span className="text-xs text-muted-foreground">لا بنود</span>;
        const total = items.reduce((s, it) => s + (it.totalPrice ?? 0), 0);
        const first = items.slice(0, 2).map((it) => it.productName || it.productCode).join('، ');
        return (
          // `truncate` on BOTH lines with a `title` on each: the first line
          // (count + money total) previously had no cap at all, so a long
          // formatted total ran past the `max-w-48` wrapper (which itself had no
          // `overflow-hidden`) and widened the whole column. Audit E7/D5.
          <div className="max-w-[12rem] text-xs">
            <div className="truncate" title={`${items.length} بنود · الإجمالي ${total}`}>
              {items.length} بنود · الإجمالي <bdi dir="ltr" className="tabular-nums">{total}</bdi>
            </div>
            <div className="truncate text-muted-foreground" title={first}>{first}{items.length > 2 ? '…' : ''}</div>
          </div>
        );
      },
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.display({
      id: 'resultPO',
      header: 'أمر الشراء الناتج',
      cell: (info) => {
        const po = poByRequisition.get(info.row.original.id);
        if (!po) return <span className="text-xs text-muted-foreground">—</span>;
        return (
          <Link
            to="/procurement/purchase-orders"
            className="text-primary hover:underline text-xs"
            title={`أمر الشراء ${po.poNumber}`}
          >
            {po.poNumber} · <StatusBadge status={po.status} />
          </Link>
        );
      },
    }),
    columnHelper.accessor('createdAt', {
      header: 'أنشئ في',
      meta: { className: 'whitespace-nowrap tabular-nums' },
      cell: (info) => arDate(info.getValue(), ''),
    }),
    columnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const row = info.row.original;
        return (
          <div className="flex flex-wrap gap-2">
            {row.status === 'draft' && canWrite && (
              <>
                <button onClick={() => setSubmitId(row.id)} className="text-xs text-blue-600 hover:underline">إرسال</button>
                <button onClick={() => setCancelId(row.id)} className="text-xs text-red-600 hover:underline">إلغاء</button>
              </>
            )}
            {row.status === 'submitted' && canApprove && (
              <>
                <button onClick={() => setApproveId(row.id)} className="text-xs text-green-700 dark:text-green-400 hover:underline">موافقة</button>
                <button onClick={() => { setRejectId(row.id); setRejectReason(''); }} className="text-xs text-red-600 hover:underline">رفض</button>
              </>
            )}
            {row.status === 'approved' && canWrite && (
              <button onClick={() => setCreatePORequisitionId(row.id)} className="text-xs text-blue-600 hover:underline">إنشاء أمر شراء</button>
            )}
          </div>
        );
      },
    }),
  ];

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    pageCount: listData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  return (
    <PageTemplate<PurchaseRequisition>
      title="طلبات الشراء"
      description="إنشاء وإدارة طلبات الشراء"
      createLabel="طلب شراء جديد"
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      createLoading={isMutationLoading}
      createChildren={
        <RequisitionForm onSave={handleCreate} isLoading={isMutationLoading} productOptions={productOptions} products={productsData?.data ?? []} />
      }
      confirmations={[
        {
          open: !!submitId,
          title: 'إرسال طلب الشراء',
          description: submitReq
            ? `سيتم إرسال الطلب ${submitReq.prNumber} إلى الاعتماد. لن يمكن تعديله بعد الإرسال.`
            : 'هل أنت متأكد من إرسال هذا الطلب؟',
          onConfirm: handleSubmit,
          onClose: () => setSubmitId(null),
          isLoading: submitMutation.isPending,
          children: reqSummary(submitReq),
        },
        {
          open: !!approveId,
          title: 'موافقة على طلب الشراء',
          description: approveReq
            ? `الموافقة على الطلب ${approveReq.prNumber} تعني اعتماد هذا الإنفاق ويمكن بعدها إنشاء أمر شراء.`
            : 'هل أنت متأكد من الموافقة على هذا الطلب؟',
          onConfirm: handleApprove,
          onClose: () => setApproveId(null),
          isLoading: approveMutation.isPending,
          children: reqSummary(approveReq),
        },
        {
          open: !!rejectId,
          title: 'رفض طلب الشراء',
          description: rejectReq
            ? `سيتم رفض الطلب ${rejectReq.prNumber} وإعادته لمقدم الطلب مع السبب أدناه.`
            : 'أدخل سبب الرفض (اختياري)',
          variant: 'destructive',
          onConfirm: handleReject,
          onClose: () => { setRejectId(null); setRejectReason(''); },
          isLoading: rejectMutation.isPending,
          children: (
            <>
              {reqSummary(rejectReq)}
              <textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="سبب الرفض..."
                rows={3}
                className="mt-3 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </>
          ),
        },
        {
          open: !!cancelId,
          title: 'إلغاء طلب الشراء',
          description: cancelReq
            ? `سيتم إلغاء الطلب ${cancelReq.prNumber} نهائياً ولن يمكن إرساله للاعتماد بعد ذلك.`
            : 'هل أنت متأكد من إلغاء هذا الطلب؟',
          variant: 'destructive',
          onConfirm: handleCancel,
          onClose: () => setCancelId(null),
          isLoading: cancelMutation.isPending,
          children: reqSummary(cancelReq),
        },
      ]}
      searchValue={search}
      onSearchChange={handleSearch}
      statusFilter={statusFilter}
      onStatusChange={(value) => { setStatusFilter(value); setPage(0); }}
      statusOptions={[
        { value: 'draft', label: 'مسودة' },
        { value: 'submitted', label: 'مُرسل' },
        { value: 'approved', label: 'موافق عليه' },
        { value: 'rejected', label: 'مرفوض' },
        { value: 'cancelled', label: 'ملغي' },
      ]}
      table={table}
      isLoading={isLoading}
      error={error as Error | null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={20}
      onPageChange={setPage}
      extra={
        createPORequisitionId && (
          // F9 — the fix was applied to the WRONG element. `max-h-[85dvh]` +
          // `overflow-y-auto` was on the whole panel, so the primary action
          // ("إنشاء أمر شراء") scrolled out of view with a 40-line requisition:
          // the cap existed, but the footer travelled with the content. The panel
          // is now a flex column like every shared dialog — `shrink-0` header,
          // `min-h-0 flex-1 overflow-y-auto` body, `shrink-0` footer — so the
          // action is reachable at any line count. Overlay inset is
          // `p-2 sm:p-4` to match FormDialog, and Escape now closes it
          // (`useDialogDismiss`, wired above).
          <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
            <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={closeCreatePO} />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="إنشاء أمر شراء من الطلب"
              className="relative z-50 flex max-h-[85dvh] w-full max-w-md flex-col rounded-lg border bg-card shadow-xl"
            >
              <div className="shrink-0 border-b px-4 py-3 sm:px-6 sm:py-4">
                <h2 className="mb-1 text-lg font-semibold">إنشاء أمر شراء من الطلب</h2>
                <p className="text-sm text-muted-foreground">
                  سيتم نقل بنود الطلب المعتمد إلى أمر شراء جديد. اختر المورد أولاً.
                </p>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
                {createPOReq && (
                  <div className="rounded-md border bg-muted/30 p-3 text-sm">
                    <div><span className="text-muted-foreground">الطلب المصدر: </span><span className="font-medium">{createPOReq.prNumber}</span></div>
                    <div className="mt-1"><span className="text-muted-foreground">البنود ({createPOReq.items?.length ?? 0}) · الإجمالي التقديري: </span><bdi dir="ltr" className="tabular-nums whitespace-nowrap">{reqTotal(createPOReq)}</bdi></div>
                    <ul className="mt-1 list-disc space-y-0.5 pe-5 text-xs">
                      {(createPOReq.items ?? []).map((it) => (
                        <li key={it.productId}>
                          <span className="break-words">{it.productName || it.productCode}</span>
                          {' — الكمية '}
                          <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{it.quantity} {it.unit}</bdi>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="mt-4">
                  <label className="text-sm font-medium">المورد</label>
                  <SelectField
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    options={supplierOptions}
                    placeholder="اختر المورد..."
                    className="mt-1 w-full"
                  />
                </div>
              </div>
              {/* `shrink-0` + `flex-wrap`: the primary action must never be the
                  element that scrolls away, and at 320px the pair stacks. */}
              <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t px-4 py-3 sm:px-6 sm:py-4">
                <button
                  type="button"
                  onClick={closeCreatePO}
                  className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={!supplierId || createPOMutation.isPending}
                  onClick={handleCreatePO}
                  className="flex-1 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 sm:flex-none"
                >
                  {createPOMutation.isPending ? 'جاري الإنشاء...' : 'إنشاء أمر شراء'}
                </button>
              </div>
            </div>
          </div>
        )
      }
    />
  );
}
