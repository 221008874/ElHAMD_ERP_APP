import { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  flexRender,
  type ColumnDef,
} from '@tanstack/react-table';
import { AlertTriangle, CalendarDays, CheckCircle2, Lock, RefreshCw, Save, Users } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { SelectField } from '../../../components/forms/SelectField';
import { DocumentExportMenu } from '../../../components/feedback/DocumentExportMenu';
import { useToast } from '../../../components/feedback/toast/Toast';
import {
  useAttendanceForDate,
  usePayrollEligibleEmployees,
  usePendingAttendanceDays,
  useRecordAttendanceDay,
} from '../../../hooks/useEmployees';
import { attendanceService } from '../../../services/AttendanceService';
import { notifyUsers } from '../../../services/NotificationFanout';
import { dateFromKey, dateKey, type AttendanceStatus, type EmployeeAttendance } from '../../../types/firebase/attendance';
import type { Employee } from '../../../types/firebase/employees';
import { toUserMessage } from '../../../lib/errorMessages';
import { fmtDateLong } from '../../../lib/arLocale';
import { cn } from '../../../lib/utils';
import {
  ATTENDANCE_STATUS_LABEL as STATUS_LABEL,
  buildAttendanceRegisterReport,
} from '../hrReports';
import {
  markAttendanceReminderSent,
  pendingAttendanceMessage,
  shouldSendAttendanceReminder,
} from '../attendanceReminder';

const STATUS_OPTIONS = (Object.entries(STATUS_LABEL) as Array<[AttendanceStatus, string]>).map(
  ([value, label]) => ({ value, label }),
);

/** Status for a row nobody has touched and no record exists for yet. */
const DEFAULT_STATUS: AttendanceStatus = 'present';

/* ── Warm status pill tones ─────────────────────────────────────────────────
 * `StatusBadge` keeps the canonical Arabic label (status is never conveyed by
 * colour alone); these classes only re-tone it into the warm palette.
 */
const ATTENDANCE_STATUS_PILL: Record<string, string> = {
  present: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  absent: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  leave: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  holiday: 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
};

/* ── Warm control classes ─────────────────────────────────────────────────── */
const headerPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-60 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const headerButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';
const dateControl =
  'min-h-[44px] rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-mono text-warm-mono-sm text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';
const tableHeadCell =
  'whitespace-nowrap px-gutter-md py-3 text-start align-middle font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
const tableCell = 'px-gutter-md py-2.5 align-middle';
const warmTrigger =
  'border-light-outline-variant bg-light-surface text-light-on-surface focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus-visible:ring-dark-primary';

type SheetRow = { employee: Employee; recorded?: EmployeeAttendance };

const MAX_HOURS = 24;

/** Hours are typed as text so the field can be empty; parsed only on save. */
function parseHours(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0 || value > MAX_HOURS) return null;
  return value;
}

/**
 * Day sheet: one row per payroll-eligible employee, each with its own status for
 * the chosen day.
 *
 * The data model is one employee-day record, as chosen — but a factory records a
 * whole shift at once, so the UI is a sheet rather than one dialog per employee.
 * Every row remains an independent record, and re-saving a day CORRECTS the rows
 * already filed (the service upserts on a deterministic id) instead of
 * duplicating them.
 */
