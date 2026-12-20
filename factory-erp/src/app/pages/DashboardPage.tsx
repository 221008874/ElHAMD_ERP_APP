import { useEffect } from 'react';
import { useAuthStore } from '../../stores/authStore';
import { useFactoryKpis } from '../../hooks/useAnalytics';
import { useLocation, useNavigate } from 'react-router-dom';
import { DashboardSkeleton } from '../../components/feedback/Skeleton';
import { EmptyState } from '../../components/feedback/EmptyState';
import { useToast } from '../../components/feedback/toast/Toast';
import { PageTransition } from '../../components/motion/PageTransition';
import { arDateTime, fmtNum } from '../../lib/arLocale';

/**
 * Warm (Stitch) surface tokens for this screen. Everything is namespaced
 * `light-*`/`dark-*` (see index.css) so these utilities cannot leak into the
 * rest of the ERP, which keeps the purple/IBM Plex theme.
 */
const MARKS = {
  primary: 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary',
  secondary: 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary',
  info: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  warning: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  error: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  success: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  neutral: 'bg-light-surface-container-high text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface',
} as const;

/** Soft container tints for the KPI icon squares. */
const TINTS = {
  primary: 'bg-light-primary/10 text-light-primary dark:bg-dark-primary/15 dark:text-dark-primary',
  info: 'bg-light-info-container text-light-info dark:bg-dark-info-container dark:text-dark-info',
  warning: 'bg-light-warning-container text-light-warning dark:bg-dark-warning-container dark:text-dark-warning',
  error: 'bg-light-error-container text-light-error dark:bg-dark-error-container dark:text-dark-error',
  success: 'bg-light-success-container text-light-success dark:bg-dark-success-container dark:text-dark-success',
};

interface ModuleLink {
  label: string;
  description: string;
  to: string;
  permission?: string;
  color: string;
  /**
   * Explicit 1–2 character mark. `label.charAt(0)` was the previous source:
   * every one of these labels is Arabic, so every one of them begins with "ا"
   * and all 11 module cards rendered an identical glyph.
   */
  mark: string;
}

const MODULE_LINKS: ModuleLink[] = [
  { label: 'المخزون', description: 'مستويات المخزون والحركات والتحويلات', to: '/inventory/dashboard', permission: 'inventory:read', color: MARKS.primary, mark: 'مخ' },
  { label: 'المشتريات', description: 'طلبات الشراء وأوامر الشراء والبضائع', to: '/procurement/dashboard', permission: 'procurement:read', color: MARKS.secondary, mark: 'مش' },
  { label: 'الإنتاج', description: 'قوائم المواد وأوامر الإنتاج', to: '/production/dashboard', permission: 'production:read', color: MARKS.warning, mark: 'إن' },
  { label: 'الجودة', description: 'الفحوصات وتقارير عدم المطابقة والإجراءات التصحيحية', to: '/quality/dashboard', permission: 'quality:read', color: MARKS.error, mark: 'جو' },
  { label: 'الأصول والصيانة', description: 'الأصول وأوامر الصيانة وقطع الغيار', to: '/assets/dashboard', permission: 'assets:read', color: MARKS.info, mark: 'أص' },
  { label: 'المبيعات', description: 'الطلبات والفواتير', to: '/sales/dashboard', permission: 'sales:read', color: MARKS.success, mark: 'مب' },
  { label: 'المحاسبة', description: 'الدليل والقيود والفواتير والمدفوعات', to: '/accounting', permission: 'accounting:read', color: MARKS.neutral, mark: 'مح' },
  { label: 'المستندات', description: 'مستندات الشركة والمرفقات', to: '/documents', permission: 'documents:read', color: MARKS.info, mark: 'وث' },
  { label: 'التقارير', description: 'تقارير المخزون والإنتاج والمحاسبة', to: '/reports', permission: 'reports:read', color: MARKS.warning, mark: 'تق' },
  { label: 'إدارة المستخدمين', description: 'المستخدمون والأدوار وسجل التدقيق', to: '/users', permission: 'users:read', color: MARKS.neutral, mark: 'إد' },
  { label: 'دليل الاستخدام', description: 'شرح خطوة بخطوة لكل شاشات النظام', to: '/user-manual', color: MARKS.neutral, mark: 'دل' },
];

