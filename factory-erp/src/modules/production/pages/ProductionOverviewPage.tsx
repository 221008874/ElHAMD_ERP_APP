import { Link } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useProductList } from '../../../hooks/useProducts';
import {
  useOrdersByStatus,
  useOpenLots,
} from '../hooks/useProduction';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import type { ProductionOrder } from '../../../types/firebase/production_orders';
import type { ProductionLot } from '../../../types/firebase/production_lots';

/* ── Warm control classes (mirrors the production dashboard) ─────────────── */
const cardShell =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';
const sectionTitle = 'font-warm-headline text-warm-title-lg';
const sectionEyebrow = 'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

const primaryAction =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const ghostAction =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface-variant transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';

const rowLink =
  'flex min-h-[44px] w-full items-center justify-between gap-gutter-sm rounded-warm px-3 py-2 text-start transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';

const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

function InboxIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
      <path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  );
}

function Spinner() {
  return <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" aria-label="جارٍ التحميل..." />;
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-gutter-sm px-gutter-md py-gutter-lg text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
      <InboxIcon className="h-5 w-5 shrink-0" />
      <span>{label}</span>
    </div>
  );
}

function ErrorState({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-gutter-sm px-gutter-md py-gutter-lg text-warm-body-sm text-light-error dark:text-dark-error">
      <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

function Progress({ order }: { order: ProductionOrder }) {
  const pct = order.quantity > 0 ? Math.min(100, Math.round((order.producedQuantity / order.quantity) * 100)) : 0;
  return (
    <div className="flex w-40 shrink-0 items-center gap-gutter-sm">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high">
        <div className="h-full rounded-full bg-light-primary dark:bg-dark-primary" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-8 text-end font-warm-label text-warm-label-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {pct}%
      </span>
    </div>
  );
}

function OrderRow({ order, productName }: { order: ProductionOrder; productName: string }) {
  return (
    <Link to={`/production/orders/${order.id}`} className={rowLink}>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
          {order.orderNumber}
        </span>
        <span className="block truncate font-warm-body-sm text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {productName || order.productId} · {order.quantity}
          {order.producedQuantity > 0 ? ` · منفذ ${order.producedQuantity}` : ''}
        </span>
      </span>
      <div className="flex shrink-0 items-center gap-gutter-sm">
        {order.status !== 'processing' && order.status !== 'partially_completed' ? (
          <StatusBadge status={order.status} />
        ) : (
          <Progress order={order} />
        )}
      </div>
    </Link>
  );
}

function LotRow({ lot }: { lot: ProductionLot }) {
  return (
    <Link to="/production/lots" className={rowLink}>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
          {lot.lotNumber} · {lot.name}
        </span>
        <span className="block truncate font-warm-body-sm text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {lot.orderCount} أمر · {' '}
          {lot.weightKg != null ? `${lot.weightKg} كغ` : 'بدون وزن'}
          {lot.allocatedWeightKg != null ? ` · مُخصص ${lot.allocatedWeightKg} كغ` : ''}
        </span>
      </span>
      <StatusBadge status={lot.status} />
    </Link>
  );
}

function ListSection({
  title,
  eyebrow,
  orders,
  isLoading,
  error,
  productById,
  emptyLabel,
  actionLabel,
  actionTo,
}: {
  title: string;
  eyebrow: string;
  orders: ProductionOrder[] | undefined;
  isLoading: boolean;
  error: unknown;
  productById: Map<string, string>;
  emptyLabel: string;
  actionLabel?: string;
  actionTo?: string;
}) {
  if (error) return <ErrorState message="تعذّر تحميل البيانات. حاول مرة أخرى." />;
  if (isLoading) return <div className="p-gutter-lg"><Spinner /></div>;
  if (!orders || orders.length === 0) return <EmptyState label={emptyLabel} />;
  return (
    <div className="flex flex-col">
      {orders.slice(0, 5).map((order) => (
        <OrderRow key={order.id} order={order} productName={productById.get(order.productId) ?? ''} />
      ))}
      {orders.length > 5 && (
        <Link to="/production/orders" className={ghostAction + ' mx-gutter-md my-gutter-sm self-start'}>
          عرض كل {orders.length}
        </Link>
      )}
      {actionLabel && actionTo && (
        <Link to={actionTo} className={`mx-gutter-md mb-gutter-md self-start ${ghostAction}`}>
          {actionLabel}
        </Link>
      )}
    </div>
  );
}

export default function ProductionOverviewPage() {
  const { hasPermission } = useAuthStore();
  const pending = useOrdersByStatus('pending');
  const approved = useOrdersByStatus('approved');
  const processing = useOrdersByStatus('processing');
  const partial = useOrdersByStatus('partially_completed');
  const lots = useOpenLots();
  const products = useProductList({ pageSize: 500 });

  const productById = new Map((products.data?.data ?? []).map((p) => [p.id, p.name] as const));

  const loadError = pending.error ?? approved.error ?? processing.error ?? partial.error ?? lots.error ?? products.error ?? null;
  const anyWork =
    (pending.data?.length ?? 0) + (approved.data?.length ?? 0) + (processing.data?.length ?? 0) +
    (partial.data?.length ?? 0) + (lots.data?.length ?? 0) > 0;

  return (
    <div className="flex flex-col gap-gutter-lg p-gutter-lg md:p-gutter-xl">
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h1 className={sectionTitle}>واجهة العمل — الإنتاج</h1>
          <p className="font-warm-body-sm text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            أعمال الإنتاج التي تحتاج إلى إجراء اليوم، مرتبة حسب الخطوة.
          </p>
        </div>
        <div className="flex items-center gap-gutter-sm">
          {hasPermission('production:write') && (
            <Link to="/production/orders?create=1" className={primaryAction}>
              أمر إنتاج جديد
            </Link>
          )}
          <Link to="/production/orders" className={ghostAction}>
            أوامر الإنتاج
          </Link>
          <Link to="/production/lots" className={ghostAction}>
            التشغيلات
          </Link>
        </div>
      </header>

      {loadError && <ErrorState message="تعذّر تحمّل بيانات صفحة العمل. تحقق من الاتصال وأعد المحاولة." />}

      {!loadError && !anyWork && (
        <div className={`${cardShell} p-gutter-lg`}>
          <p className="font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
            لا توجد أعمال إنتاجية تحتاج إلى إجراء الآن.
          </p>
          <p className="mt-gutter-xs font-warm-body-sm text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            عندما تُنشأ أو تنتظر أوامر جديدة أو تشغيلات مفتوحة، ستظهر هنا.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-gutter-lg lg:grid-cols-2">
        <section className={`${cardShell} flex flex-col`} aria-labelledby="ov-pending">
          <div className="flex flex-col gap-gutter-xs border-b border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
            <span id="ov-pending" className={sectionEyebrow}>تصرف مطلوب</span>
            <h2 className={sectionTitle}>بانتظار الموافقة</h2>
          </div>
          <ListSection
            title="pending"
            eyebrow=""
            orders={pending.data}
            isLoading={pending.isLoading}
            error={pending.error}
            productById={productById}
            emptyLabel="لا توجد أوامر بانتظار الموافقة."
          />
        </section>

        <section className={`${cardShell} flex flex-col`} aria-labelledby="ov-approved">
          <div className="flex flex-col gap-gutter-xs border-b border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
            <span id="ov-approved" className={sectionEyebrow}>جاهزة للبدء</span>
            <h2 className={sectionTitle}>موافق عليها — ابدأ التنفيذ</h2>
          </div>
          <ListSection
            title="approved"
            eyebrow=""
            orders={approved.data}
            isLoading={approved.isLoading}
            error={approved.error}
            productById={productById}
            emptyLabel="لا توجد أوامر جاهزة للبدء."
          />
        </section>

        <section className={`${cardShell} flex flex-col`} aria-labelledby="ov-processing">
          <div className="flex flex-col gap-gutter-xs border-b border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
            <span id="ov-processing" className={sectionEyebrow}>قيد التنفيذ</span>
            <h2 className={sectionTitle}>قيد التنفيذ</h2>
          </div>
          <ListSection
            title="processing"
            eyebrow=""
            orders={processing.data}
            isLoading={processing.isLoading}
            error={processing.error}
            productById={productById}
            emptyLabel="لا توجد أوامر قيد التنفيذ."
          />
        </section>

        <section className={`${cardShell} flex flex-col`} aria-labelledby="ov-partial">
          <div className="flex flex-col gap-gutter-xs border-b border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
            <span id="ov-partial" className={sectionEyebrow}>يحتاج متابعة</span>
            <h2 className={sectionTitle}>مكتملة جزئياً</h2>
          </div>
          <ListSection
            title="partially_completed"
            eyebrow=""
            orders={partial.data}
            isLoading={partial.isLoading}
            error={partial.error}
            productById={productById}
            emptyLabel="لا توجد أوامر مكتملة جزئياً."
          />
        </section>

        <section className={`${cardShell} flex flex-col lg:col-span-2`} aria-labelledby="ov-lots">
          <div className="flex flex-col gap-gutter-xs border-b border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
            <span id="ov-lots" className={sectionEyebrow}>تحميل الآلة</span>
            <h2 className={sectionTitle}>تشغيلات مفتوحة</h2>
          </div>
          {lots.error ? (
            <ErrorState message="تعذّر تحميل التشغيلات." />
          ) : lots.isLoading ? (
            <div className="p-gutter-lg"><Spinner /></div>
          ) : !lots.data || lots.data.length === 0 ? (
            <EmptyState label="لا توجد تشغيلات مفتوحة." />
          ) : (
            <div className="flex flex-col">
              {lots.data.slice(0, 5).map((lot) => (
                <LotRow key={lot.id} lot={lot} />
              ))}
              {lots.data.length > 5 && (
                <Link to="/production/lots" className={`${ghostAction} mx-gutter-md my-gutter-md self-start`}>
                  عرض كل التشغيلات ({lots.data.length})
                </Link>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
