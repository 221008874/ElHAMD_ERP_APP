import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { arDate, arDateTime, fmtNum, toDateSafe } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';
import {
  usePurchaseOrderById,
  useApprovePurchaseOrder,
  useSendPurchaseOrder,
  useCancelPurchaseOrder,
  useRequisitionById,
  useGoodsReceiptList,
} from '../hooks/useProcurement';
import { useSupplier } from '../../../hooks/useSuppliers';
import { useUserList } from '../../../hooks/useUsers';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useWarehousesMap } from '../../../hooks/useReferenceData';
import { useInvoices } from '../../accounting/hooks/useInvoices';
import { OperationDocument, type OperationDocInput } from '../../operations/components/OperationDocuments';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { supplierPaymentTermsLabel } from '../../../types/firebase/suppliers';
import {
  PurchaseOrderDocumentTrail,
  type AuditTrailEvent,
  type DocumentTone,
  type RelatedDocument,
} from '../components/purchase-order-detail/PurchaseOrderDocumentTrail';

/**
 * Purchase-order detail (Stitch "Purchase Order Detail").
 *
 * Read-only view of ONE purchase order, loaded through the exact hooks the
 * purchase-order list uses (`usePurchaseOrderById` + the supplier,
 * requisition, goods-receipt and supplier-invoice queries). Every figure,
 * number, name and date on screen comes from the record or a joined document;
 * nothing is hardcoded.
 *
 * The mockup's sidebar/top bar are the app shell's job, so only the page
 * content is implemented here.
 */

const PO_LIST_PATH = '/procurement/purchase-orders';

const CARD =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';

const META_LABEL =
  'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

const PRIMARY_BTN =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container hover:text-light-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:hover:text-dark-on-primary-container dark:focus-visible:ring-dark-primary/40';

const SECONDARY_BTN =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary/40';

const DANGER_BTN =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-error/60 bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-error transition-colors hover:bg-light-error-container hover:text-light-on-error-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error/40 dark:border-dark-error/60 dark:bg-dark-surface-container dark:text-dark-error dark:hover:bg-dark-error-container dark:hover:text-dark-on-error-container';

/* ── Inline icons (lucide-style, warm screens never load Material Symbols) ── */

const ICON_PROPS = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function BackIcon() {
  // Points right: in an RTL page "back" is to the right.
  return (
    <svg {...ICON_PROPS} width="18" height="18">
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

function PrintIcon() {
  return (
    <svg {...ICON_PROPS} width="18" height="18">
      <path d="M6 9V2h12v7" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg {...ICON_PROPS} width="18" height="18">
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg {...ICON_PROPS} width="18" height="18">
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg {...ICON_PROPS} width="18" height="18">
      <circle cx="12" cy="12" r="10" />
      <path d="m15 9-6 6" />
      <path d="m9 9 6 6" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg {...ICON_PROPS} width="18" height="18">
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg {...ICON_PROPS} width="16" height="16">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </svg>
  );
}

function PackageIcon() {
  return (
    <svg {...ICON_PROPS} width="16" height="16">
      <path d="m7.5 4.27 9 5.15" />
      <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <path d="m3.3 7 8.7 5 8.7-5" />
      <path d="M12 22V12" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg {...ICON_PROPS} width="16" height="16">
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

/* ── Status chip ─────────────────────────────────────────────────────────── */

const PO_STATUS_STYLE: Record<string, string> = {
  draft:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  approved:
    'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  sent:
    'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  partially_received:
    'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  completed:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  cancelled:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

const PO_STATUS_FALLBACK =
  'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant';

const PO_STATUS_ICON: Record<string, ReactNode> = {
  draft: <ClockIcon />,
  approved: <CheckIcon />,
  sent: <SendIcon />,
  partially_received: <PackageIcon />,
  completed: <CheckIcon />,
  cancelled: <CloseIcon />,
};

function PoStatusChip({ status }: { status: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-gutter-xs rounded-full px-gutter-md py-gutter-xs font-warm-label text-warm-label-md whitespace-nowrap [&>svg]:h-4 [&>svg]:w-4',
        PO_STATUS_STYLE[status] ?? PO_STATUS_FALLBACK,
      )}
    >
      {PO_STATUS_ICON[status] ?? <ClockIcon />}
      <span>{statusLabelsAr[status] ?? status}</span>
    </span>
  );
}

/* ── Small building blocks ───────────────────────────────────────────────── */

function SummaryCard({
  label,
  value,
  secondary,
  accent = false,
}: {
  label: string;
  value: ReactNode;
  secondary?: ReactNode;
  accent?: boolean;
}) {
  return (
    <div className={cn(CARD, 'p-gutter-lg')}>
      <div className={cn(META_LABEL, 'mb-gutter-xs')}>{label}</div>
      <div
        className={cn(
          'break-words font-warm-title text-warm-title-md text-light-on-surface dark:text-dark-on-surface',
          accent && 'font-warm-mono text-warm-mono-lg tabular-nums text-light-primary dark:text-dark-primary',
        )}
      >
        {value}
      </div>
      {secondary ? (
        <div className="mt-1 break-words font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {secondary}
        </div>
      ) : null}
    </div>
  );
}

function TotalRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={cn(
        'flex w-full max-w-[280px] items-center justify-between gap-gutter-md',
        strong && 'border-t border-light-outline-variant pt-gutter-xs dark:border-dark-outline-variant',
      )}
    >
      <span
        className={cn(
          'font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant',
          strong && 'font-warm-title text-warm-title-md text-light-on-surface dark:text-dark-on-surface',
        )}
      >
        {label}
      </span>
      <bdi
        dir="ltr"
        className={cn(
          'font-warm-mono text-warm-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface',
          strong && 'text-warm-mono-lg text-light-primary dark:text-dark-primary',
        )}
      >
        {value}
      </bdi>
    </div>
  );
}

function MetaRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className={META_LABEL}>{label}</dt>
      <dd className="font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">{children}</dd>
    </div>
  );
}

