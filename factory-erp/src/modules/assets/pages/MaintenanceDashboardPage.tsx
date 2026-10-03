import { Link, useNavigate } from 'react-router-dom';
import { useMaintenanceMetrics } from '../hooks/useMaintenance';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { useAuthStore } from '../../../stores/authStore';
import { fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

// C15 — every numeric/date render in this module goes through the shared
// Arabic-locale formatter, so a figure can never print Latin digits here and
// Arabic-Indic in `DepreciationSchedulePage` (or vice versa). The earlier
// module-local copies called `toLocaleString()` with no locale argument, so
// they followed the browser default.
const arNumber = (value: number) => fmtNum(value);

// Build a pre-filtered list URL: the list pages read `?search=` (space-separated
// tokens, OR-matched) into their search state — navigation/display only. The
// identity lists are bounded slices of the metrics, so a card whose slice is
// shorter than its count says so on the card rather than linking to a search
// that quietly covers fewer orders than the number beside it.
function searchFor(base: string, tokens: string[]): string {
  const picked = tokens.filter(Boolean);
  if (picked.length === 0) return base;
  return `${base}?search=${encodeURIComponent(picked.join(' '))}`;
}

function sliceHint(shown: number, total: number): string | undefined {
  return total > shown ? `يعرض ${shown} من ${total}` : undefined;
}

function formatScheduledDate(ts: unknown): string {
  try {
    const d =
      ts != null && typeof (ts as { toDate?: () => Date }).toDate === 'function'
        ? (ts as { toDate: () => Date }).toDate()
        : new Date(ts as string | number | Date);
    return fmtDateShort(d);
  } catch {
    return '—';
  }
}

export default function MaintenanceDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: metrics, isLoading, error, refetch } = useMaintenanceMetrics();
  const canWrite = hasPermission('assets:write');

  const downAssets = metrics?.downAssets ?? [];
  const openItems = metrics?.openWorkOrderItems ?? [];
  const overdueItems = metrics?.overdueWorkOrderItems ?? [];
  const overdueIds = new Set(overdueItems.map((w) => w.id));
  const openNonOverdue = openItems.filter((w) => !overdueIds.has(w.id));

  const cards = metrics
    ? [
        { label: 'أصول نشطة', value: metrics.activeAssets, color: 'text-emerald-700 dark:text-emerald-400', hint: `من إجمالي ${metrics.totalAssets}` },
        { label: 'أصول قيد الصيانة', value: metrics.assetsInMaintenance, color: 'text-amber-700 dark:text-amber-400', hint: `من إجمالي ${metrics.totalAssets}` },
        { label: 'أصول متوقفة', value: metrics.assetsDown, color: 'text-red-600 dark:text-red-400', hint: `من إجمالي ${metrics.totalAssets}`, to: searchFor('/assets/list', downAssets.map((a) => a.assetTag)) },
        {
          label: 'أوامر عمل مفتوحة', value: metrics.openWorkOrders, color: 'text-blue-600 dark:text-blue-400',
          hint: [
            `منها ${metrics.overdueWorkOrders} متأخرة`,
            sliceHint(openItems.length, metrics.openWorkOrders),
          ].filter(Boolean).join(' · '),
          to: searchFor('/assets/work-orders', openItems.map((w) => w.workOrderNumber)),
        },
        {
          label: 'أوامر عمل متأخرة', value: metrics.overdueWorkOrders, color: 'text-red-600 dark:text-red-400',
          hint: sliceHint(overdueItems.length, metrics.overdueWorkOrders),
          to: searchFor('/assets/work-orders', overdueItems.map((w) => w.workOrderNumber)),
        },
        { label: 'التوفر', value: `${metrics.availability}%`, color: 'text-emerald-700 dark:text-emerald-400', hint: `ساعات توقف مسجلة ${metrics.downtimeHours}h خلال ${metrics.costPeriod}` },
        { label: 'متوسط الزمن بين الأعطال (MTBF)', value: `${metrics.mtbf}h`, color: 'text-blue-600 dark:text-blue-400', hint: metrics.mtbfSampleSize > 0 ? `من ${metrics.mtbfSampleSize} فترة بين الأعطال` : 'لا توجد أعطال متكررة كافية' },
        { label: 'متوسط زمن الإصلاح (MTTR)', value: `${metrics.mttr}h`, color: 'text-amber-700 dark:text-amber-400' },
        { label: 'نسبة الوقاية', value: `${metrics.preventiveRatio}%`, color: 'text-purple-600 dark:text-purple-400' },
        // Period per MaintenanceMetrics docs ("total maintenance cost this month"); currency + period now come with the payload.
        { label: 'التكلفة الشهرية', value: `${arNumber(metrics.monthlyCost)} ${metrics.costCurrency}`, color: 'text-slate-600 dark:text-slate-400', hint: `هذا الشهر (${metrics.costPeriod})` },
      ]
    : [];

  return (
    <EntityPageLayout
      title="لوحة الصيانة"
      description="إدارة الأصول وتتبع الصيانة"
      actions={
        canWrite && (
          /* B29: three buttons ≈ 210px in `PageHeader`'s action slot. The shared
             header wraps its own slot, but the row this page builds INSIDE that
             slot did not, so the pair could still overflow a 272px content box
             (see the audit's G1). */
          <div className="flex flex-wrap gap-2">
            <button onClick={() => navigate('/assets/list')} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">الأصول</button>
            <button onClick={() => navigate('/assets/work-orders')} className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent">أوامر العمل</button>
            <button onClick={() => navigate('/assets/spare-parts')} className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent">قطع الغيار</button>
          </div>
        )
      }
    >
      <div className="space-y-6">
        {isLoading ? (
          <LoadingState />
        ) : error ? (
          <div role="alert" className="flex flex-col items-center justify-center rounded-lg border bg-card py-16 text-center">
            <h3 className="text-lg font-medium">خطأ في تحميل مؤشرات الصيانة</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {toUserMessage(error, { fallback: 'تعذّر تحميل لوحة الصيانة.' })}
            </p>
            <button
              onClick={() => { void refetch(); }}
              className="mt-4 inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              حاول مرة أخرى
            </button>
          </div>
        ) : !metrics ? (
          <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">لا توجد مؤشرات صيانة لعرضها.</p>
        ) : (
          <>
            /* Grid rhythm: 10 cards. `sm:grid-cols-3` left a single orphan card
               on the fourth row (3+3+3+1) — the lopsided grid the sweep calls
               out. 2 and 5 both divide 10 evenly, so the orphan disappears at
               every breakpoint without adding a card. */
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {cards.map((card) =>
                'to' in card && card.to ? (
                  <button key={card.label} onClick={() => navigate(card.to as string)} className="rounded-lg border bg-card p-4 text-start text-card-foreground shadow-sm transition-colors hover:bg-accent/50" title="عرض القائمة المصفاة">
                    <p className="text-sm text-muted-foreground">{card.label}</p>
                    <p className={`mt-1 text-2xl font-bold ${card.color}`}>{card.value}</p>
                    {'hint' in card && card.hint && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{card.hint}</p>
                    )}
                  </button>
                ) : (
                  <div key={card.label} className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
                    <p className="text-sm text-muted-foreground">{card.label}</p>
                    <p className={`mt-1 text-2xl font-bold ${card.color}`}>{card.value}</p>
                    {'hint' in card && card.hint && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{card.hint}</p>
                    )}
                  </div>
                ),
              )}
            </div>

            {/* KPI Row */}
            {metrics && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
                  <h4 className="text-sm font-medium text-muted-foreground">متوسط الزمن بين الأعطال (MTBF)</h4>
                  <p className="mt-2 text-3xl font-bold text-blue-600 dark:text-blue-400">{metrics.mtbf} ساعة</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    متوسط الفارق الزمني بين الأعطال التصحيحية المتتالية لنفس الأصل
                    {metrics.mtbfSampleSize > 0 ? ` (${metrics.mtbfSampleSize} فترة)` : ' — لا توجد فترات كافية بعد'}
                  </p>
                </div>
                <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
                  <h4 className="text-sm font-medium text-muted-foreground">متوسط زمن الإصلاح (MTTR)</h4>
                  <p className="mt-2 text-3xl font-bold text-amber-700 dark:text-amber-400">{metrics.mttr} ساعة</p>
                  <p className="mt-1 text-xs text-muted-foreground">متوسط ساعات التوقف المسجلة لأوامر العمل التصحيحية خلال {metrics.costPeriod}</p>
                </div>
                <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
                  <h4 className="text-sm font-medium text-muted-foreground">توفر الأصول</h4>
                  <p className="mt-2 text-3xl font-bold text-emerald-700 dark:text-emerald-400">{metrics.availability}%</p>
                  <p className="mt-1 text-xs text-muted-foreground">ساعات التوقف المسجلة ({metrics.downtimeHours}) مطروحة من ساعات الأسطول القابل للتشغيل خلال {metrics.costPeriod}</p>
                </div>
              </div>
            )}

            {/* Detail lists: which assets are down, which work orders are open/overdue */}
            {metrics && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
                  <h4 className="text-lg font-semibold">
                    الأصول المتوقفة ({downAssets.length}
                    {metrics.assetsDown > downAssets.length ? ` من ${metrics.assetsDown}` : ''})
                  </h4>
                  {downAssets.length > 0 ? (
                    <ul className="mt-3 space-y-2">
                      {downAssets.map((a) => (
                        <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                          <span className="truncate" title={a.name}>{a.name}</span>
                          <Link
                            to={`/assets/list?search=${encodeURIComponent(a.assetTag)}`}
                            className="shrink-0 font-medium text-primary hover:underline"
                            title={`عرض ${a.assetTag} في سجل الأصول`}
                          >
                            {a.assetTag}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-sm text-muted-foreground">لا توجد أصول متوقفة.</p>
                  )}
                </div>
                <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
                  <h4 className="text-lg font-semibold">
                    أوامر العمل المتأخرة ({overdueItems.length}
                    {metrics.overdueWorkOrders > overdueItems.length ? ` من ${metrics.overdueWorkOrders}` : ''})
                  </h4>
                  {overdueItems.length > 0 ? (
                    <ul className="mt-3 space-y-2">
                      {overdueItems.map((w) => (
                        <li key={w.id} className="text-sm">
                          <Link
                            to={`/assets/work-orders?search=${encodeURIComponent(w.workOrderNumber)}`}
                            className="font-medium text-primary hover:underline"
                            title={`عرض ${w.workOrderNumber} في أوامر العمل`}
                          >
                            {w.workOrderNumber}
                          </Link>
                          <span className="block truncate text-muted-foreground" title={w.title}>{w.title}</span>
                          <span className="block text-xs text-muted-foreground">{w.assetName} ({w.assetTag}) · مجدول {formatScheduledDate(w.scheduledDate)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-sm text-muted-foreground">لا توجد أوامر عمل متأخرة.</p>
                  )}
                </div>
                <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
                  <h4 className="text-lg font-semibold">
                    أوامر العمل المفتوحة ({openNonOverdue.length}
                    {metrics.openWorkOrders > openItems.length ? ` من ${metrics.openWorkOrders}` : ''})
                  </h4>
                  {openNonOverdue.length > 0 ? (
                    <ul className="mt-3 space-y-2">
                      {openNonOverdue.map((w) => (
                        <li key={w.id} className="text-sm">
                          <Link
                            to={`/assets/work-orders?search=${encodeURIComponent(w.workOrderNumber)}`}
                            className="font-medium text-primary hover:underline"
                            title={`عرض ${w.workOrderNumber} في أوامر العمل`}
                          >
                            {w.workOrderNumber}
                          </Link>
                          <span className="block truncate text-muted-foreground" title={w.title}>{w.title}</span>
                          <span className="block text-xs text-muted-foreground">{w.assetName} ({w.assetTag}) · {w.status === 'in_progress' ? 'قيد التنفيذ' : 'مجدول'}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-sm text-muted-foreground">لا توجد أوامر عمل مفتوحة غير متأخرة.</p>
                  )}
                </div>
              </div>
            )}

            {/* Quick Links (counts from the loaded metrics only) */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <button onClick={() => navigate('/assets/list')} className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors">
                <h4 className="text-lg font-semibold">سجل الأصول</h4>
                {metrics && <p className="mt-1 text-sm font-medium text-muted-foreground">{metrics.totalAssets} أصل · {metrics.assetsDown} متوقفة</p>}
                <p className="mt-1 text-sm text-muted-foreground">عرض وإدارة جميع معدات ومعدات المصنع.</p>
              </button>
              <button onClick={() => navigate('/assets/work-orders')} className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors">
                <h4 className="text-lg font-semibold">أوامر العمل</h4>
                {metrics && <p className="mt-1 text-sm font-medium text-muted-foreground">{metrics.openWorkOrders} مفتوحة · {metrics.overdueWorkOrders} متأخرة</p>}
                <p className="mt-1 text-sm text-muted-foreground">تتبع مهام الصيانة الوقائية والتصحيحية.</p>
              </button>
              <button onClick={() => navigate('/assets/spare-parts')} className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors">
                <h4 className="text-lg font-semibold">قطع الغيار</h4>
                <p className="mt-1 text-sm text-muted-foreground">إدارة مخزون قطع الغيار وتتبع الاستخدام.</p>
              </button>
            </div>
          </>
        )}
      </div>
    </EntityPageLayout>
  );
}
