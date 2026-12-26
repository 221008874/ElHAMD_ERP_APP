import { useMemo, useState } from 'react';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useCapacityPlan, useWorkCenterList } from '../hooks/useProduction';
import { fmtNum, arDate } from '../../../lib/arLocale';
import type { CapacityPlanningSettings } from '../../../services/CapacityPlanning';

const HOURS_OPTS = { minimumFractionDigits: 2, maximumFractionDigits: 2 };

function toDateInputValue(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function currentMonthRange(): { start: string; end: string } {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  return { start: toDateInputValue(start), end: toDateInputValue(end) };
}

function buildSettings(
  startDate: string,
  endDate: string,
  workingHoursPerDay: number,
  workingDaysPerWeek: number,
  includeCompleted: boolean,
  workCenterIds: string[],
): CapacityPlanningSettings {
  return {
    startDate,
    endDate,
    workingHoursPerDay,
    workingDaysPerWeek,
    includeCompleted,
    workCenterIds,
  };
}

export default function CapacityPlanningPage() {
  const initial = useMemo(() => currentMonthRange(), []);
  const [startDate, setStartDate] = useState(initial.start);
  const [endDate, setEndDate] = useState(initial.end);
  const [workingHoursPerDay, setWorkingHoursPerDay] = useState(8);
  const [workingDaysPerWeek, setWorkingDaysPerWeek] = useState(5);
  const [includeCompleted, setIncludeCompleted] = useState(true);
  const [workCenterIds, setWorkCenterIds] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState<CapacityPlanningSettings | null>(() => (
    buildSettings(initial.start, initial.end, 8, 5, true, [])
  ));

  const { data: workCentersData } = useWorkCenterList({ limit: 500 });
  const { data: plan, isLoading, error, refetch } = useCapacityPlan(submitted);

  const workCenters = useMemo(() => workCentersData?.data ?? [], [workCentersData]);
  const allWorkCentersSelected = workCenterIds.length === 0;
  const toggleWorkCenter = (id: string) => {
    setWorkCenterIds((current) => {
      if (current.includes(id)) return current.filter((value) => value !== id);
      return [...current, id];
    });
  };
  const selectAllWorkCenters = () => setWorkCenterIds([]);

  const handleCalculate = () => {
    setSubmitted(buildSettings(
      startDate,
      endDate,
      workingHoursPerDay,
      workingDaysPerWeek,
      includeCompleted,
      workCenterIds,
    ));
  };

  const overloaded = plan?.overloadedWorkCenterIds ?? [];
  const totalActual = plan?.totalActualHours ?? 0;

  return (
    <EntityPageLayout
      title="تخطيط القدرة والحمل"
      description="مقارنة الحمل المخطط بقدرة مراكز العمل خلال فترة محددة"
    >
      <div className="space-y-6">
        <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">من تاريخ</span>
              <input
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">إلى تاريخ</span>
              <input
                type="date"
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">ساعات عمل يومياً</span>
              <input
                type="number"
                min={1}
                max={24}
                value={workingHoursPerDay}
                onChange={(event) => setWorkingHoursPerDay(Number(event.target.value))}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm tabular-nums"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">أيام العمل أسبوعياً</span>
              <select
                value={workingDaysPerWeek}
                onChange={(event) => setWorkingDaysPerWeek(Number(event.target.value))}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value={5}>الاثنين - الجمعة</option>
                <option value={6}>الاثنين - السبت</option>
                <option value={7}>كل الأيام</option>
              </select>
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={includeCompleted}
                onChange={(event) => setIncludeCompleted(event.target.checked)}
              />
              تضمين الأوامر المكتملة
            </label>
            <button
              type="button"
              onClick={handleCalculate}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              احسب التخطيط
            </button>
          </div>

          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-sm">
              <span className="text-muted-foreground">مراكز العمل</span>
              <button type="button" onClick={selectAllWorkCenters} className="text-xs text-primary hover:underline">
                الكل
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {workCenters.map((workCenter) => {
                const active = allWorkCentersSelected || workCenterIds.includes(workCenter.id);
                return (
                  <button
                    key={workCenter.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleWorkCenter(workCenter.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                      active
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'text-muted-foreground hover:bg-accent'
                    }`}
                  >
                    <bdi dir="ltr">{workCenter.code}</bdi> {workCenter.name}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {plan && plan.ordersTruncated && (
          <div role="alert" className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
            تم قراءة الحد الأعلى لأوامر الإنتاج. قد يكون الحمل أقل من الواقع لأوامر لاحقة.
          </div>
        )}

        {plan && overloaded.length > 0 && (
          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            {overloaded.length} مركز(أو مراكز) يتجاوزان سعته خلال الفترة المختارة.
          </div>
        )}

        {isLoading && !plan ? (
          <LoadingState />
        ) : error ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <span>تعذّر تحميل تخطيط القدرة.</span>
            <button
              type="button"
              onClick={() => void refetch()}
              className="rounded-md border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : plan ? (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
                <p className="text-sm text-muted-foreground">الساعات المطلوبة</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{fmtNum(plan.totalPlannedHours, HOURS_OPTS)}</p>
              </div>
              <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
                <p className="text-sm text-muted-foreground">الساعات المتاحة</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{fmtNum(plan.totalAvailableHours, HOURS_OPTS)}</p>
              </div>
              <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
                <p className="text-sm text-muted-foreground">الاستخدام العام</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{fmtNum(plan.overallUtilizationPercent, { maximumFractionDigits: 1 })}%</p>
              </div>
              <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
                <p className="text-sm text-muted-foreground">مراكز مثقلة</p>
                <p className={`mt-1 text-2xl font-bold tabular-nums ${overloaded.length > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                  {overloaded.length}
                </p>
              </div>
            </div>

            <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-muted-foreground">الملخص بالفترة</h3>
                <p className="text-xs text-muted-foreground">
                  {plan.startDate} - {plan.endDate} · {plan.workingDays} يوم عمل · {plan.workingHoursPerDay} ساعة/يوم
                </p>
              </div>
              {plan.workCenters.length === 0 ? (
                <p className="text-sm text-muted-foreground">لا توجد مراكز عمل.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-sm">
                    <thead>
                      <tr className="border-b">
                        <th scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">المركز</th>
                        <th scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">الحالة</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap text-muted-foreground">المتاحة</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap text-muted-foreground">المطلوبة</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap text-muted-foreground">الفعلية</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap text-muted-foreground">الاستخدام</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap text-muted-foreground">فائض</th>
                        <th scope="col" className="px-3 py-2 text-center font-medium whitespace-nowrap text-muted-foreground">حالة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.workCenters.map((row) => (
                        <tr
                          key={row.workCenter.id}
                          className={`border-b hover:bg-muted/50 ${row.overloaded ? 'bg-destructive/5' : ''}`}
                        >
                          <td className="px-3 py-2">
                            <bdi dir="ltr" className="font-medium">{row.workCenter.code}</bdi>
                            <span className="ms-2 text-muted-foreground">{row.workCenter.name}</span>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap"><StatusBadge status={row.workCenter.status} /></td>
                          <td className="px-3 py-2 text-end tabular-nums whitespace-nowrap">{fmtNum(row.availableHours, HOURS_OPTS)}</td>
                          <td className="px-3 py-2 text-end tabular-nums whitespace-nowrap">{fmtNum(row.plannedHours, HOURS_OPTS)}</td>
                          <td className="px-3 py-2 text-end tabular-nums whitespace-nowrap">
                            {row.actualHours > 0 ? fmtNum(row.actualHours, HOURS_OPTS) : '—'}
                          </td>
                          <td className="px-3 py-2 text-end tabular-nums whitespace-nowrap">{fmtNum(row.utilizationPercent, { maximumFractionDigits: 1 })}%</td>
                          <td className="px-3 py-2 text-end tabular-nums whitespace-nowrap">
                            {row.overloadHours > 0 ? fmtNum(row.overloadHours, HOURS_OPTS) : '—'}
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            {row.overloaded ? (
                              <span className="rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">فائض</span>
                            ) : (
                              <span className="text-xs text-emerald-700 dark:text-emerald-400">متوفر</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <h3 className="mb-3 text-sm font-semibold text-muted-foreground">أوامر الإنتاج في الفترة</h3>
              {plan.orders.length === 0 ? (
                <p className="text-sm text-muted-foreground">لا توجد أوامر إنتاج تتقاطع مع هذه الفترة.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[800px] text-sm">
                    <thead>
                      <tr className="border-b">
                        <th scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">رقم الأمر</th>
                        <th scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">الحالة</th>
                        <th scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">البداية</th>
                        <th scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">النهاية</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap text-muted-foreground">المطلوبة</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap text-muted-foreground">الفعلية</th>
                        <th scope="col" className="px-3 py-2 text-center font-medium whitespace-nowrap text-muted-foreground">المراكز</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.orders.map((entry) => (
                        <tr key={entry.order.id} className="border-b hover:bg-muted/50">
                          <td className="px-3 py-2 font-medium"><bdi dir="ltr">{entry.order.orderNumber}</bdi></td>
                          <td className="px-3 py-2 whitespace-nowrap"><StatusBadge status={entry.order.status} /></td>
                          <td className="px-3 py-2 whitespace-nowrap">{arDate(entry.order.startDate)}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{arDate(entry.order.endDate)}</td>
                          <td className="px-3 py-2 text-end tabular-nums whitespace-nowrap">{fmtNum(entry.plannedHours, HOURS_OPTS)}</td>
                          <td className="px-3 py-2 text-end tabular-nums whitespace-nowrap">
                            {entry.actualHours > 0 ? fmtNum(entry.actualHours, HOURS_OPTS) : '—'}
                          </td>
                          <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap">{entry.byWorkCenter.length}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mt-3 text-xs text-muted-foreground">
                {totalActual > 0
                  ? 'الوقت الفعلي مأخوذ من أزمنة المراحل المسجّلة؛ والوقت المطلوب هو وقت التشغيل المخطط.'
                  : 'لا توجد أزمنة فعلية مسجّلة بعد؛ الوقت المعروض كلها مخطط.'}
                {' '}أمر يتقاطع مع الفترة يُحسب بوقته الكامل، لا بتقسيم يومي.
              </p>
            </div>
          </>
        ) : (
          <LoadingState />
        )}
      </div>
    </EntityPageLayout>
  );
}