/* ── Page ────────────────────────────────────────────────────────────────── */

type ConfirmAction = 'approve' | 'send' | 'cancel';

export default function PurchaseOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const poId = id ?? null;
  const { user, hasPermission } = useAuthStore();
  const { toast } = useToast();
  const fmtCurrency = useFormatCurrency();

  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');

  const { data: po, isLoading, error, refetch } = usePurchaseOrderById(poId);
  const { data: supplier } = useSupplier(po?.supplierId ?? null);
  const { data: requisition } = useRequisitionById(po?.requisitionId ?? null);
  const { data: grData } = useGoodsReceiptList({ pageSize: 200 });
  const { data: invoicesData } = useInvoices({ pageSize: 200 });
  const { data: userList } = useUserList({ pageSize: 500 });
  const { data: costCentersData } = useCostCenterList({ pageSize: 200 });
  const warehousesMap = useWarehousesMap();

  const approveMutation = useApprovePurchaseOrder();
  const sendMutation = useSendPurchaseOrder();
  const cancelMutation = useCancelPurchaseOrder();

  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [printDoc, setPrintDoc] = useState<OperationDocInput | null>(null);

  if (isLoading) {
    return (
      <div className="stitch-warm flex flex-col gap-gutter-xl bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface" dir="rtl">
        <div role="status" aria-live="polite" className="flex flex-col gap-gutter-xl">
          <span className="sr-only">جاري تحميل أمر الشراء...</span>
          <div className="h-8 w-56 animate-pulse rounded-warm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-warm-md bg-light-surface-container-high dark:bg-dark-surface-container-high" />
            ))}
          </div>
          <div className="h-72 animate-pulse rounded-warm-md bg-light-surface-container-high dark:bg-dark-surface-container-high" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="stitch-warm flex flex-col bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface" dir="rtl">
        <div
          role="alert"
          className="mx-auto flex w-full max-w-xl flex-col items-center gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container p-section text-center text-light-on-error-container dark:border-dark-error dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          <AlertIcon />
          <h1 className="font-warm-headline text-warm-headline-sm">تعذّر تحميل أمر الشراء</h1>
          <p className="font-warm-body text-warm-body-md">
            {toUserMessage(error, { fallback: 'حدث خطأ أثناء قراءة السجل.' })}
          </p>
          <div className="flex flex-wrap justify-center gap-gutter-sm">
            <button type="button" onClick={() => void refetch()} className={PRIMARY_BTN}>
              إعادة المحاولة
            </button>
            <Link to={PO_LIST_PATH} className={SECONDARY_BTN}>
              العودة لأوامر الشراء
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!po) {
    return (
      <div className="stitch-warm flex flex-col bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface" dir="rtl">
        <div className={cn(CARD, 'mx-auto flex w-full max-w-xl flex-col items-center gap-gutter-md p-section text-center')}>
          <PackageIcon />
          <h1 className="font-warm-headline text-warm-headline-sm">
            {poId ? 'أمر الشراء غير موجود' : 'معرّف أمر الشراء غير موجود في الرابط'}
          </h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {poId
              ? 'ربما تم حذف السجل أو أن الرابط لا يشير إلى أمر شراء صحيح.'
              : 'افتح الصفحة من خلال رابط يحتوي على معرّف أمر الشراء.'}
          </p>
          <Link to={PO_LIST_PATH} className={PRIMARY_BTN}>
            العودة لأوامر الشراء
          </Link>
        </div>
      </div>
    );
  }

  /* ── Real-record derivations (no placeholders) ── */

  const userMap = new Map((userList?.data ?? []).map((u) => [u.id, u.displayName] as const));
  const userName = (uid?: string | null): string | undefined =>
    uid ? userMap.get(uid) ?? '—' : undefined;

  const items = po.items ?? [];
  const itemCount = items.length;
  const orderedTotal = items.reduce((sum, it) => sum + (it.quantity ?? 0), 0);

  const grsForPo = (grData?.data ?? [])
    .filter((gr) => gr.purchaseOrderId === po.id)
    .sort((a, b) => (toDateSafe(b.createdAt)?.getTime() ?? 0) - (toDateSafe(a.createdAt)?.getTime() ?? 0));

  const receivedByProduct = new Map<string, number>();
  for (const gr of grsForPo) {
    if (gr.status !== 'posted') continue;
    for (const it of gr.items ?? []) {
      receivedByProduct.set(it.productId, (receivedByProduct.get(it.productId) ?? 0) + (it.quantity ?? 0));
    }
  }
  const receivedFor = (productId: string): number =>
    receivedByProduct.get(productId) ?? po.receivedByProduct?.[productId] ?? 0;
  // Unique products: a product can appear on several PO lines, and a goods
  // receipt is booked once per product, so summing per line would double-count.
  const receivedTotal = [...new Set(items.map((it) => it.productId))].reduce(
    (sum, productId) => sum + receivedFor(productId),
    0,
  );
  const receivedPct = orderedTotal > 0 ? Math.min(100, Math.round((receivedTotal / orderedTotal) * 100)) : 0;

  const invoicesForPo = (invoicesData?.data ?? [])
    .filter((inv) => inv.purchaseOrderId === po.id)
    .sort((a, b) => (toDateSafe(b.invoiceDate)?.getTime() ?? 0) - (toDateSafe(a.invoiceDate)?.getTime() ?? 0));

  const costCenterName = po.costCenterId
    ? (costCentersData?.data ?? []).find((c) => c.id === po.costCenterId)?.name ?? '—'
    : '—';

  const distinctWarehouseIds = [
    ...new Set([po.warehouseId, ...grsForPo.map((gr) => gr.warehouseId)].filter((w): w is string => !!w)),
  ];
  const primaryWarehouseId = po.warehouseId ?? distinctWarehouseIds[0];
  const primaryWarehouse = primaryWarehouseId ? warehousesMap.get(primaryWarehouseId) : undefined;
  const otherWarehouseCount = Math.max(0, distinctWarehouseIds.length - (primaryWarehouseId ? 1 : 0));

  const paymentTerms = supplierPaymentTermsLabel(supplier?.paymentTerms, supplier?.paymentTermsText);

  const currentState = ((): { title: string; subtitle?: string; tone: AuditTrailEvent['tone'] } => {
    switch (po.status) {
      case 'draft':
        return { title: 'بانتظار الاعتماد', subtitle: 'يمكن اعتماد الأمر ثم إرساله إلى المورد.', tone: 'pending' };
      case 'approved':
        return { title: 'معتمد — بانتظار الإرسال للمورد', tone: 'pending' };
      case 'sent':
        return {
          title: 'بانتظار استلام البضائع',
          subtitle: po.expectedDelivery ? `التسليم المتوقع ${arDate(po.expectedDelivery)}` : undefined,
          tone: 'pending',
        };
      case 'partially_received':
        return {
          title: 'استلام جزئي',
          subtitle: `المستلم ${fmtNum(receivedTotal)} من ${fmtNum(orderedTotal)}`,
          tone: 'warning',
        };
      case 'completed':
        return { title: 'مكتمل', tone: 'done' };
      case 'cancelled':
        return {
          title: 'ملغي',
          subtitle: po.cancelReason ?? undefined,
          tone: 'error',
        };
      default:
        return { title: statusLabelsAr[po.status] ?? po.status, tone: 'pending' };
    }
  })();

  const trailEvents: AuditTrailEvent[] = [
    {
      id: 'created',
      title: 'إنشاء أمر الشراء',
      docNumber: po.poNumber,
      actor: userName(po.orderedBy ?? po.createdBy),
      at: arDateTime(po.createdAt),
      tone: 'done',
    },
  ];
  if (po.approvedAt || po.approvedBy) {
    trailEvents.push({
      id: 'approved',
      title: 'اعتماد أمر الشراء',
      actor: userName(po.approvedBy),
      at: po.approvedAt ? arDateTime(po.approvedAt) : undefined,
      tone: 'done',
    });
  }
  if (po.sentAt || po.sentBy) {
    trailEvents.push({
      id: 'sent',
      title: 'إرسال الأمر إلى المورد',
      actor: userName(po.sentBy),
      at: po.sentAt ? arDateTime(po.sentAt) : undefined,
      tone: 'done',
    });
  }
  for (const gr of grsForPo) {
    trailEvents.push({
      id: `gr-${gr.id}`,
      title:
        gr.status === 'posted'
          ? 'ترحيل استلام بضائع'
          : gr.status === 'cancelled'
            ? 'إلغاء استلام بضائع'
            : 'إنشاء استلام بضائع (مسودة)',
      docNumber: gr.grNumber,
      actor: userName(gr.receivedBy),
      at: arDateTime(gr.postedAt ?? gr.createdAt),
      tone: gr.status === 'cancelled' ? 'error' : gr.status === 'posted' ? 'done' : 'pending',
    });
  }
  if (po.shortClosed) {
    trailEvents.push({
      id: 'short-closed',
      title: 'إغلاق مبكر مع كمية متبقية',
      actor: userName(po.shortClosedBy),
      at: po.shortClosedAt ? arDateTime(po.shortClosedAt) : undefined,
      subtitle: po.shortCloseReason,
      tone: 'warning',
    });
  }
  if (po.cancelledAt || po.cancelledBy) {
    trailEvents.push({
      id: 'cancelled',
      title: 'إلغاء أمر الشراء',
      actor: userName(po.cancelledBy),
      at: po.cancelledAt ? arDateTime(po.cancelledAt) : undefined,
      subtitle: po.cancelReason,
      tone: 'error',
    });
  }
  // The final state line is redundant for a cancelled PO when the cancellation
  // event above already carries its reason and actor.
  if (po.status !== 'cancelled' || !(po.cancelledAt || po.cancelledBy)) {
    trailEvents.push({
      id: 'current',
      title: currentState.title,
      subtitle: currentState.subtitle,
      tone: currentState.tone,
    });
  }
  const invoiceTone = (status: string): DocumentTone => {
    switch (status) {
      case 'paid':
        return 'success';
      case 'partially_paid':
      case 'matched':
        return 'warning';
      case 'cancelled':
        return 'error';
      case 'posted':
        return 'info';
      default:
        return 'neutral';
    }
  };

  const relatedDocuments: RelatedDocument[] = [];
  if (requisition) {
    relatedDocuments.push({
      id: `pr-${requisition.id}`,
      label: 'طلب الاحتياج',
      number: requisition.prNumber,
      statusLabel: statusLabelsAr[requisition.status] ?? requisition.status,
      statusTone: requisition.status === 'approved' ? 'success' : requisition.status === 'rejected' ? 'error' : 'neutral',
      meta: requisition.department || undefined,
      to: '/procurement/requisitions',
    });
  }
  for (const gr of grsForPo) {
    const grWarehouse = warehousesMap.get(gr.warehouseId);
    relatedDocuments.push({
      id: `gr-${gr.id}`,
      label: 'استلام بضائع',
      number: gr.grNumber,
      statusLabel: statusLabelsAr[gr.status] ?? gr.status,
      statusTone: gr.status === 'posted' ? 'success' : gr.status === 'cancelled' ? 'error' : 'neutral',
      meta: [grWarehouse?.name, arDate(gr.postedAt ?? gr.createdAt)].filter(Boolean).join(' • ') || undefined,
      to: '/procurement/goods-receipts',
    });
  }
  for (const inv of invoicesForPo) {
    relatedDocuments.push({
      id: `inv-${inv.id}`,
      label: 'فاتورة مورد',
      number: inv.invoiceNumber,
      statusLabel: statusLabelsAr[inv.status] ?? inv.status,
      statusTone: invoiceTone(inv.status),
      meta: `المتبقي ${fmtCurrency(inv.balance)}`,
      to: '/accounting/supplier-invoices',
    });
  }

  /* ── Actions: the same handlers + permission checks as the list page ── */

  const handleApprove = async () => {
    if (!user) return;
    try {
      await approveMutation.mutateAsync({ id: po.id, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تمت الموافقة', description: 'تمت الموافقة على أمر الشراء بنجاح.' });
      setConfirmAction(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشلت الموافقة.' }) });
    }
  };

  const handleSend = async () => {
    if (!user) return;
    try {
      await sendMutation.mutateAsync({ id: po.id, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تم الإرسال', description: 'تم إرسال أمر الشراء للمورد بنجاح.' });
      setConfirmAction(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإرسال.' }) });
    }
  };

  const handleCancel = async () => {
    if (!user) return;
    try {
      await cancelMutation.mutateAsync({ id: po.id, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تم الإلغاء', description: 'تم إلغاء أمر الشراء بنجاح.' });
      setConfirmAction(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإلغاء.' }) });
    }
  };

  const confirmBusy = approveMutation.isPending || sendMutation.isPending || cancelMutation.isPending;

  const confirmConfig =
    confirmAction === 'approve'
      ? {
          title: 'موافقة على أمر الشراء',
          description: `الموافقة على الأمر ${po.poNumber} تعني اعتماد هذا الإنفاق ويمكن بعدها إرساله للمورد.`,
          confirmLabel: 'اعتماد',
          variant: 'default' as const,
          onConfirm: handleApprove,
        }
      : confirmAction === 'send'
        ? {
            title: 'إرسال أمر الشراء',
            description: `سيتم تحديد الأمر ${po.poNumber} كمُرسل إلى المورد.`,
            confirmLabel: 'إرسال',
            variant: 'default' as const,
            onConfirm: handleSend,
          }
        : confirmAction === 'cancel'
          ? {
              title: 'إلغاء أمر الشراء',
              description: `سيتم إلغاء الأمر ${po.poNumber} نهائياً ولن يمكن إرساله أو الاستلام عليه بعد ذلك.`,
              confirmLabel: 'إلغاء الأمر',
              variant: 'destructive' as const,
              onConfirm: handleCancel,
            }
          : null;

  return (
    <div
      className="stitch-warm flex flex-col gap-gutter-xl bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface"
      dir="rtl"
    >
      {/* Breadcrumb */}
      <nav aria-label="مسار التنقل" className="flex flex-wrap items-center gap-gutter-md">
        <Link
          to={PO_LIST_PATH}
          className="inline-flex items-center gap-gutter-xs font-warm-label text-warm-label-md text-light-on-surface-variant transition-colors hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-primary"
        >
          <BackIcon />
          <span>أوامر الشراء</span>
        </Link>
        <span aria-hidden="true" className="text-light-outline-variant dark:text-dark-outline-variant">/</span>
        <bdi dir="ltr" className="font-warm-mono text-warm-mono-md text-light-on-surface dark:text-dark-on-surface">
          {po.poNumber}
        </bdi>
      </nav>

      {/* Record title + actions */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex min-w-0 flex-wrap items-center gap-gutter-md">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            <bdi dir="ltr">{po.poNumber}</bdi>
          </h1>
          <PoStatusChip status={po.status} />
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          {po.status === 'draft' && canWrite && (
            <button
              type="button"
              onClick={() => setConfirmAction('approve')}
              disabled={!canApprove}
              title={canApprove ? undefined : 'يتطلب صلاحية اعتماد المشتريات (procurement:approve)'}
              className={PRIMARY_BTN}
            >
              <CheckIcon />
              اعتماد أمر الشراء
            </button>
          )}
          {po.status === 'approved' && canWrite && (
            <button type="button" onClick={() => setConfirmAction('send')} className={PRIMARY_BTN}>
              <SendIcon />
              إرسال للمورد
            </button>
          )}
          {(po.status === 'sent' || po.status === 'partially_received') && canWrite && (
            <Link to={`/procurement/goods-receipts?purchaseOrderId=${po.id}`} className={SECONDARY_BTN}>
              <PlusIcon />
              إنشاء استلام
            </Link>
          )}
          {(po.status === 'draft' || po.status === 'approved') && canWrite && (
            <button type="button" onClick={() => setConfirmAction('cancel')} className={DANGER_BTN}>
              <CloseIcon />
              إلغاء
            </button>
          )}
          <button type="button" onClick={() => setPrintDoc({ kind: 'purchase-order', po })} className={SECONDARY_BTN}>
            <PrintIcon />
            طباعة A4
          </button>
        </div>
      </div>

      {/* 4 key attributes */}
      <section aria-label="ملخص أمر الشراء" className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          label="المورد"
          value={supplier?.name ?? '—'}
          secondary={supplier?.code ? <bdi dir="ltr">{supplier.code}</bdi> : undefined}
        />
        <SummaryCard
          label="المستودع المستلم"
          value={primaryWarehouse?.name ?? (primaryWarehouseId ? 'مستودع غير متاح' : 'غير محدد')}
          secondary={
            primaryWarehouse ? (
              <bdi dir="ltr">{`${primaryWarehouse.code}${otherWarehouseCount > 0 ? ` · +${otherWarehouseCount}` : ''}`}</bdi>
            ) : undefined
          }
        />
        <SummaryCard
          label="تاريخ التوريد المتوقع"
          value={<bdi className="tabular-nums">{arDate(po.expectedDelivery)}</bdi>}
          secondary={paymentTerms ? `شروط الدفع: ${paymentTerms}` : undefined}
        />
        <SummaryCard
          label="الإجمالي"
          accent
          value={<bdi dir="ltr">{fmtCurrency(po.total)}</bdi>}
          secondary={`${fmtNum(itemCount)} بنود`}
        />
      </section>

      <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
        {/* Line items + totals */}
        <section aria-labelledby="po-items-heading" className={cn(CARD, 'overflow-hidden xl:col-span-8')}>
          <header className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
            <h2 id="po-items-heading" className="font-warm-headline text-warm-headline-sm">
              بنود الأصناف المطلوبة ({fmtNum(itemCount)})
            </h2>
            {requisition ? (
              <Link
                to="/procurement/requisitions"
                className="font-warm-mono text-warm-mono-sm text-light-primary hover:underline dark:text-dark-primary"
                title={`طلب الاحتياج ${requisition.prNumber}`}
              >
                <bdi dir="ltr">{requisition.prNumber}</bdi>
              </Link>
            ) : null}
          </header>

          {orderedTotal > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant px-gutter-lg py-gutter-sm dark:border-dark-outline-variant">
              <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                المستلم من الكمية:{' '}
                <bdi dir="ltr" className="tabular-nums">
                  {fmtNum(receivedTotal)} / {fmtNum(orderedTotal)}
                </bdi>
              </span>
              <div
                className="h-1.5 w-full max-w-[220px] overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high"
                role="progressbar"
                aria-label="نسبة الكمية المستلمة"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={receivedPct}
              >
                <div className="h-full rounded-full bg-light-success dark:bg-dark-success" style={{ width: `${receivedPct}%` }} />
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-start">
              <caption className="sr-only">بنود أمر الشراء {po.poNumber}</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <tr>
                  <th scope="col" className={cn(META_LABEL, 'px-gutter-md py-gutter-sm text-start')}>SKU</th>
                  <th scope="col" className={cn(META_LABEL, 'px-gutter-md py-gutter-sm text-start')}>الوصف</th>
                  <th scope="col" className={cn(META_LABEL, 'px-gutter-md py-gutter-sm text-start')}>الكمية</th>
                  <th scope="col" className={cn(META_LABEL, 'px-gutter-md py-gutter-sm text-start')}>سعر الوحدة</th>
                  <th scope="col" className={cn(META_LABEL, 'px-gutter-md py-gutter-sm text-start')}>الإجمالي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-gutter-md py-section text-center font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      لا توجد بنود مسجلة على أمر الشراء هذا.
                    </td>
                  </tr>
                ) : (
                  items.map((it, index) => {
                    const received = receivedFor(it.productId);
                    return (
                      <tr key={`${it.productId}-${index}`}>
                        <td className="px-gutter-md py-gutter-md font-warm-mono text-warm-mono-sm">
                          <bdi dir="ltr">{it.productCode || '—'}</bdi>
                        </td>
                        <td className="px-gutter-md py-gutter-md font-warm-body text-warm-body-md">{it.productName || '—'}</td>
                        <td className="px-gutter-md py-gutter-md font-warm-mono text-warm-mono-sm tabular-nums">
                          <bdi dir="ltr">{fmtNum(it.quantity)}</bdi>{' '}
                          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">{it.unit}</span>
                          {received > 0 ? (
                            <div className="font-warm-body text-warm-body-sm text-light-success dark:text-dark-success">
                              مستلم <bdi dir="ltr">{fmtNum(received)}</bdi>
                            </div>
                          ) : null}
                        </td>
                        <td className="px-gutter-md py-gutter-md font-warm-mono text-warm-mono-sm tabular-nums">
                          <bdi dir="ltr">{fmtCurrency(it.unitPrice)}</bdi>
                        </td>
                        <td className="px-gutter-md py-gutter-md font-warm-mono text-warm-mono-md tabular-nums">
                          <bdi dir="ltr">{fmtCurrency(it.totalPrice)}</bdi>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col items-end gap-gutter-xs border-t border-light-outline-variant bg-light-surface-container-low p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <TotalRow label="المجموع الفرعي:" value={fmtCurrency(po.subtotal)} />
            <TotalRow label="الضريبة:" value={fmtCurrency(po.tax)} />
            <TotalRow label="الإجمالي النهائي:" value={fmtCurrency(po.total)} strong />
          </div>

          {po.notes ? (
            <div className="border-t border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
              <h3 className={META_LABEL}>ملاحظات</h3>
              <p className="mt-1 whitespace-pre-line font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
                {po.notes}
              </p>
            </div>
          ) : null}
        </section>

        {/* Audit trail + linked documents */}
        <PurchaseOrderDocumentTrail events={trailEvents} documents={relatedDocuments} />
      </div>

      {/* Additional real fields that the mockup has no slot for */}
      <section aria-labelledby="po-extra-heading" className={cn(CARD, 'p-gutter-lg')}>
        <h2 id="po-extra-heading" className="mb-gutter-md font-warm-headline text-warm-headline-sm">
          بيانات إضافية
        </h2>
        <dl className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4">
          <MetaRow label="مركز التكلفة">{costCenterName}</MetaRow>
          <MetaRow label="نسبة السماح بالاستلام الزائد">
            {po.overReceiptTolerancePct != null ? (
              <bdi dir="ltr" className="tabular-nums">{`${po.overReceiptTolerancePct}%`}</bdi>
            ) : (
              'غير محددة'
            )}
          </MetaRow>
          <MetaRow label="آخر تحديث">
            <bdi className="tabular-nums">{arDateTime(po.updatedAt)}</bdi>
          </MetaRow>
          <MetaRow label="بواسطة">
            {userName(po.updatedBy ?? po.createdBy) ?? '—'}
          </MetaRow>
        </dl>
        {po.shortClosed ? (
          <p className="mt-gutter-md rounded-warm bg-light-warning-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
            أُغلق الأمر مبكراً مع كمية متبقية
            {po.shortCloseReason ? `: ${po.shortCloseReason}` : '.'}
          </p>
        ) : null}
      </section>

      <OperationDocument open={!!printDoc} onClose={() => setPrintDoc(null)} doc={printDoc} />

      {confirmConfig && (
        <ConfirmDialog
          open={confirmAction !== null}
          onOpenChange={(open) => {
            if (!open) setConfirmAction(null);
          }}
          title={confirmConfig.title}
          description={confirmConfig.description}
          confirmLabel={confirmConfig.confirmLabel}
          variant={confirmConfig.variant}
          onConfirm={confirmConfig.onConfirm}
          isLoading={confirmBusy}
        >
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الأمر</dt>
            <dd className="min-w-0 break-words">
              <bdi dir="ltr">{po.poNumber}</bdi>
            </dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المورد</dt>
            <dd className="min-w-0 break-words">{supplier?.name ?? '—'}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجمالي</dt>
            <dd className="min-w-0 break-words">
              <bdi dir="ltr">{fmtCurrency(po.total)}</bdi>
            </dd>
          </dl>
        </ConfirmDialog>
      )}
    </div>
  );
}
