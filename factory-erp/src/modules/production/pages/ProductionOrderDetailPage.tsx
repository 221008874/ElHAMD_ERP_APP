import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useToast } from '../../../components/feedback/toast/Toast';
import {
  useProductionOrderById, useStagesByOrder, useActiveBoms, useRoutingById,
  useApproveProductionOrder, useStartProduction, useCompleteProduction, useCancelProductionOrder,
  useShortCloseProductionOrder,
} from '../hooks/useProduction';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { computeStageTimeVariance } from '../../../services/ProductionStageService';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useUserList } from '../../../hooks/useUsers';
import { warehouseOption } from '../../../lib/selectLabels';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms';
import { toUserMessage } from '../../../lib/errorMessages';

const fmtDateTime = (d: unknown) => {
  if (!d) return '-';
  if (d instanceof Date) return d.toLocaleString('ar-EG');
  const toDate = (d as { toDate?: () => Date }).toDate;
  if (typeof toDate === 'function') return toDate.call(d).toLocaleString('ar-EG');
  return '-';
};

const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function JournalEntryLink({ entryId, label }: { entryId?: string; label: string }) {
  if (!entryId) return <span className="text-muted-foreground">-</span>;
  return (
    <Link
      to={`/accounting/journal-entries/${entryId}`}
      className="font-mono text-xs text-primary hover:underline"
    >
      {/* C12: the trailing `←` is a bidi-neutral arrow, so in RTL it renders
          pointing the wrong way. An explicit chevron flipped with
          `rtl:scale-x-[-1]` reads correctly in both directions. */}
      <span className="inline-flex items-center gap-1">
        <span>{label}:</span>
        <bdi dir="ltr">{entryId.slice(0, 8)}</bdi>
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
          className="inline-block shrink-0 rtl:scale-x-[-1]"
        >
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </span>
    </Link>
  );
}

function CostRow({ label, actual, expected }: { label: string; actual: number; expected?: number }) {
  return (
    <tr className="border-b hover:bg-muted/30">
      <td className="px-3 py-2 font-medium">{label}</td>
      <td className="px-3 py-2 text-end font-mono">{fmt(actual)}</td>
      {expected !== undefined && <td className="px-3 py-2 text-end font-mono">{fmt(expected)}</td>}
    </tr>
  );
}

