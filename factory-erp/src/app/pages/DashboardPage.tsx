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
   * Explicit 1–2 character mark (audit D14). `label.charAt(0)` was the previous
   * source: every one of these labels is Arabic, so every one of them begins
   * with "ا" and all 11 module cards rendered an identical glyph. The map is
   * keyed by route so it is stable regardless of translation.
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
const KPI_DOMAIN_LABELS: Record<string, string> = {  inventory: 'المخزون',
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
 *
 * Every domain is skipped in both cases, so without this flag the page said
 * "حسابك لا يملك دوراً صالحاً" about what was really an expired token or a
 * dropped connection — sending the user to fix a permissions problem they may
 * not have, and away from the retry that would actually have fixed it.
 */
const AUTH_UNAVAILABLE_MESSAGE =
  'تعذّر التحقق من صلاحياتك مؤقتاً. تحقق من الاتصال ثم أعد المحاولة.';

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

  const kpiCards = kpis
    ? [
        ...(kpis.inventory
          ? [
              { label: 'إجمالي المنتجات', value: kpis.inventory.totalProducts, color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950' },
                { label: 'عناصر المخزون', value: fmtNum(kpis.inventory.totalItems), color: 'text-emerald-700 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950' },
              { label: 'مخزون منخفض', value: kpis.inventory.lowStockCount, color: 'text-amber-700 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950', alert: kpis.inventory.lowStockCount > 0 },
              // `negativeStockCount` is `null` when the count query failed, which
              // is not the same as zero. Rendering `null` here would print "null"
              // and, via `> 0`, raise no alert — so an em dash is used and the
              // alert is suppressed rather than invented.
              {
                label: 'مخزون سالب',
                value: kpis.inventory.negativeStockCount ?? '—',
                color: 'text-red-600 dark:text-red-400',
                bg: 'bg-red-50 dark:bg-red-950',
                alert: (kpis.inventory.negativeStockCount ?? 0) > 0,
                title: kpis.inventory.negativeStockCount === null ? 'تعذّر حساب المخزون السالب' : undefined,
              },
            ]
          : []),
        ...(kpis.production
          ? [
              { label: 'أوامر الإنتاج قيد التنفيذ', value: kpis.production.processingOrders, color: 'text-purple-600 dark:text-purple-400', bg: 'bg-purple-50 dark:bg-purple-950' },
              { label: 'أوامر إنتاج معلقة', value: kpis.production.pendingOrders, color: 'text-amber-700 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950' },
            ]
          : []),
        ...(kpis.procurement
          ? [
              { label: 'طلبات شراء مفتوحة', value: kpis.procurement.openRequisitions, color: 'text-cyan-600 dark:text-cyan-400', bg: 'bg-cyan-50 dark:bg-cyan-950' },
            ]
          : []),
        ...(kpis.quality
          ? [
              { label: 'تقارير عدم مطابقة مفتوحة', value: kpis.quality.openNcrs, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950', alert: kpis.quality.openNcrs > 0 },
              { label: 'إجراءات تصحيحية متأخرة', value: kpis.quality.overdueCapas, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950', alert: kpis.quality.overdueCapas > 0 },
            ]
          : []),
        ...(kpis.maintenance
          ? [
              { label: 'أوامر صيانة متأخرة', value: kpis.maintenance.overdueWorkOrders, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950', alert: kpis.maintenance.overdueWorkOrders > 0 },
              { label: 'معدل التوفر', value: kpis.maintenance.availability > 0 ? `${kpis.maintenance.availability}%` : '--', color: 'text-emerald-700 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950' },
            ]
          : []),
        ...(kpis.mrp
          ? [
              { label: 'عناصر مخططة (MRP)', value: kpis.mrp.pendingPlannedOrders, color: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-950' },
            ]
          : []),
      ]
    : [];

  const skippedDomainLabels = (kpis?.skippedDomains ?? [])
    .map((d) => KPI_DOMAIN_LABELS[d] ?? d)
    .join('، ');

  // Every domain is skipped when the account has no usable role at all, not
  // merely when it lacks a few read permissions. Saying "some indicators are
  // hidden" in that case sends an operator to fix a permissions configuration
  // when the real cause is a missing role document — which is exactly what
  // happened after the 2026-09-28 incident, where users saw this message while
  // the `roles` collection held a single orphaned document.
  const allDomainsSkipped = ALL_KPI_DOMAINS.every((d) => (kpis?.skippedDomains ?? []).includes(d));

  // `skippedDomains` lists EVERY domain when the auth context could not be
  // resolved at all, which is indistinguishable from "you have no permissions".
  // In that case the permissions verdict is unknown, so it must not be asserted.
  const authUnavailable = kpis?.authUnavailable ?? false;

  const visibleModules = MODULE_LINKS.filter((m) => !m.permission || hasPermission(m.permission as never));

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="dashboard-header rounded-lg p-4 sm:p-6">
          {/* `text-2xl sm:text-3xl` (audit D16): a 30px heading left ~11px of
              slack on each side of a 288px content column at 320px. */}
          <h1 className="text-2xl font-bold sm:text-3xl">لوحة التحكم</h1>
          <p className="mt-1 text-muted-foreground">
            مرحباً بعودتك، {user?.displayName ?? 'المستخدم'}
          </p>
        </div>

        {isLoading ? (
          <DashboardSkeleton />
        ) : (
          <>
            {/* `sm:` not `md:` on the KPI grid below. Every sibling dashboard
                keys its grid off the `sm` breakpoint (Inventory, Quality,
                Procurement, Sales, Production, MRP, Maintenance); this page
                alone used `md`, so across 640-767px the home dashboard showed a
                single column while every other dashboard showed two to four,
                and card widths changed by up to 4x as the window crossed `sm`. */}
            {kpiCards.length > 0 ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {kpiCards.map((card) => (
                  <div
                    key={card.label}
                    title={'title' in card ? card.title : undefined}
                    className={`rounded-xl border bg-card p-5 shadow-sm transition-all hover:shadow-md hover:-translate-y-0.5 ${card.alert ? 'border-destructive/30 bg-destructive/5' : ''}`}
                  >
                    <p className="text-sm font-medium text-muted-foreground">{card.label}</p>
                    {/* No `tracking-tight`: this KPI value renders an Arabic
                        numeral run (`ar-EG` digits) inside a 3xl heading, and
                        negative tracking degrades the joins. `tabular-nums`
                        aligns the figures across cards instead. */}
                    <p className={`mt-2 text-3xl font-bold tabular-nums ${card.color}`}>
                      {card.value}
                    </p>
                  </div>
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

            {/* Suppressed entirely when the auth check itself failed: every domain
                is "skipped" in that case, so this box would print a list of all
                seven modules against a permissions explanation that is not
                supported by anything the server actually said. */}
            {!authUnavailable && skippedDomainLabels && (
              <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
                {allDomainsSkipped
                  ? 'تعذّر عرض أي مؤشر لأن حسابك لا يملك دوراً صالحاً. راجع مدير النظام لإعادة تعيين صلاحياتك.'
                  : `بعض المؤشرات مخفية لأن حسابك لا يملك صلاحية قراءة الوحدات: ${skippedDomainLabels}.`}
              </p>
            )}

            <div>
              <h2 className="mb-4 text-lg font-semibold">الوحدات</h2>
              {visibleModules.length > 0 ? (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleModules.map((mod) => (
                    <button
                      key={mod.to}
                      onClick={() => navigate(mod.to)}
                      className="group flex items-start gap-4 rounded-xl border bg-card p-5 text-start shadow-sm transition-all hover:border-primary/50 hover:shadow-md hover:-translate-y-0.5"
                    >
                      <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${mod.color} text-white shadow-md transition-transform group-hover:scale-110`}>
                        <span className="text-sm font-bold" aria-hidden="true">{mod.mark}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold transition-colors group-hover:text-primary" title={mod.label}>{mod.label}</p>
                        {/* `line-clamp-2` + `title` (audit D15): `text-xs
                            leading-relaxed` in a ~132px column produced 6–8 line
                            cards of wildly unequal height. */}
                        <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground" title={mod.description}>
                          {mod.description}
                        </p>
                      </div>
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