export default function AttendancePage() {
  const today = useMemo(() => dateKey(new Date()), []);
  const [day, setDay] = useState(today);
  const [draft, setDraft] = useState<Record<string, AttendanceStatus>>({});
  const [hoursDraft, setHoursDraft] = useState<Record<string, string>>({});

  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('hr:write');
  // Mirrors the server's fanout capability: hr:write (a broadcast capability)
  // or settings:write (the admin capability). A read-only user cannot notify.
  const canNotify = canWrite || hasPermission('settings:write');
  const canExport =
    hasPermission('documents:read') ||
    (hasPermission('reports:read') && hasPermission('reports:export'));
  const { toast } = useToast();

  const { data: employees, isLoading: loadingEmployees, error: employeesError, refetch: refetchEmployees } = usePayrollEligibleEmployees();
  const { data: recorded, isLoading: loadingRecorded, error: recordedError, refetch: refetchRecorded } = useAttendanceForDate(day);
  const { data: pendingData } = usePendingAttendanceDays();
  const pendingDays = useMemo(() => pendingData ?? [], [pendingData]);
  const recordDay = useRecordAttendanceDay();

  /** Switch the sheet's day and drop drafts that belonged to the old day. */
  const selectDay = useCallback((key: string) => {
    setDay(key);
    setDraft({});
    setHoursDraft({});
  }, []);

  const recordedByEmployee = useMemo(() => {
    const map = new Map<string, EmployeeAttendance>();
    for (const row of recorded ?? []) map.set(row.employeeId, row);
    return map;
  }, [recorded]);

  const statusFor = useCallback(
    (employeeId: string): AttendanceStatus =>
      draft[employeeId] ?? recordedByEmployee.get(employeeId)?.status ?? DEFAULT_STATUS,
    [draft, recordedByEmployee],
  );

  const setStatus = useCallback((employeeId: string, value: string) => {
    setDraft((current) => ({ ...current, [employeeId]: value as AttendanceStatus }));
  }, []);

  /** Overtime goes into the payroll formula, so it is entered per employee-day. */
  const overtimeFor = useCallback(
    (employeeId: string): string => {
      if (hoursDraft[employeeId] !== undefined) return hoursDraft[employeeId]!;
      const stored = recordedByEmployee.get(employeeId)?.overtimeHours;
      return typeof stored === 'number' && stored > 0 ? String(stored) : '';
    },
    [hoursDraft, recordedByEmployee],
  );

  const setOvertime = useCallback((employeeId: string, value: string) => {
    setHoursDraft((current) => ({ ...current, [employeeId]: value }));
  }, []);

  const data = useMemo<SheetRow[]>(
    () => (employees ?? []).map((employee) => ({
      employee,
      recorded: recordedByEmployee.get(employee.id),
    })),
    [employees, recordedByEmployee],
  );

  const handleSave = useCallback(async () => {
    const entries = data.map((row) => {
      const overtimeHours = parseHours(overtimeFor(row.employee.id));
      return {
        employeeId: row.employee.id,
        status: statusFor(row.employee.id),
        ...(overtimeHours !== null && overtimeHours > 0 ? { overtimeHours } : {}),
      };
    });
    const invalid = data.find((row) => parseHours(overtimeFor(row.employee.id)) === null);
    if (invalid) {
      toast({
        type: 'error',
        title: 'خطأ',
        description: `ساعات العمل الإضافي غير صالحة للموظف "${invalid.employee.fullName}" — يجب أن تكون بين 0 و ${MAX_HOURS}.`,
      });
      return;
    }
    try {
      const result = await recordDay.mutateAsync({
        date: dateFromKey(day),
        entries,
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      setDraft({});
      setHoursDraft({});
      toast({
        type: 'success',
        title: 'تم الحفظ',
        description:
          `تم تسجيل حضور ${result.written} موظفاً ليوم ${day}` +
          (result.corrected > 0 ? ` (منها ${result.corrected} سجل مُصحَّح)` : ''),
      });
    } catch (e) {
      toast({
        type: 'error',
        title: 'خطأ',
        description: toUserMessage(e, { fallback: 'فشل حفظ الحضور.' }),
      });
    }
  }, [data, statusFor, overtimeFor, recordDay, day, user, toast]);

  /* ── Missing-day warnings ────────────────────────────────────────────────
   * A day with no records is not an error, so nothing throws and no query
   * fails: it is a silent gap that quietly corrupts payroll. It therefore has
   * to be announced (banner + toast + bell notification), not inferred.
   */
  const dayUnsaved = recorded !== undefined && recorded.length === 0;
  const reminderStorage = typeof window === 'undefined' ? null : window.localStorage;

  // Bell notification, at most once per day per user per browser.
  useEffect(() => {
    if (!user || !canNotify || pendingDays.length === 0) return;
    if (!shouldSendAttendanceReminder(reminderStorage, today, user.id)) return;
    markAttendanceReminderSent(reminderStorage, today, user.id);
    void notifyUsers({
      permissions: ['hr:write'],
      excludeUserIds: [user.id],
      title: 'تنبيه: أيام حضور غير مسجَّلة',
      message: pendingAttendanceMessage(pendingDays),
      type: 'warning',
      link: '/hr/attendance',
    });
  }, [canNotify, pendingDays, reminderStorage, today, user]);

  // Inline warning, once per distinct pending set per mount.
  const toastedPendingRef = useRef('');
  useEffect(() => {
    if (pendingDays.length === 0) return;
    const signature = pendingDays.join(',');
    if (toastedPendingRef.current === signature) return;
    toastedPendingRef.current = signature;
    toast({
      type: 'warning',
      title: 'أيام حضور غير مسجَّلة',
      description: pendingAttendanceMessage(pendingDays),
    });
  }, [pendingDays, toast]);

  /**
   * Export the register for the selected month up to the selected day.
   * Resolved at export time: the range may hold weeks of records, and reading
   * them during render would export a stale snapshot.
   */
  const getExportData = useCallback(async () => {
    const selected = dateFromKey(day);
    const from = new Date(selected.getFullYear(), selected.getMonth(), 1);
    const records = await attendanceService.listForRange(from, selected);
    const employeesById = new Map((employees ?? []).map((employee) => [employee.id, employee]));
    return buildAttendanceRegisterReport({
      records,
      employeesById,
      from: dateKey(from),
      to: day,
    });
  }, [day, employees]);

  const columns = useMemo<ColumnDef<SheetRow>[]>(() => [
    {
      id: 'fullName',
      header: 'الموظف',
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-warm-label text-warm-label-md">{row.original.employee.fullName}</span>
          <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {row.original.employee.code}
          </bdi>
        </div>
      ),
    },
    {
      id: 'department',
      header: 'القسم',
      cell: ({ row }) => (
        <span className="font-warm-body text-warm-body-sm">{row.original.employee.department ?? '—'}</span>
      ),
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => (
        <SelectField
          ariaLabel={`حضور ${row.original.employee.fullName}`}
          options={STATUS_OPTIONS}
          value={statusFor(row.original.employee.id)}
          onChange={(event) => setStatus(row.original.employee.id, event.target.value)}
          disabled={!canWrite}
          className="min-w-[140px]"
          triggerClassName={cn(warmTrigger, 'min-h-[44px]')}
        />
      ),
    },
    {
      id: 'overtime',
      header: 'إضافي (ساعات)',
      cell: ({ row }) => (
        <input
          type="number"
          min={0}
          max={MAX_HOURS}
          step="0.5"
          dir="ltr"
          inputMode="decimal"
          value={overtimeFor(row.original.employee.id)}
          onChange={(event) => setOvertime(row.original.employee.id, event.target.value)}
          disabled={!canWrite}
          aria-label={`ساعات العمل الإضافي ${row.original.employee.fullName}`}
          className="min-h-[44px] w-24 rounded-warm border border-light-outline-variant bg-light-surface px-2 font-warm-mono text-warm-mono-sm text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-60 dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
        />
      ),
    },
    {
      id: 'recorded',
      header: 'مسجَّل',
      cell: ({ row }) =>
        row.original.recorded ? (
          <StatusBadge status={row.original.recorded.status} className={ATTENDANCE_STATUS_PILL[row.original.recorded.status] ?? ''} />
        ) : (
          <span className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
        ),
    },
  ], [canWrite, statusFor, setStatus, overtimeFor, setOvertime]);

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const counts = useMemo(() => {
    const totals: Record<AttendanceStatus, number> = { present: 0, absent: 0, leave: 0, holiday: 0 };
    for (const row of data) totals[statusFor(row.employee.id)] += 1;
    return totals;
  }, [data, statusFor]);

  const isLoading = loadingEmployees || loadingRecorded;
  const loadError = employeesError ?? recordedError;
  const rows = table.getRowModel().rows;
  const rowCount = rows.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header + actions */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">الحضور والانصراف</h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تسجيل حضور الموظفين يومياً — سجل مستقل لكل موظف في كل يوم
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-gutter-sm">
          <label className="flex flex-col gap-1">
            <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">التاريخ</span>
            <input
              type="date"
              max={today}
              value={day}
              onChange={(event) => selectDay(event.target.value)}
              className={dateControl}
            />
          </label>
          <DocumentExportMenu
            getData={getExportData}
            canExport={canExport}
            disabledReason="تحتاج صلاحية documents:read أو reports:read + reports:export للتصدير"
          />
          {canWrite && (
            <button
              type="button"
              onClick={handleSave}
              disabled={recordDay.isPending || data.length === 0}
              className={headerPrimary}
            >
              <Save className="h-5 w-5" aria-hidden="true" />
              {recordDay.isPending ? 'جارٍ الحفظ...' : 'حفظ حضور اليوم'}
            </button>
          )}
        </div>
      </header>

      {/* Missed days: working days with nothing saved. Each opens its sheet,
          where every employee defaults to حاضر for review before saving. */}
      {pendingDays.length > 0 && (
        <section
          role="alert"
          aria-live="polite"
          className="flex items-start gap-gutter-md rounded-warm-md border border-light-warning/50 bg-light-warning-container p-gutter-md text-light-on-warning-container dark:border-dark-warning/50 dark:bg-dark-warning-container dark:text-dark-on-warning-container"
        >
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 className="font-warm-headline text-warm-title-md">
              يوجد {pendingDays.length} يوم عمل بدون تسجيل حضور
            </h2>
            <p className="mt-1 font-warm-body text-warm-body-sm">
              افتح كل يوم، راجع حضور الموظفين (القيمة الافتراضية لكل موظف: حاضر) ثم احفظ.
            </p>
            <div className="mt-gutter-sm flex max-h-40 flex-wrap gap-2 overflow-y-auto">
              {pendingDays.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => selectDay(key)}
                  className={cn(
                    headerButton,
                    'min-h-9 border-light-warning/50 bg-light-surface-container-lowest px-3 text-light-on-surface',
                    day === key && 'ring-2 ring-light-warning dark:ring-dark-warning',
                  )}
                >
                  <CalendarDays className="h-4 w-4" aria-hidden="true" />
                  {fmtDateLong(dateFromKey(key))}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* The selected day has no records at all (today, or a day outside the
          pending window). Announced because it is silent otherwise. */}
      {dayUnsaved && !pendingDays.includes(day) && (
        <div
          role="status"
          className="flex items-start gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-warning-container/60 p-gutter-md font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container/60 dark:text-dark-on-warning-container"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-warm-label text-warm-label-lg">
              لم يُسجَّل حضور يوم <bdi dir="ltr" className="font-warm-mono">{day}</bdi> بعد
            </p>
            <p>
              {canWrite
                ? 'القيم الافتراضية (حاضر) معروضة لكل الموظفين — راجعها ثم اضغط «حفظ حضور اليوم».'
                : 'ولا تملك صلاحية الحفظ (hr:write) لتصحيحه.'}
            </p>
          </div>
        </div>
      )}

      {/* Permission / read-only notice */}
      {!canWrite && (
        <div className="flex items-start gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-warning-container/60 p-gutter-md font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container/60 dark:text-dark-on-warning-container">
          <Lock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-warm-label text-warm-label-lg">لا تملك صلاحية حفظ الحضور (hr:write)</p>
            <p>يمكنك العرض فقط — أبلغ مسؤول الموارد البشرية عند الحاجة إلى تسجيل أو تعديل الحضور.</p>
          </div>
        </div>
      )}

      {isLoading ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل كشف الحضور"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-3">
            <div className="h-9 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-12 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
            ))}
          </div>
        </section>
      ) : loadError ? (
        <section
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-section text-center dark:border-dark-error/40 dark:bg-dark-error-container/30"
        >
          <RefreshCw className="h-9 w-9 text-light-error dark:text-dark-error" aria-hidden="true" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-error dark:text-dark-error">تعذّر تحميل كشف الحضور</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(loadError, { fallback: 'تحقق من اتصال الشبكة أو أعد المحاولة.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { refetchEmployees(); refetchRecorded(); }}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
            إعادة المحاولة
          </button>
        </section>
      ) : rowCount === 0 ? (
        <section className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <Users className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="font-warm-headline text-warm-title-lg">لا يوجد موظفون مؤهلون للكشف</h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لا يوجد موظفون على رأس العمل أو في إجازة لتسجيل حضورهم.
          </p>
        </section>
      ) : (
        <section
          aria-label="كشف حضور اليوم"
          className="flex flex-col overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-start" aria-label="كشف حضور اليوم">
              <caption className="sr-only">كشف حضور اليوم</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => (
                      <th key={header.id} scope="col" className={tableHeadCell}>
                        {flexRender(header.column.columnDef.header, header.getContext())}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-warm-body text-warm-body-md dark:divide-dark-outline-variant">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low/50 dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container/50"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className={tableCell}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Live counters + single-page pagination footer */}
          <div className="flex flex-wrap items-center justify-between gap-gutter-md border-t border-light-outline-variant bg-light-surface-container-low/60 px-gutter-md py-3 dark:border-dark-outline-variant dark:bg-dark-surface-container/60">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span>حاضر: <bdi dir="ltr" className="font-warm-mono tabular-nums">{counts.present}</bdi></span>
              <span aria-hidden="true">·</span>
              <span>غائب: <bdi dir="ltr" className="font-warm-mono tabular-nums">{counts.absent}</bdi></span>
              <span aria-hidden="true">·</span>
              <span>إجازة: <bdi dir="ltr" className="font-warm-mono tabular-nums">{counts.leave}</bdi></span>
              <span aria-hidden="true">·</span>
              <span>عطلة: <bdi dir="ltr" className="font-warm-mono tabular-nums">{counts.holiday}</bdi></span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                عرض <bdi dir="ltr" className="font-warm-mono tabular-nums">1–{rowCount}</bdi> من{' '}
                <bdi dir="ltr" className="font-warm-mono tabular-nums">{rowCount}</bdi> موظفين
              </span>
              <div className="flex items-center gap-1">
                <button type="button" disabled className={cn(headerButton, 'min-h-9 px-2.5 opacity-40')}>
                  السابق
                </button>
                <span className="inline-flex min-h-9 w-9 items-center justify-center rounded-warm bg-light-primary font-warm-mono text-warm-mono-sm text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary">
                  1
                </span>
                <button type="button" disabled className={cn(headerButton, 'min-h-9 px-2.5 opacity-40')}>
                  التالي
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Saved-state hint: mirrors the success toast the save action raises. */}
      {canWrite && rowCount > 0 && (
        <p className="flex items-center gap-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          إعادة الحفظ تصحّح السجلات المسجَّلة مسبقاً لنفس اليوم بدلاً من تكرارها.
          {' '}ساعات العمل الإضافي تُستخدم مباشرة في احتساب الرواتب.
          <CalendarDays className="h-4 w-4" aria-hidden="true" />
        </p>
      )}
    </div>
  );
}