/** Inline stroke icons for the KPI tiles (no icon font is loaded). */
const ICONS: Record<string, string> = {
  box: 'M21 8v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8m18 0-2-4H7L5 8m16 0H3M10 12h4',
  layers: 'm12 2 9 5-9 5-9-5 9-5Zm9 10-9 5-9-5m18 5-9 5-9-5',
  alert: 'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0ZM12 9v4m0 4h.01',
  factory: 'M2 22V4l6 4v4l6-4v4l6-4v12H2zM6 14h4v4H6z',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-14v5l3 2',
  cart: 'M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2.3 2.3c-.6.6-.2 1.7.7 1.7H17m0 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm-8 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  wrench: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z',
  check: 'M22 11.08V12a10 10 0 1 1-5.93-9.14M22 4 12 14.01l-3-3',
  tree: 'M3 21h18M5 21V7l7-4 7 4v14M9 9h1m4 0h1M9 13h1m4 0h1M9 17h1m4 0h1',
  chevron: 'm15 18-6-6 6-6',
  spark: 'M12 3v4m0 10v4M3 12h4m10 0h4M5.6 5.6l2.8 2.8m7.2 7.2 2.8 2.8m0-12.8-2.8 2.8m-7.2 7.2-2.8 2.8',
};

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name] ?? ICONS.box} />
    </svg>
  );
}

interface KpiCard {
  label: string;
  value: number | string;
  hint?: string;
  icon: string;
  tint: string;
  alert?: boolean;
  title?: string;
}

/**
 * Names the real reason the KPI query failed. The previous copy told every user
 * to "check your connection then refresh", which sent people chasing the wrong
 * problem: permission-denied (a module permission the account lacks) and
 * failed-precondition (a missing Firestore index) are not connectivity faults
 * and never resolve on refresh.
 */
function kpiErrorMessage(error: unknown): string {
  const code =
    error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : '';

  if (code.includes('permission-denied')) {
    return 'لا تملك صلاحية الوصول إلى بيانات بعض مؤشرات الأداء. تواصل مع مدير النظام لمنحك صلاحيات الوحدات المطلوبة.';
  }
  if (code.includes('failed-precondition')) {
    return 'تعذر تنفيذ أحد استعلامات مؤشرات الأداء — قد يكون فهرس Firestore مطلوباً مفقوداً. تواصل مع مدير النظام.';
  }
  if (code.includes('unavailable') || code.includes('deadline-exceeded')) {
    return 'تعذر الاتصال بخدمة البيانات. تحقق من الاتصال ثم أعد المحاولة.';
  }
  return 'تعذر تحميل مؤشرات الأداء. أعد المحاولة، وإذا استمرت المشكلة تواصل مع مدير النظام.';
}

/** Arabic names for KPI domains, used to explain hidden cards. */
const KPI_DOMAIN_LABELS: Record<string, string> = {
  inventory: 'المخزون',
  procurement: 'المشتريات',
  production: 'الإنتاج',
  quality: 'الجودة',
  maintenance: 'الأصول والصيانة',
  mrp: 'تخطيط المتطلبات (MRP)',
};

/** Every domain the KPI query can skip, for the all-skipped check below. */
const ALL_KPI_DOMAINS = [
  'inventory', 'procurement', 'production', 'quality', 'sales', 'maintenance', 'mrp',
] as const;

/**
 * Shown when the auth context could not be RESOLVED, as distinct from being
 * resolved and found to lack permissions.
 */
const AUTH_UNAVAILABLE_MESSAGE =
  'تعذّر التحقق من صلاحياتك مؤقتاً. تحقق من الاتصال ثم أعد المحاولة.';

interface AlertItem {
  title: string;
  detail: string;
  to: string;
  cta: string;
  tone: 'error' | 'warning' | 'info';
}

