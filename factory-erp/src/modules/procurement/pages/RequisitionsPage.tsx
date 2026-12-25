import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  ClipboardList,
  Plus,
  RefreshCw,
  Search,
  TriangleAlert,
  X,
} from 'lucide-react';
import { flexRender, useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useRequisitionList, usePurchaseOrderList, useCreateRequisition, useSubmitRequisition, useApproveRequisition, useRejectRequisition, useCancelRequisition, useCreatePurchaseOrderFromRequisition } from '../hooks/useProcurement';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { useProductList } from '../../../hooks/useProducts';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { RequisitionForm } from '../components/RequisitionForm';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { useToast } from '../../../components/feedback/toast/Toast';
import type { PurchaseRequisition } from '../../../types/firebase/purchase_requisitions';
import { filterProductsForUse } from '../../../types/firebase/products';
import type { RequisitionFormData } from '../../../schemas/requisitionSchema';
import { productOption, supplierOption } from '../../../lib/selectLabels';
import { SelectField } from '../../../components/forms/SelectField';
import { useDialogDismiss } from '../../../lib/useDialogDismiss';
import { arDate } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

const columnHelper = createColumnHelper<PurchaseRequisition>();

/** One source of truth for the status vocabulary: filter options + row badges. */
const REQUISITION_STATUS_OPTIONS = [
  { value: 'draft', label: 'مسودة' },
  { value: 'submitted', label: 'مُرسل' },
  { value: 'approved', label: 'موافق عليه' },
  { value: 'rejected', label: 'مرفوض' },
  { value: 'cancelled', label: 'ملغي' },
] as const;

const REQUISITION_STATUS_LABEL: Record<string, string> = Object.fromEntries(
  REQUISITION_STATUS_OPTIONS.map((o) => [o.value, o.label]),
);

/** Warm status pill. The Arabic label is always rendered (never color alone). */
function requisitionStatusClass(status: string): string {
  switch (status) {
    case 'submitted':
      return 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container';
    case 'approved':
      return 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container';
    case 'rejected':
      return 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container';
    case 'cancelled':
    case 'draft':
    default:
      return 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant';
  }
}

function RequisitionStatusBadge({ status }: { status: string }) {
  const label = REQUISITION_STATUS_LABEL[status];
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 font-warm-label text-warm-label-sm',
        requisitionStatusClass(status),
      )}
    >
      {label ?? <bdi dir="ltr">{status}</bdi>}
    </span>
  );
}

/** Sort direction caret for the sortable header (kept out of the JSX so the
 *  header markup stays a flat expression). */
function SortCaret({ direction }: { direction: 'asc' | 'desc' | false }) {
  if (direction === 'asc') return <ChevronUp className="h-4 w-4" aria-hidden />;
  if (direction === 'desc') return <ChevronDown className="h-4 w-4" aria-hidden />;
  return <ChevronsUpDown className="h-4 w-4 opacity-60" aria-hidden />;
}

// ── Warm control shells (page-local; no shared component is modified) ────────
const PRIMARY_BTN =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 focus-visible:ring-offset-light-surface disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary dark:focus-visible:ring-offset-dark-surface';
const OUTLINE_BTN =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 focus-visible:ring-offset-light-surface disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary dark:focus-visible:ring-offset-dark-surface';
const ROW_ACTION_BTN =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm px-gutter-md font-warm-label text-warm-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';
const INPUT_CLASS =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-gutter-md font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';

