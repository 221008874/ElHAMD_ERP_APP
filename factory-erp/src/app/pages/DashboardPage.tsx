import { useEffect } from 'react';
import { useAuthStore } from '../../stores/authStore';
import { useFactoryKpis } from '../../hooks/useAnalytics';
import { useLocation, useNavigate } from 'react-router-dom';
import { DashboardSkeleton } from '../../components/feedback/Skeleton';
import { EmptyState } from '../../components/feedback/EmptyState';
import { useToast } from '../../components/feedback/toast/Toast';
import { PageTransition } from '../../components/motion/PageTransition';
import { fmtNum } from '../../lib/arLocale';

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
  { label: 'المخزون', description: 'مستويات المخزون والحركات والتحويلات', to: '/inventory/dashboard', permission: 'inventory:read', color: 'bg-linear-to-br from-blue-500 to-blue-600', mark: 'مخ' },
  { label: 'المشتريات', description: 'طلبات الشراء وأوامر الشراء والبضائع', to: '/procurement/dashboard', permission: 'procurement:read', color: 'bg-linear-to-br from-emerald-500 to-emerald-600', mark: 'مش' },
  { label: 'الإنتاج', description: 'قوائم المواد وأوامر الإنتاج', to: '/production/dashboard', permission: 'production:read', color: 'bg-linear-to-br from-amber-500 to-orange-500', mark: 'إن' },
  { label: 'الجودة', description: 'الفحوصات وتقارير عدم المطابقة والإجراءات التصحيحية', to: '/quality/dashboard', permission: 'quality:read', color: 'bg-linear-to-br from-violet-500 to-purple-600', mark: 'جو' },
  { label: 'الأصول والصيانة', description: 'الأصول وأوامر الصيانة وقطع الغيار', to: '/assets/dashboard', permission: 'assets:read', color: 'bg-linear-to-br from-rose-500 to-red-600', mark: 'أص' },
  { label: 'المبيعات', description: 'الطلبات والفواتير', to: '/sales/dashboard', permission: 'sales:read', color: 'bg-linear-to-br from-cyan-500 to-sky-600', mark: 'مب' },
  { label: 'المحاسبة', description: 'الدليل والقيود والفواتير والمدفوعات', to: '/accounting', permission: 'accounting:read', color: 'bg-linear-to-br from-indigo-500 to-indigo-600', mark: 'مح' },
  { label: 'المستندات', description: 'مستندات الشركة والمرفقات', to: '/documents', permission: 'documents:read', color: 'bg-linear-to-br from-teal-500 to-teal-600', mark: 'وث' },
  { label: 'التقارير', description: 'تقارير المخزون والإنتاج والمحاسبة', to: '/reports', permission: 'reports:read', color: 'bg-linear-to-br from-fuchsia-500 to-fuchsia-600', mark: 'تق' },
  { label: 'إدارة المستخدمين', description: 'المستخدمون والأدوار وسجل التدقيق', to: '/users', permission: 'users:read', color: 'bg-linear-to-br from-slate-500 to-slate-600', mark: 'إد' },
  { label: 'دليل الاستخدام', description: 'شرح خطوة بخطوة لكل شاشات النظام', to: '/user-manual', color: 'bg-linear-to-br from-stone-400 to-stone-500', mark: 'دل' },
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
              { label: 'إجمالي المنتجات', value: kpis.inventory.totalProducts, hint: `مخزون منخفض: ${fmtNum(kpis.inventory.lowStockCount)}`, icon: 'box', tint: 'bg-primary/10 text-primary' },
              { label: 'عناصر المخزون', value: fmtNum(kpis.inventory.totalItems), hint: `مخزون سالب: ${kpis.inventory.negativeStockCount ?? '—'}`, icon: 'layers', tint: 'bg-info-container text-info' },
              { label: 'مخزون منخفض', value: kpis.inventory.lowStockCount, hint: 'أصناف تحت حد إعادة الطلب', icon: 'alert', tint: 'bg-warning-container text-warning', alert: kpis.inventory.lowStockCount > 0 },
              {
                label: 'مخزون سالب',
                value: kpis.inventory.negativeStockCount ?? '—',
                hint: 'يتطلب جرداً فورياً',
                icon: 'alert',
                tint: 'bg-error-container text-error',
                alert: (kpis.inventory.negativeStockCount ?? 0) > 0,
                title: kpis.inventory.negativeStockCount === null ? 'تعذّر حساب المخزون السالب' : undefined,
              },
            ]
          : []),
        ...(kpis.production
          ? [
              { label: 'أوامر الإنتاج قيد التنفيذ', value: kpis.production.processingOrders, hint: `معلقة: ${fmtNum(kpis.production.pendingOrders)}`, icon: 'factory', tint: 'bg-primary/10 text-primary' },
              { label: 'أوامر إنتاج معلقة', value: kpis.production.pendingOrders, hint: 'بانتظار البدء', icon: 'clock', tint: 'bg-warning-container text-warning' },
            ]
          : []),
        ...(kpis.procurement
          ? [
              { label: 'طلبات شراء مفتوحة', value: kpis.procurement.openRequisitions, hint: 'بانتظار التحويل إلى أوامر شراء', icon: 'cart', tint: 'bg-info-container text-info' },
            ]
          : []),
        ...(kpis.quality
          ? [
              { label: 'NCRs مفتوحة', value: kpis.quality.openNcrs, hint: 'تقارير عدم مطابقة', icon: 'shield', tint: 'bg-error-container text-error', alert: kpis.quality.openNcrs > 0 },
              { label: 'إجراءات تصحيحية متأخرة', value: kpis.quality.overdueCapas, hint: 'CAPA تجاوزت موعدها', icon: 'clock', tint: 'bg-error-container text-error', alert: kpis.quality.overdueCapas > 0 },
            ]
          : []),
        ...(kpis.maintenance
          ? [
              { label: 'أوامر صيانة متأخرة', value: kpis.maintenance.overdueWorkOrders, hint: 'تجاوزت الخطة الزمنية', icon: 'wrench', tint: 'bg-error-container text-error', alert: kpis.maintenance.overdueWorkOrders > 0 },
              { label: 'معدل التوفر', value: kpis.maintenance.availability > 0 ? `${kpis.maintenance.availability}%` : '--', hint: 'توفر المعدات', icon: 'check', tint: 'bg-success-container text-success' },
            ]
          : []),
        ...(kpis.mrp
          ? [
              { label: 'عناصر مخططة (MRP)', value: kpis.mrp.pendingPlannedOrders, hint: 'أوامر مخططة معلقة', icon: 'tree', tint: 'bg-info-container text-info' },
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
    error: 'text-error',
    warning: 'text-warning',
    info: 'text-info',
  };

  return (
    <PageTransition>
      <div className="flex flex-col gap-6">
        <section className="dashboard-header rounded-lg p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              {/* `text-2xl sm:text-3xl`: a 30px heading left ~11px of slack on
                  each side of a 288px content column at 320px. */}
              <h1 className="text-2xl font-bold sm:text-3xl">
                مرحباً، {user?.displayName ?? 'المستخدم'} — ملخص عمليات المصنع
              </h1>
              <p className="mt-1 text-body-md text-muted-foreground">
                متابعة فورية لمؤشرات الإنتاج والمخزون والمشتريات والجودة والصيانة.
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
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {kpiCards.map((card) => (
                  <article
                    key={card.label}
                    title={card.title}
                    className={`flex flex-col justify-between gap-3 rounded-xl border bg-card p-4 shadow-xs transition-shadow hover:shadow-sm ${card.alert ? 'border-destructive/30' : ''}`}
                  >
                    <header className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <h2 className="text-label-md text-muted-foreground">{card.label}</h2>
                        <p className={`text-2xl font-bold tabular-nums ${card.alert ? 'text-destructive' : 'text-foreground'}`}>
                          {card.value}
                        </p>
                      </div>
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${card.tint}`} aria-hidden="true">
                        <Icon name={card.icon} />
                      </span>
                    </header>
                    {card.hint && (
                      <div className="flex items-center justify-between gap-2 border-t border-outline-variant pt-2 text-body-sm text-muted-foreground">
                        <span className="truncate">{card.hint}</span>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed p-6 text-center">
                <p className="text-sm font-medium text-muted-foreground">
                  {authUnavailable ? AUTH_UNAVAILABLE_MESSAGE : kpiErrorMessage(error)}
                </p>
                <button
                  onClick={() => refetch()}
                  disabled={isFetching}
                  className="mt-3 inline-flex h-9 items-center justify-center rounded-md border bg-background px-4 text-sm font-medium hover:bg-accent disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
              <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
                {allDomainsSkipped
                  ? 'تعذّر عرض أي مؤشر لأن حسابك لا يملك دوراً صالحاً. راجع مدير النظام لإعادة تعيين صلاحياتك.'
                  : `بعض المؤشرات مخفية لأن حسابك لا يملك صلاحية قراءة الوحدات: ${skippedDomainLabels}.`}
              </p>
            )}

            <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
              {/* Alerts panel */}
              <section className="flex flex-col gap-3 rounded-xl border bg-card p-4 xl:col-span-5">
                <header className="flex items-center justify-between gap-3 border-b border-outline-variant pb-3">
                  <h2 className="text-title-md text-foreground">تنبيهات تتطلب إجراءً</h2>
                  <span
                    role="status"
                    className={`inline-flex items-center rounded-sm px-2 py-0.5 text-label-sm tabular-nums ${
                      alerts.some((a) => a.tone === 'error')
                        ? 'bg-error-container text-on-error-container'
                        : alerts.length > 0
                          ? 'bg-warning-container text-on-warning-container'
                          : 'bg-surface-container text-muted-foreground'
                    }`}
                  >
                    {alerts.length > 0 ? `${fmtNum(alerts.length)} تنبيه` : 'لا تنبيهات'}
                  </span>
                </header>
                {alerts.length > 0 ? (
                  <div className="flex flex-col gap-3">
                    {alerts.map((alert) => (
                      <article
                        key={alert.title}
                        className="flex items-start justify-between gap-3 rounded-md border border-outline-variant bg-surface-container-low p-3"
                      >
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className={`text-label-md ${alertToneClass[alert.tone]}`}>{alert.title}</span>
                          <span className="truncate text-body-sm text-muted-foreground" title={alert.detail}>{alert.detail}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate(alert.to)}
                          className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-md bg-primary px-3 text-label-md text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {alert.cta}
                        </button>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-md border border-dashed p-4 text-center text-body-sm text-muted-foreground">
                    لا توجد تنبيهات تتطلب إجراءً حالياً.
                  </p>
                )}
              </section>

              {/* Module shortcuts */}
              <section className="flex flex-col gap-3 xl:col-span-7">
                <h2 className="text-title-md text-foreground">الوصول السريع للوحدات</h2>
                {visibleModules.length > 0 ? (
                  <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2">
                    {visibleModules.map((mod) => (
                      <button
                        key={mod.to}
                        onClick={() => navigate(mod.to)}
                        className="group flex flex-col gap-2 rounded-xl border bg-card p-4 text-start transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <header className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-3">
                            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${mod.color} text-white shadow-sm transition-transform group-hover:scale-105`}>
                              <span className="text-sm font-bold" aria-hidden="true">{mod.mark}</span>
                            </span>
                            <div className="min-w-0">
                              <h3 className="truncate text-title-md text-foreground" title={mod.label}>{mod.label}</h3>
                              {/* `line-clamp-2` + `title`: cards stay equal height
                                  and truncated Arabic stays readable. */}
                              <p className="line-clamp-2 text-body-sm text-muted-foreground" title={mod.description}>
                                {mod.description}
                              </p>
                            </div>
                          </div>
                          <span className="shrink-0 text-muted-foreground" aria-hidden="true">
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
                        className="inline-flex h-9 items-center justify-center rounded-md border bg-background px-4 py-2 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        فتح دليل الاستخدام
                      </button>
                    }
                  />
                )}
              </section>
            </div>
          </>
        )}

        {kpis && (
          <p className="text-xs text-muted-foreground">
            آخر تحديث: {kpis.generatedAt.toLocaleTimeString('ar-EG')}
          </p>
        )}
      </div>
    </PageTransition>
  );
}