/** One row of the production status card, derived from the real production KPI. */
interface ProductionRow {
  key: string;
  label: string;
  value: number;
  icon: string;
  bar: string;
  chip: string;
}

export default function DashboardPage() {
  const { user, hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const { data: kpis, isLoading, error, refetch, isFetching } = useFactoryKpis();

  // Explain silent permission redirects: ProtectedRoute sends unauthorized
  // deep links here with { accessDenied: <path> } instead of dropping them.
  useEffect(() => {
    const deniedPath = (location.state as { accessDenied?: string } | null)?.accessDenied;
    if (deniedPath) {
      toast({
        type: 'warning',
        title: 'لا تملك صلاحية الوصول إلى هذه الصفحة',
        description: 'تم تحويلك إلى لوحة التحكم. تواصل مع مدير النظام إذا كنت تحتاج هذه الصلاحية.',
      });
      navigate(location.pathname, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);

  const kpiCards: KpiCard[] = kpis
    ? [
        ...(kpis.inventory
          ? [
              { label: 'إجمالي المنتجات', value: kpis.inventory.totalProducts, hint: `مخزون منخفض: ${fmtNum(kpis.inventory.lowStockCount)}`, icon: 'box', tint: TINTS.primary },
              { label: 'عناصر المخزون', value: fmtNum(kpis.inventory.totalItems), hint: `مخزون سالب: ${kpis.inventory.negativeStockCount ?? '—'}`, icon: 'layers', tint: TINTS.info },
              { label: 'مخزون منخفض', value: kpis.inventory.lowStockCount, hint: 'أصناف تحت حد إعادة الطلب', icon: 'alert', tint: TINTS.warning, alert: kpis.inventory.lowStockCount > 0 },
              {
                label: 'مخزون سالب',
                value: kpis.inventory.negativeStockCount ?? '—',
                hint: 'يتطلب جرداً فورياً',
                icon: 'alert',
                tint: TINTS.error,
                alert: (kpis.inventory.negativeStockCount ?? 0) > 0,
                title: kpis.inventory.negativeStockCount === null ? 'تعذّر حساب المخزون السالب' : undefined,
              },
            ]
          : []),
        ...(kpis.production
          ? [
              { label: 'أوامر الإنتاج قيد التنفيذ', value: kpis.production.processingOrders, hint: `معلقة: ${fmtNum(kpis.production.pendingOrders)}`, icon: 'factory', tint: TINTS.primary },
              { label: 'أوامر إنتاج معلقة', value: kpis.production.pendingOrders, hint: 'بانتظار البدء', icon: 'clock', tint: TINTS.warning },
            ]
          : []),
        ...(kpis.procurement
          ? [
              { label: 'طلبات شراء مفتوحة', value: kpis.procurement.openRequisitions, hint: 'بانتظار التحويل إلى أوامر شراء', icon: 'cart', tint: TINTS.info },
            ]
          : []),
        ...(kpis.quality
          ? [
              { label: 'NCRs مفتوحة', value: kpis.quality.openNcrs, hint: 'تقارير عدم مطابقة', icon: 'shield', tint: TINTS.error, alert: kpis.quality.openNcrs > 0 },
              { label: 'إجراءات تصحيحية متأخرة', value: kpis.quality.overdueCapas, hint: 'CAPA تجاوزت موعدها', icon: 'clock', tint: TINTS.error, alert: kpis.quality.overdueCapas > 0 },
            ]
          : []),
        ...(kpis.maintenance
          ? [
              { label: 'أوامر صيانة متأخرة', value: kpis.maintenance.overdueWorkOrders, hint: 'تجاوزت الخطة الزمنية', icon: 'wrench', tint: TINTS.error, alert: kpis.maintenance.overdueWorkOrders > 0 },
              { label: 'معدل التوفر', value: kpis.maintenance.availability > 0 ? `${kpis.maintenance.availability}%` : '--', hint: 'توفر المعدات', icon: 'check', tint: TINTS.success },
            ]
          : []),
        ...(kpis.mrp
          ? [
              { label: 'عناصر مخططة (MRP)', value: kpis.mrp.pendingPlannedOrders, hint: 'أوامر مخططة معلقة', icon: 'tree', tint: TINTS.info },
            ]
          : []),
      ]
    : [];

  const alerts: AlertItem[] = [];
  if (kpis) {
    if (kpis.inventory && kpis.inventory.lowStockCount > 0) {
      alerts.push({ title: 'أصناف تحت حد إعادة الطلب', detail: `${fmtNum(kpis.inventory.lowStockCount)} صنف يحتاج إعادة شراء`, to: '/inventory/stock-levels', cta: 'مراجعة', tone: 'warning' });
    }
    if (kpis.inventory && (kpis.inventory.negativeStockCount ?? 0) > 0) {
      alerts.push({ title: 'أرصدة مخزون سالبة', detail: `${fmtNum(kpis.inventory.negativeStockCount ?? 0)} عنصر برصيد سالب`, to: '/inventory/stock-levels', cta: 'جرد', tone: 'error' });
    }
    if (kpis.procurement && kpis.procurement.openRequisitions > 0) {
      alerts.push({ title: 'طلبات شراء مفتوحة', detail: `${fmtNum(kpis.procurement.openRequisitions)} طلب بانتظار المعالجة`, to: '/procurement/requisitions', cta: 'عرض', tone: 'info' });
    }
    if (kpis.quality && kpis.quality.openNcrs > 0) {
      alerts.push({ title: 'تقارير عدم مطابقة مفتوحة', detail: `${fmtNum(kpis.quality.openNcrs)} تقرير يحتاج إجراءً`, to: '/quality/ncrs', cta: 'عرض', tone: 'error' });
    }
    if (kpis.quality && kpis.quality.overdueCapas > 0) {
      alerts.push({ title: 'إجراءات تصحيحية متأخرة', detail: `${fmtNum(kpis.quality.overdueCapas)} إجراء تجاوز موعده`, to: '/quality/capas', cta: 'متابعة', tone: 'error' });
    }
    if (kpis.maintenance && kpis.maintenance.overdueWorkOrders > 0) {
      alerts.push({ title: 'أوامر صيانة متأخرة', detail: `${fmtNum(kpis.maintenance.overdueWorkOrders)} أمر تجاوز الخطة`, to: '/assets/work-orders', cta: 'عرض', tone: 'error' });
    }
    if (kpis.production && kpis.production.pendingOrders > 0) {
      alerts.push({ title: 'أوامر إنتاج معلقة', detail: `${fmtNum(kpis.production.pendingOrders)} أمر بانتظار البدء`, to: '/production/orders', cta: 'بدء', tone: 'info' });
    }
  }

  const skippedDomainLabels = (kpis?.skippedDomains ?? [])
    .map((d) => KPI_DOMAIN_LABELS[d] ?? d)
    .join('، ');

  // Every domain is skipped when the account has no usable role at all, not
  // merely when it lacks a few read permissions.
  const allDomainsSkipped = ALL_KPI_DOMAINS.every((d) => (kpis?.skippedDomains ?? []).includes(d));

  // `skippedDomains` lists EVERY domain when the auth context could not be
  // resolved at all, which is indistinguishable from "you have no permissions".
  const authUnavailable = kpis?.authUnavailable ?? false;

  const visibleModules = MODULE_LINKS.filter((m) => !m.permission || hasPermission(m.permission as never));

  const alertToneClass: Record<AlertItem['tone'], string> = {
    error: 'text-light-error dark:text-dark-error',
    warning: 'text-light-warning dark:text-dark-warning',
    info: 'text-light-info dark:text-dark-info',
  };

  const alertIcon: Record<AlertItem['tone'], string> = {
    error: 'alert',
    warning: 'alert',
    info: 'clock',
  };

  // The mockup's "حالة خطوط الإنتاج" is line-level (WO ids, per-line %) and the
  // app has no production-line entity, so the block is backed by the real
  // production-order summary instead: no line names or percentages are invented.
  const production = kpis?.production ?? null;
  const productionTotal = production
    ? production.processingOrders + production.pendingOrders + production.completedToday
    : 0;
  const productionRows: ProductionRow[] = production
    ? [
        { key: 'processing', label: 'أوامر قيد التنفيذ', value: production.processingOrders, icon: 'factory', bar: 'bg-light-info dark:bg-dark-info', chip: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container' },
        { key: 'pending', label: 'أوامر معلقة', value: production.pendingOrders, icon: 'clock', bar: 'bg-light-warning dark:bg-dark-warning', chip: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container' },
        { key: 'completed', label: 'مكتملة اليوم', value: production.completedToday, icon: 'check', bar: 'bg-light-success dark:bg-dark-success', chip: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container' },
      ]
    : [];

  const cardShell =
    'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';

  return (
    <PageTransition>
      <div className="stitch-warm flex flex-col gap-gutter-xl bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
        {/* Greeting / priorities header band */}
        <section className="dashboard-header rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 sm:p-6 dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="flex flex-wrap items-start justify-between gap-gutter-md">
            <div className="min-w-0">
              <p className="font-warm-label text-warm-label-md text-light-primary dark:text-dark-primary">
                مرحباً، {user?.displayName ?? 'المستخدم'}
              </p>
              {/* `text-warm-headline-md sm:text-warm-headline-lg`: the heading
                  still softens below sm on a 320px viewport. */}
              <h1 className="mt-gutter-xs font-warm-headline text-warm-headline-md text-light-on-surface sm:text-warm-headline-lg dark:text-dark-on-surface">
                أولويات المصنع اليوم
              </h1>
              <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                متابعة فورية لمؤشرات الإنتاج والمخزون والمشتريات والجودة والصيانة
                {kpis && (
                  <>
                    {' '}حتى{' '}
                    <bdi className="font-warm-mono text-warm-mono-sm tabular-nums">{arDateTime(kpis.generatedAt)}</bdi>
                  </>
                )}
                .
              </p>
            </div>
          </div>
        </section>

        {isLoading ? (
          <DashboardSkeleton />
        ) : (
          <>
            {kpiCards.length > 0 ? (
              // `sm:` not `md:` on this grid: every sibling dashboard keys its
              // grid off `sm`, and DashboardSkeleton matches the same classes.
              <div className="grid gap-gutter-lg sm:grid-cols-2 lg:grid-cols-4">
                {kpiCards.map((card) => (
                  <article
                    key={card.label}
                    title={card.title}
                    className={`flex flex-col justify-between gap-gutter-md rounded-warm-md border bg-light-surface-container-lowest p-gutter-lg transition-colors hover:border-light-primary dark:bg-dark-surface-container-low dark:hover:border-dark-primary ${
                      card.alert
                        ? 'border-light-error/40 dark:border-dark-error/40'
                        : 'border-light-outline-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    <header className="flex items-start justify-between gap-gutter-md">
                      <div className="flex min-w-0 flex-col gap-gutter-xs">
                        <h2 className="font-warm-title text-warm-title-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{card.label}</h2>
                        <p className={`font-warm-mono text-warm-headline-md tabular-nums ${card.alert ? 'text-light-error dark:text-dark-error' : 'text-light-on-surface dark:text-dark-on-surface'}`}>
                          <bdi dir="ltr">{card.value}</bdi>
                        </p>
                      </div>
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-warm ${card.tint}`} aria-hidden="true">
                        <Icon name={card.icon} />
                      </span>
                    </header>
                    <div className="flex items-center justify-between gap-gutter-sm border-t border-light-outline-variant pt-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                      {card.hint ? (
                        <span className="truncate" title={card.hint}>{card.hint}</span>
                      ) : (
                        <span aria-hidden="true">—</span>
                      )}
                      {/* Status is never colour-only: the badge carries a label + icon. */}
                      {card.alert && (
                        <span className="inline-flex shrink-0 items-center gap-gutter-xs rounded-full bg-light-error-container px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
                          <Icon name="alert" size={13} />
                          يتطلب إجراء
                        </span>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="rounded-warm-md border border-dashed border-light-outline-variant p-6 text-center dark:border-dark-outline-variant">
                <p role="alert" className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {authUnavailable ? AUTH_UNAVAILABLE_MESSAGE : kpiErrorMessage(error)}
                </p>
                <button
                  onClick={() => refetch()}
                  disabled={isFetching}
                  className="mt-gutter-md inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary/90 dark:focus-visible:ring-dark-primary"
                >
                  {isFetching ? 'جارٍ إعادة المحاولة…' : 'إعادة المحاولة'}
                </button>
              </div>
            )}

            {/* Suppressed entirely when the auth check itself failed: every
                domain is "skipped" in that case, so this box would print a list
                of all seven modules against a permissions explanation that is
                not supported by anything the server actually said. */}
            {!authUnavailable && skippedDomainLabels && (
              <p className="rounded-warm border border-dashed border-light-outline-variant p-3 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                {allDomainsSkipped
                  ? 'تعذّر عرض أي مؤشر لأن حسابك لا يملك دوراً صالحاً. راجع مدير النظام لإعادة تعيين صلاحياتك.'
                  : `بعض المؤشرات مخفية لأن حسابك لا يملك صلاحية قراءة الوحدات: ${skippedDomainLabels}.`}
              </p>
            )}

            <div className="grid grid-cols-1 items-start gap-gutter-xl xl:grid-cols-12">
              {/* Priority / intervention queue */}
              <section
                aria-labelledby="priority-heading"
                className={`flex flex-col xl:col-span-7 ${cardShell}`}
              >
                <header className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
                  <h2 id="priority-heading" className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
                    قائمة الأولويات والتدخل العاجل
                  </h2>
                  <span
                    role="status"
                    className={`inline-flex items-center rounded-full px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm tabular-nums ${
                      alerts.some((a) => a.tone === 'error')
                        ? 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container'
                        : alerts.length > 0
                          ? 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container'
                          : 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant'
                    }`}
                  >
                    {alerts.length > 0 ? `${fmtNum(alerts.length)} تنبيه` : 'لا تنبيهات'}
                  </span>
                </header>
                {alerts.length > 0 ? (
                  <div className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                    {alerts.map((alert) => (
                      <article
                        key={alert.title}
                        className="flex flex-wrap items-start justify-between gap-gutter-md p-gutter-lg"
                      >
                        <div className="flex min-w-0 items-start gap-gutter-md">
                          <span className={`mt-[2px] shrink-0 ${alertToneClass[alert.tone]}`} aria-hidden="true">
                            <Icon name={alertIcon[alert.tone]} size={22} />
                          </span>
                          <div className="min-w-0">
                            <span className="font-warm-title text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
                              {alert.title}
                            </span>
                            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={alert.detail}>
                              {alert.detail}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate(alert.to)}
                          className="inline-flex min-h-[38px] shrink-0 items-center justify-center rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:border-light-primary hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:border-dark-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                        >
                          {alert.cta}
                        </button>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="m-gutter-lg rounded-warm border border-dashed border-light-outline-variant p-4 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                    لا توجد تنبيهات تتطلب إجراءً حالياً.
                  </p>
                )}
              </section>

              {/* Production status */}
              <section
                aria-labelledby="production-status-heading"
                className={`flex flex-col xl:col-span-5 ${cardShell}`}
              >
                <header className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
                  <h2 id="production-status-heading" className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
                    حالة الإنتاج
                  </h2>
                  {production && (
                    <span className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant tabular-nums dark:text-dark-on-surface-variant">
                      الإجمالي <bdi>{fmtNum(productionTotal)}</bdi>
                    </span>
                  )}
                </header>
                {production ? (
                  <div className="flex flex-col gap-gutter-lg p-gutter-lg">
                    {productionRows.map((row) => {
                      // The bar is a decorative share-of-total; the chip carries
                      // the exact count as text, so nothing depends on colour.
                      const share = productionTotal > 0 ? Math.round((row.value / productionTotal) * 100) : 0;
                      return (
                        <div key={row.key} className="flex flex-col gap-gutter-xs">
                          <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                            <span className="font-warm-title text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">
                              {row.label}
                            </span>
                            <span className={`inline-flex items-center gap-gutter-xs rounded-full px-gutter-sm py-[2px] font-warm-label text-warm-label-sm ${row.chip}`}>
                              <Icon name={row.icon} size={13} />
                              <bdi className="tabular-nums">{fmtNum(row.value)}</bdi>
                            </span>
                          </div>
                          <div
                            className="h-[8px] w-full overflow-hidden rounded-full bg-light-surface-container-highest dark:bg-dark-surface-container-highest"
                            aria-hidden="true"
                          >
                            <div className={`h-full rounded-full ${row.bar}`} style={{ width: `${share}%` }} />
                          </div>
                        </div>
                      );
                    })}
                    <p className="flex items-center gap-gutter-sm border-t border-light-outline-variant pt-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                      <Icon name="layers" size={16} />
                      قوائم المواد النشطة:
                      <bdi className="font-warm-mono tabular-nums">{fmtNum(production.activeBoms)}</bdi>
                    </p>
                  </div>
                ) : (
                  <p className="m-gutter-lg rounded-warm border border-dashed border-light-outline-variant p-4 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                    {kpis
                      ? 'لا تملك صلاحية عرض بيانات الإنتاج.'
                      : 'لا تتوفر بيانات الإنتاج حالياً.'}
                  </p>
                )}
              </section>
            </div>

            {/* Module shortcuts (kept from the original page; restyled) */}
            <section aria-labelledby="modules-heading" className="flex flex-col gap-gutter-md">
              <h2 id="modules-heading" className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
                الوصول السريع للوحدات
              </h2>
              {visibleModules.length > 0 ? (
                <div className="grid grid-cols-1 items-stretch gap-gutter-md sm:grid-cols-2 lg:grid-cols-3">
                  {visibleModules.map((mod) => (
                    <button
                      key={mod.to}
                      onClick={() => navigate(mod.to)}
                      className="group flex flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg text-start transition-colors hover:border-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:hover:border-dark-primary dark:focus-visible:ring-dark-primary"
                    >
                      <header className="flex items-center justify-between gap-gutter-sm">
                        <div className="flex min-w-0 items-center gap-gutter-md">
                          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-warm ${mod.color} transition-transform group-hover:scale-105`}>
                            <span className="font-warm-label text-warm-label-lg" aria-hidden="true">{mod.mark}</span>
                          </span>
                          <div className="min-w-0">
                            <h3 className="truncate font-warm-title text-warm-title-md text-light-on-surface dark:text-dark-on-surface" title={mod.label}>{mod.label}</h3>
                            {/* `line-clamp-2` + `title`: cards stay equal height
                                and truncated Arabic stays readable. */}
                            <p className="line-clamp-2 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={mod.description}>
                              {mod.description}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true">
                          <Icon name="chevron" size={18} />
                        </span>
                      </header>
                    </button>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="لا توجد وحدات متاحة لحسابك"
                  description="حسابك لا يملك أي صلاحية بعد. تواصل مع مدير النظام لمنحك الصلاحيات، أو ابدأ بجولة في دليل الاستخدام لتتعرف على النظام."
                  action={
                    <button
                      onClick={() => navigate('/user-manual')}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:border-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:border-dark-primary dark:focus-visible:ring-dark-primary"
                    >
                      فتح دليل الاستخدام
                    </button>
                  }
                />
              )}
            </section>
          </>
        )}

        {kpis && (
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            آخر تحديث:{' '}
            <bdi className="font-warm-mono text-warm-mono-sm tabular-nums">
              {kpis.generatedAt.toLocaleTimeString('ar-EG')}
            </bdi>
          </p>
        )}
      </div>
    </PageTransition>
  );
}