export default function RequisitionsPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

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
    const m = new Map<string, { id: string; poNumber: string; status: string }>();
    for (const po of poData?.data ?? []) {
      if (!po.requisitionId || m.has(po.requisitionId)) continue;
      m.set(po.requisitionId, { id: po.id, poNumber: po.poNumber, status: po.status });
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

  // Deep link (quick-create FAB, dashboard): ?create=1 opens the same create
  // dialog as the page's own create button, then the param is consumed.
  const createRequested = searchParams.get('create') === '1';
  useEffect(() => {
    if (!createRequested || !canWrite || formOpen) return;
    setFormOpen(true);
    setSearchParams(
      (prev) => {
        if (!prev.has('create')) return prev;
        const cleaned = new URLSearchParams(prev);
        cleaned.delete('create');
        return cleaned;
      },
      { replace: true },
    );
  }, [createRequested, canWrite, formOpen, setSearchParams]);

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
      await rejectMutation.mutateAsync({ id: rejectId, userId: user.id, userEmail: user.email, reason: rejectReason.trim() || undefined });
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
      <div className="flex flex-col gap-1 rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
        <div className="flex justify-between gap-2">
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الطلب:</span>
          <span className="font-warm-mono font-semibold"><bdi dir="ltr">{r.prNumber}</bdi></span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">مقدم الطلب:</span>
          <span className="min-w-0 truncate" title={r.requestedBy || '—'}>{r.requestedBy || '—'}</span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">القسم:</span>
          <span>{r.department || '—'}</span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">البنود:</span>
          <span className="font-warm-mono tabular-nums"><bdi dir="ltr">{r.items?.length ?? 0}</bdi></span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجمالي التقديري:</span>
          <span className="font-warm-mono font-semibold tabular-nums"><bdi dir="ltr">{reqTotal(r)}</bdi></span>
        </div>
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
   * Registered with the shared modal stack so one Escape press closes the
   * topmost layer only.
   */
  const closeCreatePO = useCallback(() => {
    setCreatePORequisitionId(null);
    setSupplierId('');
  }, []);
  useDialogDismiss(!!createPORequisitionId, closeCreatePO);

  const isMutationLoading = createMutation.isPending || submitMutation.isPending || approveMutation.isPending || rejectMutation.isPending || cancelMutation.isPending || createPOMutation.isPending;

  // Purchase requisitions request MATERIALS, not finished goods.
  const productOptions = filterProductsForUse(productsData?.data ?? [], 'purchasable').map((p) => productOption(p));

  // Secondary columns are removed below `lg` (the className lands on both the
  // `th` and the `td`); رقم الطلب (identity), الحالة (status) and إجراءات
  // (actions) always stay. Audit E2/E12.
  const SECONDARY = 'hidden lg:table-cell' as const;

  const columns = [
    columnHelper.accessor('prNumber', {
      header: 'رقم الطلب',
      enableSorting: true,
      cell: (info) => (
        <span className="font-warm-mono text-warm-mono-md font-semibold text-light-primary dark:text-dark-primary">
          <bdi dir="ltr">{info.getValue()}</bdi>
        </span>
      ),
    }),
    columnHelper.accessor('requestedBy', {
      header: 'مقدم الطلب',
      meta: { className: 'max-w-[10rem]' },
      cell: (info) => {
        const v = info.getValue();
        // `truncate` + `title`: a raw uid/email is a Latin token with no natural
        // width, and without a cap one long value set the width of the column.
        return (
          <span className="block truncate font-warm-body text-warm-body-md" title={v || 'مقدم الطلب'}>
            {v || '—'}
          </span>
        );
      },
    }),
    columnHelper.accessor('department', {
      header: 'القسم',
      meta: { className: SECONDARY },
      cell: (info) => <span className="font-warm-body text-warm-body-md">{info.getValue() || '—'}</span>,
    }),
    columnHelper.display({
      id: 'itemsSummary',
      header: 'البنود',
      meta: { className: SECONDARY },
      cell: (info) => {
        const items = info.row.original.items ?? [];
        if (items.length === 0) {
          return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا بنود</span>;
        }
        const total = items.reduce((s, it) => s + (it.totalPrice ?? 0), 0);
        const first = items.slice(0, 2).map((it) => it.productName || it.productCode).join('، ');
        return (
          // `truncate` on BOTH lines with a `title` on each: the first line
          // (count + money total) previously had no cap at all, so a long
          // formatted total ran past the wrapper and widened the whole column.
          <div className="max-w-[12rem] font-warm-body text-warm-body-sm">
            <div className="truncate" title={`${items.length} بنود · الإجمالي ${total}`}>
              {items.length} بنود · <span className="font-warm-mono tabular-nums"><bdi dir="ltr">{total}</bdi></span>
            </div>
            <div className="truncate text-light-on-surface-variant dark:text-dark-on-surface-variant" title={first}>
              {first}
              {items.length > 2 ? '…' : ''}
            </div>
          </div>
        );
      },
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <RequisitionStatusBadge status={info.getValue()} />,
    }),
    columnHelper.display({
      id: 'resultPO',
      header: 'أمر الشراء الناتج',
      cell: (info) => {
        const po = poByRequisition.get(info.row.original.id);
        if (!po) return <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
        return (
          <Link
            to={`/procurement/purchase-orders/${po.id}`}
            className="inline-flex flex-wrap items-center gap-1 font-warm-mono text-warm-mono-sm text-light-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:focus-visible:ring-dark-primary"
            title={`أمر الشراء ${po.poNumber}`}
          >
            <bdi dir="ltr">{po.poNumber}</bdi>
            <StatusBadge status={po.status} />
          </Link>
        );
      },
    }),
    columnHelper.accessor('createdAt', {
      header: 'أنشئ في',
      meta: { className: 'whitespace-nowrap tabular-nums' },
      cell: (info) => (
        <span className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {arDate(info.getValue(), '')}
        </span>
      ),
    }),
    columnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const row = info.row.original;
        const hasActions =
          (row.status === 'draft' && canWrite) ||
          (row.status === 'submitted' && canApprove) ||
          (row.status === 'approved' && canWrite);
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            {row.status === 'draft' && canWrite && (
              <>
                <button
                  type="button"
                  onClick={() => setSubmitId(row.id)}
                  className={cn(ROW_ACTION_BTN, 'bg-light-primary text-light-on-primary hover:bg-light-primary-container focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary')}
                >
                  إرسال
                </button>
                <button
                  type="button"
                  onClick={() => setCancelId(row.id)}
                  className={cn(ROW_ACTION_BTN, 'border border-light-error/40 text-light-error hover:bg-light-error-container/40 focus-visible:ring-light-error dark:border-dark-error/40 dark:text-dark-error dark:hover:bg-dark-error-container/40 dark:focus-visible:ring-dark-error')}
                >
                  إلغاء
                </button>
              </>
            )}
            {row.status === 'submitted' && canApprove && (
              <>
                <button
                  type="button"
                  onClick={() => setApproveId(row.id)}
                  className={cn(ROW_ACTION_BTN, 'bg-light-secondary text-light-on-secondary hover:opacity-90 focus-visible:ring-light-secondary dark:bg-dark-secondary dark:text-dark-on-secondary dark:focus-visible:ring-dark-secondary')}
                >
                  موافقة
                </button>
                <button
                  type="button"
                  onClick={() => { setRejectId(row.id); setRejectReason(''); }}
                  className={cn(ROW_ACTION_BTN, 'border border-light-error/40 text-light-error hover:bg-light-error-container/40 focus-visible:ring-light-error dark:border-dark-error/40 dark:text-dark-error dark:hover:bg-dark-error-container/40 dark:focus-visible:ring-dark-error')}
                >
                  رفض
                </button>
              </>
            )}
            {row.status === 'approved' && canWrite && (
              <button
                type="button"
                onClick={() => setCreatePORequisitionId(row.id)}
                className={cn(ROW_ACTION_BTN, 'bg-light-primary text-light-on-primary hover:bg-light-primary-container focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary')}
              >
                إنشاء أمر شراء
              </button>
            )}
            {!hasActions && (
              <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {row.status === 'rejected' || row.status === 'cancelled' ? 'مغلق' : '—'}
              </span>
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

  const rows = table.getRowModel().rows;
  const hasActiveFilters = search !== '' || statusFilter !== '';

  // Confirmation dialogs, same entries/behavior as the previous PageTemplate wiring.
  const confirmations = [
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
      variant: 'destructive' as const,
      onConfirm: handleReject,
      onClose: () => { setRejectId(null); setRejectReason(''); },
      isLoading: rejectMutation.isPending,
      children: (
        <>
          {reqSummary(rejectReq)}
          <label className="mt-3 flex flex-col gap-1.5">
            <span className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
              سبب الرفض
            </span>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="سبب الرفض..."
              rows={3}
              aria-label="سبب الرفض"
              className={INPUT_CLASS}
            />
          </label>
        </>
      ),
    },
    {
      open: !!cancelId,
      title: 'إلغاء طلب الشراء',
      description: cancelReq
        ? `سيتم إلغاء الطلب ${cancelReq.prNumber} نهائياً ولن يمكن إرساله للاعتماد بعد ذلك.`
        : 'هل أنت متأكد من إلغاء هذا الطلب؟',
      variant: 'destructive' as const,
      onConfirm: handleCancel,
      onClose: () => setCancelId(null),
      isLoading: cancelMutation.isPending,
      children: reqSummary(cancelReq),
    },
  ];

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            طلبات الشراء
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة طلبات الشراء الداخلية واعتمادها وتحويلها إلى أوامر شراء للموردين
          </p>
        </div>
        {canWrite && (
          <button type="button" onClick={() => setFormOpen(true)} className={PRIMARY_BTN}>
            <Plus className="h-5 w-5" aria-hidden />
            <span>طلب شراء جديد</span>
          </button>
        )}
      </header>

      {/* Search & status filter toolbar */}
      <section
        aria-label="أدوات البحث والتصفية"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative min-w-[240px] flex-1">
          <Search
            className="pointer-events-none absolute end-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="بحث باسم مقدم الطلب..."
            aria-label="بحث في طلبات الشراء"
            className={cn(INPUT_CLASS, 'pe-10 [&::-webkit-search-cancel-button]:appearance-none')}
          />
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
            aria-label="تصفية حسب الحالة"
            className={cn(INPUT_CLASS, 'min-w-[10rem] whitespace-nowrap')}
          >
            <option value="">جميع الحالات</option>
            {REQUISITION_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
          <button type="button" onClick={() => refetch()} aria-label="تحديث" className={OUTLINE_BTN}>
            <RefreshCw className="h-[18px] w-[18px]" aria-hidden />
            <span className="hidden sm:inline">تحديث</span>
          </button>
        </div>
      </section>

      {/* Requisitions card: table + footer */}
      <section
        aria-label="جدول طلبات الشراء"
        className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        {isLoading && !listData ? (
          <div aria-busy="true" aria-label="جارٍ تحميل طلبات الشراء" className="flex flex-col gap-gutter-md p-gutter-lg">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center gap-gutter-md p-section text-center"
          >
            <TriangleAlert className="h-8 w-8 text-light-error dark:text-dark-error" aria-hidden />
            <div>
              <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
                تعذّر تحميل طلبات الشراء
              </h2>
              <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {toUserMessage(error, { fallback: 'تعذّر تحميل طلبات الشراء.' })}
              </p>
            </div>
            <button type="button" onClick={() => refetch()} className={PRIMARY_BTN}>
              إعادة المحاولة
            </button>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-gutter-md p-section text-center">
            <ClipboardList className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden />
            <div>
              <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
                لا توجد طلبات شراء مطابقة
              </h2>
              <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {hasActiveFilters ? 'جرّب مسح المرشحات أو البحث برقم طلب آخر.' : 'لم يتم إنشاء أي طلب شراء بعد.'}
              </p>
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => { setSearch(''); setStatusFilter(''); setPage(0); }}
                className={PRIMARY_BTN}
              >
                إعادة تعيين البحث
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] border-collapse text-start" aria-label="جدول طلبات الشراء">
              <caption className="sr-only">جدول طلبات الشراء</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = header.column.id === 'actions';
                      const content = (
                        <span className="flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {canSort && <SortCaret direction={sorted} />}
                        </span>
                      );
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                          className={cn(
                            'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                            metaClass,
                            sticky && 'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container',
                          )}
                        >
                          {canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="cursor-pointer select-none rounded-warm-sm hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                            >
                              {content}
                            </button>
                          ) : content}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = cell.column.id === 'actions';
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-gutter-md py-gutter-md align-middle',
                            metaClass,
                            sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer: honest count (no fabricated total) + cursor pager */}
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            عرض <span className="font-warm-mono tabular-nums"><bdi dir="ltr">{rows.length}</bdi></span> طلبات
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              aria-label="الصفحة السابقة"
              className={cn(OUTLINE_BTN, 'min-h-[36px] px-gutter-md font-warm-label text-warm-label-sm')}
            >
              السابق
            </button>
            <span
              role="status"
              className="inline-flex min-h-[36px] items-center rounded-warm bg-light-primary px-gutter-md font-warm-mono text-warm-mono-sm text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
              dir="ltr"
            >
              {page + 1}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => p + 1)}
              disabled={!listData?.hasMore}
              aria-label="الصفحة التالية"
              className={cn(OUTLINE_BTN, 'min-h-[36px] px-gutter-md font-warm-label text-warm-label-sm')}
            >
              التالي
            </button>
          </div>
        </div>
      </section>

      {/* Create requisition dialog hosting the existing form */}
      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="طلب شراء جديد"
        isLoading={isMutationLoading}
        size="lg"
      >
        <RequisitionForm
          onSave={handleCreate}
          isLoading={isMutationLoading}
          productOptions={productOptions}
          products={productsData?.data ?? []}
        />
      </FormDialog>

      {/* Send / approve / reject / cancel confirmations */}
      {confirmations.map((c, i) => (
        <ConfirmDialog
          key={`${c.title}-${i}`}
          open={c.open}
          onOpenChange={c.onClose}
          title={c.title}
          description={c.description}
          variant={c.variant}
          onConfirm={c.onConfirm}
          isLoading={c.isLoading}
        >
          {c.children}
        </ConfirmDialog>
      ))}

      {/* Create PO from requisition overlay */}
      {createPORequisitionId && (
        <div className="stitch-warm fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
          <div className="fixed inset-0 bg-black/50" aria-hidden="true" onClick={closeCreatePO} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-po-title"
            className="relative z-50 flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
          >
            <div className="flex shrink-0 items-start justify-between gap-gutter-md border-b border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
              <div className="min-w-0">
                <h2 id="create-po-title" className="font-warm-headline text-warm-title-lg">إنشاء أمر شراء من الطلب</h2>
                <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  سيتم نقل بنود الطلب المعتمد إلى أمر شراء جديد. اختر المورد أولاً.
                </p>
              </div>
              <button
                type="button"
                onClick={closeCreatePO}
                aria-label="إغلاق"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-gutter-lg">
              {createPOReq && (
                <div className="flex flex-col gap-1 rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الطلب المصدر:</span>
                    <span className="font-warm-mono font-semibold"><bdi dir="ltr">{createPOReq.prNumber}</bdi></span>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      البنود ({createPOReq.items?.length ?? 0}) · الإجمالي التقديري:
                    </span>
                    <span className="font-warm-mono tabular-nums"><bdi dir="ltr">{reqTotal(createPOReq)}</bdi></span>
                  </div>
                  <ul className="mt-1 list-disc space-y-0.5 pe-5 text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {(createPOReq.items ?? []).map((it) => (
                      <li key={it.productId}>
                        <span className="break-words">{it.productName || it.productCode}</span>
                        {' — الكمية '}
                        <bdi dir="ltr" className="whitespace-nowrap tabular-nums">{it.quantity} {it.unit}</bdi>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="mt-gutter-lg">
                <span className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">المورد</span>
                <SelectField
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  options={supplierOptions}
                  placeholder="اختر المورد..."
                  ariaLabel="المورد"
                  className="mt-1 w-full"
                />
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
              <button type="button" onClick={closeCreatePO} className={OUTLINE_BTN}>
                إلغاء
              </button>
              <button
                type="button"
                disabled={!supplierId || createPOMutation.isPending}
                onClick={handleCreatePO}
                className={cn(PRIMARY_BTN, 'flex-1 sm:flex-none')}
              >
                {createPOMutation.isPending ? 'جاري الإنشاء...' : 'إصدار أمر الشراء'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