function VarianceBar({ variance }: { variance: number }) {
  const absV = Math.abs(variance);
  const maxDisplay = 5000;
  const widthPct = Math.min(100, (absV / maxDisplay) * 100);

  return (
    <div className="flex items-center gap-2">
      <div className="h-3 w-24 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full ${variance < 0 ? 'bg-green-500' : 'bg-red-500'}`}
          style={{ width: `${widthPct}%` }}
        />
      </div>
      {/* C3: the sign now lives INSIDE the `<bdi>` with the figure, so the UBA
          can no longer strand it on the far side of the number in an RTL run.
          D: the unfavourable branch gained the `dark:` pair the favourable
          branch already had. */}
      <bdi dir="ltr" className={`font-mono text-sm font-semibold ${variance < 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
        {variance < 0 ? '-' : '+'}{fmt(absV)}
      </bdi>
    </div>
  );
}

export default function ProductionOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, hasPermission } = useAuthStore();
  const { toast } = useToast();
  const canWrite = hasPermission('production:write');
  const canApprove = hasPermission('production:approve');
  const { data: order, isLoading: orderLoading, error: orderError, refetch: refetchOrder } = useProductionOrderById(id ?? null);
  const { data: stages, isLoading: stagesLoading, error: stagesError, refetch: refetchStages } = useStagesByOrder(id ?? null);
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: activeBoms } = useActiveBoms();
  const { data: routing } = useRoutingById(order?.routingId ?? null);
  const { data: costCentersData } = useCostCenterList({ pageSize: 200 });
  const { data: userList } = useUserList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });

  const approveMutation = useApproveProductionOrder();
  const startMutation = useStartProduction();
  const completeMutation = useCompleteProduction();
  const cancelMutation = useCancelProductionOrder();
  const shortCloseMutation = useShortCloseProductionOrder();

  const [approveOpen, setApproveOpen] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completeQty, setCompleteQty] = useState(0);
  const [completeWarehouse, setCompleteWarehouse] = useState('');
  const [completeScrap, setCompleteScrap] = useState('');
  const [completeScrapReason, setCompleteScrapReason] = useState('');
  const [completeRework, setCompleteRework] = useState('');
  const [completeReworkNotes, setCompleteReworkNotes] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [shortCloseOpen, setShortCloseOpen] = useState(false);
  const [shortCloseReason, setShortCloseReason] = useState('');

  if (orderLoading || stagesLoading) return <LoadingState />;

  // A FAILED read is not a MISSING order. These used to render the identical
  // "أمر الإنتاج غير موجود", so a `permission-denied` read told the user their
  // order had been deleted — while the global query floor simultaneously toasted
  // "تعذّر تحميل البيانات". Two contradictory statements, no retry, and the back
  // button lived inside the loaded view, so this branch was also a dead end.
  if (orderError) {
    return (
      <div className="p-8">
        <div role="alert" className="mx-auto max-w-md rounded-md border border-destructive/40 px-4 py-6 text-center">
          <p className="text-sm font-medium text-destructive">تعذّر تحميل أمر الإنتاج</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {toUserMessage(orderError, { fallback: 'حدث خطأ أثناء القراءة.' })}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <button
              type="button"
              onClick={() => { void refetchOrder(); }}
              className="rounded-md border px-3 py-1.5 text-sm font-medium"
            >
              إعادة المحاولة
            </button>
            <Link
              to="/production/orders"
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              العودة للأوامر
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="p-8 text-center">
        <p className="text-muted-foreground">أمر الإنتاج غير موجود</p>
        <Link
          to="/production/orders"
          className="mt-4 inline-block rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          العودة للأوامر
        </Link>
      </div>
    );
  }

  // The stage list is supporting detail, not the page: a failed read must not
  // hide the order itself, so it degrades to a notice with its own retry.
  const stagesFailed = !!stagesError;

  const products = productsData?.data ?? [];
  const product = products.find((p) => p.id === order.productId);
  const productName = product?.name ?? 'غير معروف';
  const unit = product?.unit ?? '';
  const withUnit = (q: number) => (unit ? `${q} ${unit}` : `${q}`);
  const bom = (activeBoms ?? []).find((b) => b.id === order.bomId) ?? null;
  const bomLabel = bom ? `${bom.name} (إصدار ${bom.version})` : '—';
  // Distinct stage work-center names for prefill-only list links (the service
  // matches prefix-on-code only, so these seed the search box — see WorkCentersPage).
  const distinctWorkCenterNames = Array.from(
    new Set((stages ?? []).map((s) => s.workCenterName).filter((n): n is string => !!n)),
  );
  const routingLabel = order.routingId ? (routing?.name ?? '—') : '—';
  const costCenterName = order.costCenterId
    ? ((costCentersData?.data ?? []).find((c) => c.id === order.costCenterId)?.name ?? '—')
    : '—';
  const creatorName = (userList?.data ?? []).find((u) => u.id === order.createdBy)?.displayName ?? '—';
  const userNameById = (id: string | undefined | null) => {
    if (!id) return '—';
    // assignedTo sometimes stores a display name already (see ProductionOrderForm); only
    // Firebase-style uids need resolving, otherwise the stored text is already human-readable.
    if (!/^[A-Za-z0-9]{20,}$/.test(id)) return id;
    return (userList?.data ?? []).find((u) => u.id === id || u.email === id)?.displayName ?? '—';
  };
  const warehouseOptions = (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city }));
  const hasCosts = order.totalProductionCost != null && order.totalProductionCost > 0;
  const hasExpected = order.expectedProductionCost != null;
  const remaining = Math.max(0, order.quantity - order.producedQuantity);
  const progressPct = order.quantity > 0 ? Math.min(100, Math.round((order.producedQuantity / order.quantity) * 100)) : null;

  const handleApprove = async () => {
    if (!user) return;
    try {
      await approveMutation.mutateAsync({ id: order.id, userId: user.id, userEmail: user.email });
      setApproveOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الموافقة على أمر الإنتاج.' }) });
    }
  };

  const handleStart = async () => {
    if (!user) return;
    try {
      await startMutation.mutateAsync({ id: order.id, userId: user.id, userEmail: user.email });
      setStartOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل بدء أمر الإنتاج.' }) });
    }
  };

  const handleComplete = async () => {
    // The gate REPORTS itself instead of returning silently outside the try: an
    // operator clicking تأكيد with an empty warehouse select or a zero quantity
    // saw the dialog simply not react. The dialog also disables its confirm
    // button on the same condition.
    if (!(completeQty > 0)) {
      toast({ type: 'error', title: 'خطأ', description: 'أدخل الكمية الفعلية المنتجة — يجب أن تكون أكبر من صفر.' });
      return;
    }
    if (!completeWarehouse) {
      toast({ type: 'error', title: 'خطأ', description: 'اختر المستودع الذي سيستلم المنتجات النهائية.' });
      return;
    }
    if (!user) {
      toast({ type: 'error', title: 'خطأ', description: 'تعذّر تحديد المستخدم الحالي. أعد تحميل الصفحة.' });
      return;
    }
    const scrapQuantity = Number(completeScrap) || 0;
    const reworkQuantity = Number(completeRework) || 0;
    if (scrapQuantity < 0 || reworkQuantity < 0) {
      toast({ type: 'error', title: 'خطأ', description: 'كميات الهالك وإعادة التشغيل لا يمكن أن تكون سالبة.' });
      return;
    }
    try {
      await completeMutation.mutateAsync({
        id: order.id,
        producedQuantity: completeQty,
        warehouseId: completeWarehouse,
        scrapQuantity: scrapQuantity > 0 ? scrapQuantity : undefined,
        scrapReason: scrapQuantity > 0 ? completeScrapReason : undefined,
        reworkQuantity: reworkQuantity > 0 ? reworkQuantity : undefined,
        reworkNotes: reworkQuantity > 0 ? completeReworkNotes : undefined,
        userId: user.id,
        userEmail: user.email,
      });
      setCompleteOpen(false);
      setCompleteQty(0);
      setCompleteWarehouse('');
      setCompleteScrap('');
      setCompleteScrapReason('');
      setCompleteRework('');
      setCompleteReworkNotes('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إكمال أمر الإنتاج.' }) });
    }
  };

  const handleShortClose = async () => {
    if (!shortCloseReason.trim()) {
      toast({ type: 'error', title: 'خطأ', description: 'سبب الإغلاق المبكر مطلوب — يُحفظ مع الأمر كسجله.' });
      return;
    }
    if (!user) {
      toast({ type: 'error', title: 'خطأ', description: 'تعذّر تحديد المستخدم الحالي. أعد تحميل الصفحة.' });
      return;
    }
    try {
      await shortCloseMutation.mutateAsync({ id: order.id, reason: shortCloseReason.trim(), userId: user.id, userEmail: user.email });
      setShortCloseOpen(false);
      setShortCloseReason('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إغلاق أمر الإنتاج مبكراً.' }) });
    }
  };

  const handleCancel = async () => {
    if (!user) return;
    try {
      await cancelMutation.mutateAsync({ id: order.id, userId: user.id, userEmail: user.email });
      setCancelOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إلغاء أمر الإنتاج.' }) });
    }
  };

  return (
    <EntityPageLayout
      title={`أمر الإنتاج ${order.orderNumber}`}
      description={productName}
      actions={
        <div className="flex flex-wrap gap-2">
          {order.status === 'pending' && canApprove && (
            <button
              onClick={() => setApproveOpen(true)}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              موافقة
            </button>
          )}
          {order.status === 'approved' && canWrite && (
            <button
              onClick={() => setStartOpen(true)}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              بدء
            </button>
          )}
          {(order.status === 'processing' || order.status === 'partially_completed') && canWrite && (
            <button
              onClick={() => { setCompleteOpen(true); setCompleteQty(remaining); setCompleteWarehouse(''); setCompleteScrap(''); setCompleteScrapReason(''); setCompleteRework(''); setCompleteReworkNotes(''); }}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              إكمال
            </button>
          )}
          {(order.status === 'processing' || order.status === 'partially_completed') && canWrite && (
            <button
              onClick={() => { setShortCloseOpen(true); setShortCloseReason(''); }}
              className="rounded-md border border-amber-500 px-4 py-2 text-sm font-medium text-amber-700 hover:bg-amber-500/10 dark:text-amber-400"
            >
              إغلاق مبكر
            </button>
          )}
          {(order.status === 'pending' || order.status === 'approved' || order.status === 'processing' || order.status === 'partially_completed') && canWrite && (
            <button
              onClick={() => setCancelOpen(true)}
              className="rounded-md border border-destructive px-4 py-2 text-sm font-medium text-destructive hover:bg-destructive/10"
            >
              إلغاء
            </button>
          )}
          <button
            onClick={() => navigate('/production/orders')}
            className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
          >
            العودة للأوامر
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        {/* Key totals (Stitch: 4 stat cards under the identity band) */}
        <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <article className="rounded-md border border-outline-variant bg-surface-container-lowest p-4">
            <span className="block text-label-md text-muted-foreground">الكمية المخططة</span>
            <span className="text-headline-lg tabular-nums">{withUnit(order.quantity)}</span>
          </article>
          <article className="rounded-md border border-outline-variant bg-surface-container-lowest p-4">
            <span className="block text-label-md text-muted-foreground">المنجز الفعلي</span>
            <span className="text-headline-lg text-success tabular-nums">
              {withUnit(order.producedQuantity)}{progressPct != null ? ` (${progressPct}%)` : ''}
            </span>
            {progressPct != null && (
              <div className="mt-2 h-1.5 overflow-hidden rounded bg-surface-container" title={`${progressPct}% مكتمل`}>
                <div className="h-full rounded bg-success" style={{ width: `${progressPct}%` }} />
              </div>
            )}
          </article>
          <article className="rounded-md border border-outline-variant bg-surface-container-lowest p-4">
            <span className="block text-label-md text-muted-foreground">المتبقي</span>
            <span className="text-headline-lg tabular-nums">{withUnit(remaining)}</span>
          </article>
          <article className="rounded-md border border-outline-variant bg-surface-container-lowest p-4">
            <span className="block text-label-md text-muted-foreground">تاريخ النهاية</span>
            <span className="text-headline-md tabular-nums">
              {order.endDate ? order.endDate.toDate().toLocaleDateString('ar-EG') : '—'}
            </span>
          </article>
        </section>

        {/* Order Info */}
        <div className="rounded-md border border-outline-variant bg-surface-container-lowest p-4">
          <h3 className="mb-3 text-title-md">معلومات الأمر</h3>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <p className="text-xs text-muted-foreground">رقم الأمر</p>
              <p className="font-medium">{order.orderNumber}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">الحالة</p>
              <span className="flex flex-wrap items-center gap-1.5">
                <StatusBadge status={order.status} />
                {/* The short-close flag is the only thing distinguishing an order
                    abandoned mid-way from one that ran to completion — both land on
                    `completed`. The dialog promises this mark; it was stored and
                    rendered nowhere. */}
                {order.shortClosed && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                    إغلاق مبكر
                  </span>
                )}
              </span>
              {order.shortClosed && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {order.shortCloseReason ? `سبب الإغلاق المبكر: ${order.shortCloseReason}` : 'أُغلق الأمر مبكراً قبل اكتمال الكمية.'}
                </p>
              )}
            </div>
            <div>
              <p className="text-xs text-muted-foreground">المنتج</p>
              <p className="font-medium" title={order.productId}>{productName}</p>
              {product && (
                <p className="text-xs text-muted-foreground">{product.code} • {product.unit}</p>
              )}
            </div>
            <div>
              <p className="text-xs text-muted-foreground">قائمة المواد</p>
              <p className="font-medium" title={order.bomId}>{bomLabel}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">المسار</p>
              <p className="font-medium" title={order.routingId ?? ''}>{routingLabel}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">مركز التكلفة</p>
              <p className="font-medium" title={order.costCenterId ?? ''}>{costCenterName}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">الكمية المخططة</p>
              <p className="font-mono">{withUnit(order.quantity)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">الكمية الفعلية</p>
              <p className="font-mono">{withUnit(order.producedQuantity)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">المتبقي</p>
              <p className="font-mono">{withUnit(remaining)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">الهالك</p>
              <p className="font-mono">{withUnit(order.scrappedQuantity ?? 0)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">إعادة التشغيل</p>
              <p className="font-mono" title={order.reworkNotes ?? ''}>{withUnit(order.reworkQuantity ?? 0)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">نسبة الإنجاز</p>
              <p className="font-mono">{progressPct != null ? `${progressPct}%` : '-'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">المسؤول</p>
              <p>{order.assignedTo ?? '-'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">تاريخ البداية</p>
              <p>{order.startDate?.toDate().toLocaleDateString('ar-EG') ?? '-'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">تاريخ النهاية</p>
              <p>{order.endDate?.toDate().toLocaleDateString('ar-EG') ?? '-'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">أنشئ بواسطة</p>
              <p title={order.createdBy}>{creatorName}</p>
            </div>
            <div className="sm:col-span-3">
              <p className="text-xs text-muted-foreground">ملاحظات</p>
              <p>{order.notes ?? '—'}</p>
            </div>
          </div>
        </div>

        {/* Cost Breakdown */}
        {hasCosts && (
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-muted-foreground">تحليل التكاليف</h3>
            <div className="overflow-x-auto rounded-lg border">
              {/* E4: `min-w` — with only `w-full` the browser compresses the
                  columns to fit instead of engaging the horizontal scroller. */}
              <table className="w-full min-w-[420px] text-sm">
                <caption className="sr-only">تحليل التكاليف</caption>
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground">البند</th>
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">الفعلي</th>
                    {hasExpected && (
                      <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">المتوقع</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  <CostRow label="المواد" actual={order.totalMaterialCost ?? 0} expected={order.expectedMaterialCost} />
                  <CostRow label="الأجور" actual={order.totalLaborCost ?? 0} expected={order.expectedLaborCost} />
                  <CostRow label="النفقات العامة" actual={order.totalOverheadCost ?? 0} expected={order.expectedOverheadCost} />
                </tbody>
                <tfoot>
                  <tr className="border-t-2 bg-muted/50 font-semibold">
                    <td className="px-3 py-2">الإجمالي</td>
                    <td className="px-3 py-2 text-end font-mono">{fmt(order.totalProductionCost ?? 0)}</td>
                    {hasExpected && (
                      <td className="px-3 py-2 text-end font-mono">{fmt(order.expectedProductionCost ?? 0)}</td>
                    )}
                  </tr>
                  {order.unitCost != null && (
                    <tr className="bg-muted/50 font-semibold">
                      <td className="px-3 py-2">تكلفة الوحدة</td>
                      <td className="px-3 py-2 text-end font-mono" colSpan={hasExpected ? 2 : 1}>{fmt(order.unitCost)}</td>
                    </tr>
                  )}
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Planned Costs (visible before completion) */}
        {!hasCosts && hasExpected && (
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-muted-foreground">التكاليف المتوقعة (قبل الإكمال)</h3>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[420px] text-sm">
                <caption className="sr-only">التكاليف المتوقعة</caption>
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground">البند</th>
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">المتوقع</th>
                  </tr>
                </thead>
                <tbody>
                  <CostRow label="المواد" actual={order.expectedMaterialCost ?? 0} />
                  <CostRow label="الأجور" actual={order.expectedLaborCost ?? 0} />
                  <CostRow label="النفقات العامة" actual={order.expectedOverheadCost ?? 0} />
                </tbody>
                <tfoot>
                  <tr className="border-t-2 bg-muted/50 font-semibold">
                    <td className="px-3 py-2">الإجمالي المتوقع</td>
                    <td className="px-3 py-2 text-end font-mono">{fmt(order.expectedProductionCost ?? 0)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Variance Analysis */}
        {hasCosts && order.productionVariance != null && (
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-muted-foreground">تحليل الانحرافات</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-xs text-muted-foreground">الانحراف الكلي</p>
                <VarianceBar variance={order.productionVariance} />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">اتجاه الانحراف</p>
                <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                  order.productionVariance < 0
                    ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300'
                    : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300'
                }`}>
                  {/* Standard cost, not budget. `productionVariance` is measured
                      against `expectedProductionCost` — the BOM/routing standard
                      snapshotted onto the order. There is no budget anywhere in
                      the model, so "الميزانية" told a plant manager the order was
                      being compared against a figure the system does not hold. */}
                  {order.productionVariance < 0 ? 'مواتي (أقل من التكلفة القياسية)' : 'غير مواتي (أعلى من التكلفة القياسية)'}
                </span>
              </div>
            </div>
            {hasExpected && (
              <div className="mt-3 overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[480px] text-sm">
                  <caption className="sr-only">تحليل الانحرافات</caption>
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground">البند</th>
                      <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">فعلي</th>
                      <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">متوقع</th>
                      <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">الانحراف</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      { label: 'المواد', actual: order.totalMaterialCost ?? 0, expected: order.expectedMaterialCost ?? 0 },
                      { label: 'الأجور', actual: order.totalLaborCost ?? 0, expected: order.expectedLaborCost ?? 0 },
                      { label: 'النفقات العامة', actual: order.totalOverheadCost ?? 0, expected: order.expectedOverheadCost ?? 0 },
                    ].map((row) => {
                      const variance = row.actual - row.expected;
                      return (
                        <tr key={row.label} className="border-b hover:bg-muted/30">
                          <td className="px-3 py-2 font-medium">{row.label}</td>
                          <td className="px-3 py-2 text-end font-mono">{fmt(row.actual)}</td>
                          <td className="px-3 py-2 text-end font-mono">{fmt(row.expected)}</td>
                          {/* C3: sign inside the `<bdi>` with the figure. D: the
                              red branch gained its `dark:` pair. */}
                          <td className="px-3 py-2 text-end font-mono font-medium">
                            <bdi dir="ltr" className={`tabular-nums ${variance < 0 ? 'text-green-700 dark:text-green-400' : variance > 0 ? 'text-red-600 dark:text-red-400' : ''}`}>
                              {variance < 0 ? '-' : ''}{fmt(Math.abs(variance))}
                            </bdi>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Production Stages */}
        {stagesFailed && (
          <div role="alert" className="rounded-lg border border-destructive/40 bg-card p-4">
            <p className="text-sm font-medium text-destructive">تعذّر تحميل مراحل الإنتاج</p>
            <p className="mt-1 text-sm text-muted-foreground">
              بقية بيانات الأمر معروضة بشكل صحيح، لكن جدول المراحل غير متاح.
            </p>
            <button
              type="button"
              onClick={() => { void refetchStages(); }}
              className="mt-3 rounded-md border px-3 py-1.5 text-sm font-medium"
            >
              إعادة المحاولة
            </button>
          </div>
        )}
        {!stagesFailed && stages && stages.length > 0 && (
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-muted-foreground">مراحل الإنتاج</h3>
            <div className="overflow-x-auto rounded-lg border">
              {/* E4: 15 columns need a real minimum — with only `w-full` the
                  browser compresses each to ~25px at 320px instead of
                  scrolling. */}
              <table className="w-full min-w-[1180px] text-sm">
                <caption className="sr-only">مراحل الإنتاج</caption>
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground">الم رقم</th>
                    <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground">الاسم</th>
                    <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground">مركز العمل</th>
                    <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground">الحالة</th>
                    <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground">المشغّل</th>
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">وقت التجهيز الفعلي</th>
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">وقت التشغيل الفعلي</th>
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">وقت التجهيز المخطط</th>
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">وقت التشغيل المخطط</th>
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">الانحراف (فعلي − مخطط)</th>
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">كمية مبدوءة</th>
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">كمية مكتملة</th>
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-muted-foreground">الهالك</th>
                    <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground">بدء المرحلة</th>
                    <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground">انتهاء المرحلة</th>
                  </tr>
                </thead>
                <tbody>
                  {stages.map((stage) => (
                    <tr key={stage.id} className="border-b hover:bg-muted/30">
                      <td className="px-3 py-2 font-mono">{stage.stepNumber}</td>
                      <td className="px-3 py-2">{stage.name}</td>
                      <td className="px-3 py-2">{stage.workCenterName ?? '—'}</td>
                      <td className="px-3 py-2"><StatusBadge status={stage.status} /></td>
                      <td className="px-3 py-2">{stage.assignedToName ?? userNameById(stage.assignedTo)}</td>
                      <td className="px-3 py-2 text-end font-mono">{stage.actualSetupTimeMinutes != null ? `${stage.actualSetupTimeMinutes} د` : '-'}</td>
                      <td className="px-3 py-2 text-end font-mono">{stage.actualRunTimeMinutes != null ? `${stage.actualRunTimeMinutes} د` : '-'}</td>
                      <td className="px-3 py-2 text-end font-mono">{stage.plannedSetupTimeMinutes != null ? `${stage.plannedSetupTimeMinutes} د` : '-'}</td>
                      <td className="px-3 py-2 text-end font-mono">{stage.plannedRunTimeMinutes != null ? `${stage.plannedRunTimeMinutes} د` : '-'}</td>
                      {(() => {
                        const variance = computeStageTimeVariance(stage);
                        if (variance == null) return <td className="px-3 py-2 text-end font-mono">-</td>;
                        return (
                          // C3: sign inside the `<bdi>` with the figure.
                          // D: the red branch gained its `dark:` pair.
                          <td className="px-3 py-2 text-end font-mono font-medium">
                            <bdi dir="ltr" className={`tabular-nums ${variance < 0 ? 'text-green-700 dark:text-green-400' : variance > 0 ? 'text-red-600 dark:text-red-400' : ''}`}>
                              {variance < 0 ? '-' : variance > 0 ? '+' : ''}{variance === 0 ? '0 د' : `${Math.abs(variance)} د`}
                            </bdi>
                          </td>
                        );
                      })()}
                      <td className="px-3 py-2 text-end font-mono">{stage.quantityStarted}</td>
                      <td className="px-3 py-2 text-end font-mono">{stage.quantityCompleted}</td>
                      <td className="px-3 py-2 text-end font-mono">{stage.quantityScrapped}</td>
                      <td className="px-3 py-2 text-xs">{fmtDateTime(stage.startedAt)}</td>
                      <td className="px-3 py-2 text-xs">{fmtDateTime(stage.completedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Related links */}
        <div className="rounded-lg border bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold text-muted-foreground">روابط مرتبطة</h3>
          <div className="flex flex-wrap gap-2 text-sm">
            <Link to={bom ? `/production/boms?search=${encodeURIComponent(bom.name)}` : '/production/boms'} className="rounded-md border px-3 py-1.5 text-primary hover:bg-accent">
              قائمة المواد: {bomLabel} — عرض في قوائم المواد
            </Link>
            {order.routingId && (
              <Link to={routing?.name ? `/production/routings?search=${encodeURIComponent(routing.name)}` : '/production/routings'} className="rounded-md border px-3 py-1.5 text-primary hover:bg-accent">
                المسار: {routingLabel} — عرض في المسارات
              </Link>
            )}
            <Link
              to={product ? `/inventory/stock-levels?productId=${order.productId}&search=${encodeURIComponent(product.name)}` : `/inventory/stock-levels?productId=${order.productId}`}
              className="rounded-md border px-3 py-1.5 text-primary hover:bg-accent"
            >
              المخزون: {productName} — عرض مستويات المخزون
            </Link>
            <Link
              to={`/quality/ncrs?productionOrderId=${order.id}`}
              className="rounded-md border px-3 py-1.5 text-primary hover:bg-accent"
            >
              تقارير عدم المطابقة — عرض المرتبطة بهذا الأمر
            </Link>
            {distinctWorkCenterNames.map((wcName) => (
              <Link
                key={wcName}
                to={`/production/work-centers?search=${encodeURIComponent(wcName)}`}
                className="rounded-md border px-3 py-1.5 text-primary hover:bg-accent"
              >
                مركز العمل: {wcName} — عرض في مراكز العمل
              </Link>
            ))}
          </div>
        </div>

        {/* Journal Entries */}
        {hasCosts && (
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-muted-foreground">قيود الدفتر اليومي</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground mb-1">إدخال المواد (WIP / المخزون)</p>
                <JournalEntryLink entryId={order.materialIssueEntryId} label="أمر إنتاج" />
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground mb-1">إدخال الأجور (WIP / تصفية التصنيع)</p>
                <JournalEntryLink entryId={order.laborEntryId} label="تحميل أجور" />
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground mb-1">إدخال النفقات العامة (WIP / التصنيع)</p>
                <JournalEntryLink entryId={order.overheadEntryId} label="تحميل نفقات" />
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground mb-1">إدخال التسليم (مصنع / WIP)</p>
                <JournalEntryLink entryId={order.completionEntryId} label="تام الصنع" />
              </div>
              {order.varianceEntryId && (
                <div className="rounded-md border p-3">
                  <p className="text-xs text-muted-foreground mb-1">إدخال الانحراف (الانحرافات)</p>
                  <JournalEntryLink entryId={order.varianceEntryId} label="انحراف" />
                </div>
              )}
            </div>
          </div>
        )}

        {!hasCosts && (
          <div className="rounded-lg border bg-card p-4">
            <p className="text-sm text-muted-foreground text-center">
              لا توجد بيانات تكاليف متاحة. يتم حساب التكاليف عند إكمال أمر الإنتاج.
            </p>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={approveOpen}
        onOpenChange={setApproveOpen}
        title="موافقة على أمر الإنتاج"
        description={`الموافقة على الأمر ${order.orderNumber} — المنتج ${productName} — الكمية ${withUnit(order.quantity)}؟`}
        onConfirm={handleApprove}
        isLoading={approveMutation.isPending}
      >
        {/* A5: the facts and the consequence moved out of the non-scrolling
            header into the scrolling body. No clause was dropped. */}
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted-foreground">قائمة المواد</dt>
          <dd className="min-w-0 break-words">{bomLabel}</dd>
          <dt className="text-muted-foreground">المسار</dt>
          <dd className="min-w-0 break-words">{routingLabel}</dd>
          <dt className="text-muted-foreground">النتيجة</dt>
          <dd className="min-w-0 break-words text-muted-foreground">
            بعد الموافقة ستصبح الحالة «موافق عليه» ولن يبدأ التنفيذ إلا بزر «بدء» منفصل.
          </dd>
        </dl>
      </ConfirmDialog>

      <ConfirmDialog
        open={startOpen}
        onOpenChange={setStartOpen}
        title="بدء الإنتاج"
        description={`بدء تنفيذ الأمر ${order.orderNumber} — المنتج ${productName} — الكمية ${withUnit(order.quantity)}؟`}
        onConfirm={handleStart}
        isLoading={startMutation.isPending}
      >
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted-foreground">قائمة المواد</dt>
          <dd className="min-w-0 break-words">{bomLabel}</dd>
          <dt className="text-muted-foreground">المسار</dt>
          <dd className="min-w-0 break-words">{routingLabel}</dd>
          <dt className="text-muted-foreground">النتيجة</dt>
          <dd className="min-w-0 break-words text-muted-foreground">
            ستتغير الحالة إلى «قيد التنفيذ» وتبدأ مراحل الإنتاج.
          </dd>
        </dl>
      </ConfirmDialog>

      <ConfirmDialog
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        title="إكمال الإنتاج"
        description={`إكمال الأمر ${order.orderNumber} — المنتج ${productName}؟`}
        onConfirm={handleComplete}
        isLoading={completeMutation.isPending}
        confirmDisabled={!(completeQty > 0) || !completeWarehouse}
      >
        <div className="mb-4 space-y-3">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">المخطط</dt>
            <dd className="min-w-0 break-words">{withUnit(order.quantity)}</dd>
            <dt className="text-muted-foreground">المنتج حتى الآن</dt>
            <dd className="min-w-0 break-words">{withUnit(order.producedQuantity)}</dd>
            <dt className="text-muted-foreground">المتبقي</dt>
            <dd className="min-w-0 break-words">{withUnit(remaining)}</dd>
            <dt className="text-muted-foreground">قائمة المواد المستخدمة</dt>
            <dd className="min-w-0 break-words">{bomLabel}</dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">
              عند الإكمال ستُحتسب التكاليف الفعلية وتُرحّل قيود المخزون والتكلفة.
            </dd>
          </dl>
          <TextField
            label="الكمية المنتجة"
            type="number"
            step="any"
            value={completeQty}
            onChange={(e) => setCompleteQty(Number(e.target.value))}
          />
          <select
            value={completeWarehouse}
            onChange={(e) => setCompleteWarehouse(e.target.value)}
            aria-label="مستودع استلام المنتجات النهائية"
            className="flex h-10 w-full rounded-md border bg-background px-3 py-2 text-sm leading-snug ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">اختر المستودع...</option>
            {warehouseOptions.map((w) => (
              <option key={w.value} value={w.value}>{w.label}</option>
            ))}
          </select>
          <TextField
            label="الكمية الهالكة (اختياري)"
            type="number"
            step="any"
            value={completeScrap}
            onChange={(e) => setCompleteScrap(e.target.value)}
          />
          {Number(completeScrap) > 0 && (
            <TextField
              label="سبب الهالك (مطلوب عند تسجيل الهالك)"
              value={completeScrapReason}
              onChange={(e) => setCompleteScrapReason(e.target.value)}
            />
          )}
          <TextField
            label="كمية إعادة التشغيل (اختياري)"
            type="number"
            step="any"
            value={completeRework}
            onChange={(e) => setCompleteRework(e.target.value)}
          />
          {Number(completeRework) > 0 && (
            <TextField
              label="ملاحظات إعادة التشغيل"
              value={completeReworkNotes}
              onChange={(e) => setCompleteReworkNotes(e.target.value)}
            />
          )}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={shortCloseOpen}
        onOpenChange={setShortCloseOpen}
        title="إغلاق أمر الإنتاج مبكراً"
        description={`إغلاق الأمر ${order.orderNumber} مع ترك ${withUnit(remaining)} دون إنتاج.`}
        onConfirm={handleShortClose}
        isLoading={shortCloseMutation.isPending}
        confirmDisabled={!shortCloseReason.trim()}
      >
        <div className="mb-4 space-y-3">
          <p className="text-sm text-muted-foreground">
            المواد المنصرفة والمنتجات النهائية المسجلة تبقى كما هي، ويصبح الأمر «مكتمل» مع علامة إغلاق مبكر.
          </p>
          <TextField
            label="سبب الإغلاق المبكر (مطلوب)"
            value={shortCloseReason}
            onChange={(e) => setShortCloseReason(e.target.value)}
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="إلغاء أمر الإنتاج"
        description={`إلغاء الأمر ${order.orderNumber} — المنتج ${productName}؟`}
        onConfirm={handleCancel}
        isLoading={cancelMutation.isPending}
        variant="destructive"
      >
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted-foreground">المنتج حتى الآن</dt>
          <dd className="min-w-0 break-words">{withUnit(order.producedQuantity)}</dd>
          <dt className="text-muted-foreground">تنبيه</dt>
          <dd className="min-w-0 break-words text-muted-foreground">
            الإلغاء مسموح فقط لأمر لم يستهلك أي مواد. إذا كان الأمر قد أنتج أو استهلك مواد فاستخدم «إغلاق مبكر» بدلاً منه للحفاظ على المواد المنصرفة والمنتجات المسجلة.
          </dd>
        </dl>
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
