import { useMemo, useState, useCallback } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  type ColumnDef,
} from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { SelectField } from '../../../components/forms/SelectField';
import { useToast } from '../../../components/feedback/toast/Toast';
import {
  useAttendanceForDate,
  usePayrollEligibleEmployees,
  useRecordAttendanceDay,
} from '../../../hooks/useEmployees';
import { dateFromKey, dateKey, type AttendanceStatus } from '../../../types/firebase/attendance';
import type { Employee } from '../../../types/firebase/employees';
import { toUserMessage } from '../../../lib/errorMessages';

const STATUS_LABEL: Record<AttendanceStatus, string> = {
  present: 'حاضر',
  absent: 'غائب',
  leave: 'إجازة',
  holiday: 'عطلة',
};

const STATUS_OPTIONS = (Object.entries(STATUS_LABEL) as Array<[AttendanceStatus, string]>).map(
  ([value, label]) => ({ value, label }),
);

/** Status for a row nobody has touched and no record exists for yet. */
const DEFAULT_STATUS: AttendanceStatus = 'present';

type SheetRow = { employee: Employee; recorded?: AttendanceStatus };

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

  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('hr:write');
  const { toast } = useToast();

  const { data: employees, isLoading: loadingEmployees } = usePayrollEligibleEmployees();
  const { data: recorded, isLoading: loadingRecorded } = useAttendanceForDate(day);
  const recordDay = useRecordAttendanceDay();

  const recordedByEmployee = useMemo(() => {
    const map = new Map<string, AttendanceStatus>();
    for (const row of recorded ?? []) map.set(row.employeeId, row.status);
    return map;
  }, [recorded]);

  const statusFor = useCallback(
    (employeeId: string): AttendanceStatus =>
      draft[employeeId] ?? recordedByEmployee.get(employeeId) ?? DEFAULT_STATUS,
    [draft, recordedByEmployee],
  );

  const setStatus = useCallback((employeeId: string, value: string) => {
    setDraft((current) => ({ ...current, [employeeId]: value as AttendanceStatus }));
  }, []);

  const data = useMemo<SheetRow[]>(
    () => (employees ?? []).map((employee) => ({
      employee,
      recorded: recordedByEmployee.get(employee.id),
    })),
    [employees, recordedByEmployee],
  );

  const handleSave = useCallback(async () => {
    const entries = data.map((row) => ({
      employeeId: row.employee.id,
      status: statusFor(row.employee.id),
    }));
    try {
      const result = await recordDay.mutateAsync({
        date: dateFromKey(day),
        entries,
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      setDraft({});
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
  }, [data, statusFor, recordDay, day, user, toast]);

  const columns = useMemo<ColumnDef<SheetRow>[]>(() => [
    {
      id: 'fullName',
      header: 'الموظف',
      cell: ({ row }) => <span className="font-medium">{row.original.employee.fullName}</span>,
    },
    {
      id: 'department',
      header: 'القسم',
      cell: ({ row }) => row.original.employee.department ?? '-',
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
        />
      ),
    },
    {
      id: 'recorded',
      header: 'مسجَّل',
      cell: ({ row }) =>
        row.original.recorded ? <StatusBadge status={row.original.recorded} /> : <span className="text-muted-foreground">-</span>,
    },
  ], [canWrite, statusFor, setStatus]);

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

  return (
    <PageTemplate<SheetRow>
      title="الحضور والانصراف"
      description="تسجيل حضور الموظفين يومياً — سجل مستقل لكل موظف في كل يوم"
      actions={
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs">
            <span>التاريخ</span>
            <input
              type="date"
              max={today}
              value={day}
              onChange={(event) => {
                setDay(event.target.value);
                setDraft({});
              }}
              className="rounded-md border px-2 py-1.5 text-sm"
            />
          </label>
          {canWrite && (
            <button
              type="button"
              onClick={handleSave}
              disabled={recordDay.isPending || data.length === 0}
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {recordDay.isPending ? 'جارٍ الحفظ...' : 'حفظ حضور اليوم'}
            </button>
          )}
        </div>
      }
      createLabel="إضافة"
      dialogTitle="غير مستخدم"
      canCreate={false}
      createOpen={false}
      onOpenChange={() => undefined}
      createChildren={null}
      searchValue=""
      onSearchChange={() => undefined}
      table={table}
      isLoading={loadingEmployees || loadingRecorded}
      error={null}
      onRefresh={() => undefined}
      pageIndex={0}
      pageCount={1}
      pageSize={Math.max(data.length, 1)}
      onPageChange={() => undefined}
      extra={
        <div className="flex flex-wrap gap-4 text-sm">
          <span>حاضر: {counts.present}</span>
          <span>غائب: {counts.absent}</span>
          <span>إجازة: {counts.leave}</span>
          <span>عطلة: {counts.holiday}</span>
        </div>
      }
    />
  );
}