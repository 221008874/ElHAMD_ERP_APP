import { makeEntityHooks } from './useEntityData';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { attendanceService } from '../services/AttendanceService';
import { employeesService } from '../services/EmployeesService';
import { dateFromKey, dateKey } from '../types/firebase/attendance';
import type { AttendanceEntryInput, EmployeeAttendance } from '../types/firebase/attendance';
import type { Employee } from '../types/firebase/employees';

// `fullName`, not `name`: an employee document has no `name` field, and
// `makeEntityHooks` defaults both the search range and the sort to the search
// field. Defaulting to `name` would build an unservable query and the page
// would render empty (the same failure documented in `useEntityData`).
export const {
  useList: useEmployeeList,
  useById: useEmployee,
  useCreate: useCreateEmployee,
  useUpdate: useUpdateEmployee,
  useDelete: useDeleteEmployee,
} = makeEntityHooks<Employee>(employeesService, 'employees', 'fullName');

/** Everyone who can legitimately appear on a day sheet. */
export function usePayrollEligibleEmployees() {
  return useQuery({
    queryKey: ['employees', 'payroll-eligible'],
    queryFn: () => employeesService.listPayrollEligible(),
    staleTime: 5 * 60 * 1000,
  });
}

/** The records already filed for one calendar day. */
export function useAttendanceForDate(dateKey: string) {
  return useQuery({
    queryKey: ['attendance', 'date', dateKey],
    queryFn: () => attendanceService.listForDate(dateFromKey(dateKey)),
    enabled: !!dateKey,
  });
}

/**
 * Working days with no attendance saved, for the page's warning panel.
 *
 * Keyed by today so a tab left open across midnight re-scans on its next
 * render/refetch instead of serving yesterday's answer forever.
 */
export function usePendingAttendanceDays() {
  const today = dateKey(new Date());
  return useQuery({
    queryKey: ['attendance', 'pending', today],
    queryFn: () => attendanceService.listPendingWorkingDays(),
    staleTime: 60 * 1000,
  });
}

export function useRecordAttendanceDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      date: Date;
      entries: AttendanceEntryInput[];
      userId: string;
      userEmail: string;
    }) => attendanceService.recordDay(input.date, input.entries, input.userId, input.userEmail),
    onSuccess: (_result, variables) => {
      qc.invalidateQueries({ queryKey: ['attendance', 'date', dateKey(variables.date)] });
      qc.invalidateQueries({ queryKey: ['attendance', 'pending'] });
      qc.invalidateQueries({ queryKey: ['attendance'] });
    },
  });
}

export type { EmployeeAttendance };