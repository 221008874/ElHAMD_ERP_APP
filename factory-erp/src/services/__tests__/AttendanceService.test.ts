import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

// `vi.hoisted` because every `vi.mock` factory below is hoisted above the
// top-level `const`s and would otherwise hit a TDZ error at import time.
const { requirePermission, employeesGetById } = vi.hoisted(() => ({
  requirePermission: vi.fn(async () => undefined),
  employeesGetById: vi.fn(async (id: string) => ({
    id,
    fullName: `موظف ${id}`,
    isActive: true,
    status: 'active',
    salary: { basic: 4000 },
  }) as unknown),
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission,
    requireAllPermissions: vi.fn(async () => undefined),
    invalidateCache: vi.fn(),
  },
}));

vi.mock('../EmployeesService', () => ({
  employeesService: { getById: (...args: unknown[]) => employeesGetById(...(args as [string])) },
}));

const written: Array<{ id: string; data: Record<string, unknown> }> = [];
let transactionRuns = 0;
let batchRuns = 0;

/** Rows per `date` key, for the existence probes of the pending-day scan. */
const { docsByDate } = vi.hoisted(() => ({
  docsByDate: {} as Record<string, unknown[]>,
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: async (options: {
    operation: (ctx: unknown) => Promise<unknown>;
    audit?: { metadata?: (result: unknown) => Record<string, unknown> };
  }) => {
    transactionRuns += 1;
    const existing = new Map<string, Record<string, unknown>>();
    const ctx = {
      userId: 'tester',
      userEmail: 'tester@e.com',
      docRef: (...parts: string[]) => parts.join('/'),
      get: async (ref: string) => ({
        exists: () => existing.has(ref),
        id: ref,
        data: () => existing.get(ref),
      }),
      set: (ref: string, data: Record<string, unknown>) => existing.set(ref, data),
      update: () => undefined,
      addAuditEntry: () => undefined,
    };
    const result = await options.operation(ctx);
    options.audit?.metadata?.(result);
    return result;
  },
  runBusinessBatch: async (options: {
    operation: (ctx: unknown) => Promise<unknown>;
    audit?: { metadata?: (result: unknown) => Record<string, unknown> };
  }) => {
    batchRuns += 1;
    const ctx = {
      userId: 'tester',
      userEmail: 'tester@e.com',
      docRef: (...parts: string[]) => parts.join('/'),
      set: (ref: string, data: Record<string, unknown>) => written.push({ id: ref, data }),
      update: () => undefined,
      delete: () => undefined,
      addAuditEntry: () => undefined,
    };
    const result = await options.operation(ctx);
    options.audit?.metadata?.(result);
    return result;
  },
}));

vi.mock('firebase/firestore', () => ({
  where: (field: string, op: string, value: unknown) => ({ field, op, value }),
  doc: (...parts: string[]) => parts.join('/'),
  collection: (name: string) => name,
  serverTimestamp: () => ({ toDate: () => new Date() }),
  getDocs: async (constraints: unknown) => {
    const parts = Array.isArray(constraints) ? constraints : [];
    const equality = parts.find(
      (part): part is { field: string; op: string; value: unknown } =>
        typeof part === 'object' && part !== null && (part as { field?: string }).field === 'date'
          && (part as { op?: string }).op === '==',
    );
    const rows = equality ? docsByDate[String(equality.value)] ?? [] : [];
    const limited = parts.some((part) => typeof part === 'object' && part !== null && '__limit' in part)
      ? rows.slice(0, 1)
      : rows;
    return {
      docs: limited.map((data, index) => {
        const row = data as { id?: string; employeeId?: string; date?: string };
        return {
          // Real attendance documents carry the deterministic employee-day id.
          id: row.id ?? `${row.employeeId ?? 'row'}_${row.date ?? index}`,
          data: () => data,
        };
      }),
    };
  },
  getDoc: async () => ({ exists: () => false, id: '', data: () => undefined }),
  query: (...parts: unknown[]) => parts,
  orderBy: () => ({ __orderBy: true }),
  limit: (count: number) => ({ __limit: count }),
  Timestamp: class {
    constructor(private readonly d: Date) {}
    toDate() { return this.d; }
  },
}));

import { attendanceService } from '../AttendanceService';
import { COLLECTIONS } from '../../constants/collections';
import {
  attendanceDocId,
  dateFromKey,
  dateKey,
  isPaidDay,
  isWorkingDay,
} from '../../types/firebase/attendance';

describe('attendance identifiers', () => {
  it('builds one deterministic id per employee-day', () => {
    expect(attendanceDocId('EMP-0001', new Date(2026, 0, 15))).toBe('EMP-0001_2026-01-15');
  });

  // toISOString() would file an 18:00 entry under the NEXT day in a +03:00
  // timezone, which is exactly the off-by-one that corrupts a payroll period.
  it('keys the date in local time, not UTC', () => {
    const evening = new Date(2026, 0, 15, 23, 30);
    expect(dateKey(evening)).toBe('2026-01-15');
  });

  it('pads single-digit months and days', () => {
    expect(dateKey(new Date(2026, 8, 5))).toBe('2026-09-05');
  });

  it('round-trips a key back to local midnight', () => {
    const parsed = dateFromKey('2026-01-15');
    expect(parsed.getFullYear()).toBe(2026);
    expect(parsed.getMonth()).toBe(0);
    expect(parsed.getDate()).toBe(15);
    expect(dateKey(parsed)).toBe('2026-01-15');
  });
});

describe('isPaidDay', () => {
  it('treats leave and holiday as paid days and only absence as unpaid', () => {
    expect(isPaidDay('present')).toBe(true);
    expect(isPaidDay('leave')).toBe(true);
    expect(isPaidDay('holiday')).toBe(true);
    expect(isPaidDay('absent')).toBe(false);
  });
});

describe('AttendanceService.recordAttendance', () => {
  beforeEach(() => {
    requirePermission.mockClear();
    employeesGetById.mockClear();
    transactionRuns = 0;
  });

  it('requires hr:write', async () => {
    requirePermission.mockRejectedValueOnce(new Error('Missing permission'));
    await expect(
      attendanceService.recordAttendance(new Date(2026, 0, 15), { employeeId: 'EMP-0001', status: 'present' }, 'u', 'u@e.com'),
    ).rejects.toThrow('Missing permission');
    expect(requirePermission).toHaveBeenCalledWith('hr:write');
    expect(transactionRuns).toBe(0);
  });

  it('rejects an unknown status', async () => {
    await expect(
      attendanceService.recordAttendance(new Date(2026, 0, 15), { employeeId: 'EMP-0001', status: 'sick' as never }, 'u', 'u@e.com'),
    ).rejects.toThrow('حالة الحضور غير صالحة');
  });

  it('rejects worked hours outside 0-24', async () => {
    await expect(
      attendanceService.recordAttendance(
        new Date(2026, 0, 15),
        { employeeId: 'EMP-0001', status: 'present', workedHours: 30 },
        'u',
        'u@e.com',
      ),
    ).rejects.toThrow('ساعات العمل');
  });

  it('refuses attendance for an employee who is not on the payroll', async () => {
    employeesGetById.mockResolvedValueOnce({
      id: 'EMP-0001',
      fullName: 'منتهي الخدمة',
      isActive: true,
      status: 'terminated',
      salary: { basic: 1000 },
    } as unknown);
    await expect(
      attendanceService.recordAttendance(new Date(2026, 0, 15), { employeeId: 'EMP-0001', status: 'absent' }, 'u', 'u@e.com'),
    ).rejects.toThrow('غير على رأس العمل');
  });

  it('refuses attendance for a missing employee', async () => {
    employeesGetById.mockResolvedValueOnce(null as unknown);
    await expect(
      attendanceService.recordAttendance(new Date(2026, 0, 15), { employeeId: 'ghost', status: 'present' }, 'u', 'u@e.com'),
    ).rejects.toThrow('الموظف غير موجود');
  });

  it('refuses to file attendance for a future day', async () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    await expect(attendanceService.assertNotFuture(tomorrow)).rejects.toThrow('لا يمكن تسجيل الحضور ليوم قادم');
  });
});

describe('AttendanceService.recordDay', () => {
  beforeEach(() => {
    requirePermission.mockClear();
    employeesGetById.mockClear();
    written.length = 0;
    batchRuns = 0;
    for (const key of Object.keys(docsByDate)) delete docsByDate[key];
  });

  it('writes one record per employee and reports the count', async () => {
    const result = await attendanceService.recordDay(
      new Date(2026, 0, 15),
      [
        { employeeId: 'EMP-0001', status: 'present' },
        { employeeId: 'EMP-0002', status: 'absent' },
      ],
      'u',
      'u@e.com',
    );
    expect(result.written).toBe(2);
    expect(result.corrected).toBe(0);
    expect(written).toHaveLength(2);
    // The doc id is the deterministic employee-day key, so a day can never hold
    // two conflicting records for the same employee.
    expect(written.map((row) => row.id)).toContain(
      `${COLLECTIONS.EMPLOYEE_ATTENDANCE}/EMP-0001_2026-01-15`,
    );
  });

  it('writes the date key on the document so a day query never parses the id', async () => {
    await attendanceService.recordDay(
      new Date(2026, 0, 15),
      [{ employeeId: 'EMP-0001', status: 'leave' }],
      'u',
      'u@e.com',
    );
    expect(written[0]?.data.date).toBe('2026-01-15');
    expect(written[0]?.data.status).toBe('leave');
  });

  it('collapses duplicate rows for the same employee to a single record', async () => {
    const result = await attendanceService.recordDay(
      new Date(2026, 0, 15),
      [
        { employeeId: 'EMP-0001', status: 'present' },
        { employeeId: 'EMP-0001', status: 'absent' },
      ],
      'u',
      'u@e.com',
    );
    expect(result.written).toBe(1);
    expect(written).toHaveLength(1);
  });

  it('refuses an empty sheet instead of writing a no-op audit trail', async () => {
    await expect(
      attendanceService.recordDay(new Date(2026, 0, 15), [], 'u', 'u@e.com'),
    ).rejects.toThrow('لا توجد سجلات حضور للحفظ');
    expect(batchRuns).toBe(0);
  });

  // The 1000-expression commit budget is why recordDay chunks instead of using
  // one transaction. 45 employees = 3 commits at CHUNK_SIZE 20.
  it('chunks a large sheet into several atomic commits, not one transaction', async () => {
    const entries = Array.from({ length: 45 }, (_, index) => ({
      employeeId: `EMP-${String(index).padStart(4, '0')}`,
      status: 'present' as const,
    }));
    const result = await attendanceService.recordDay(new Date(2026, 0, 15), entries, 'u', 'u@e.com');
    expect(result.written).toBe(45);
    expect(batchRuns).toBe(3);
    expect(written).toHaveLength(45);
  });

  // `firestore.rules` validates `notes` as an optional STRING: a present null is
  // refused, and the whole batch dies with "Missing or insufficient permissions".
  it('omits an empty note instead of writing null', async () => {
    await attendanceService.recordDay(
      new Date(2026, 0, 15),
      [{ employeeId: 'EMP-0001', status: 'present' }],
      'u',
      'u@e.com',
    );
    expect(written[0]?.data).not.toHaveProperty('notes');
  });

  it('keeps a provided note', async () => {
    await attendanceService.recordDay(
      new Date(2026, 0, 15),
      [{ employeeId: 'EMP-0001', status: 'leave', notes: 'إجازة سنوية' }],
      'u',
      'u@e.com',
    );
    expect(written[0]?.data.notes).toBe('إجازة سنوية');
  });

  // A `set` replaces the document, and the update rule requires createdAt and
  // createdBy to equal the stored values. Re-stamping them denied every re-save.
  it('preserves createdAt/createdBy when correcting an existing day', async () => {
    docsByDate['2026-01-15'] = [
      { employeeId: 'EMP-0001', date: '2026-01-15', createdAt: 'CREATED-AT', createdBy: 'first-user' },
    ];
    const result = await attendanceService.recordDay(
      new Date(2026, 0, 15),
      [{ employeeId: 'EMP-0001', status: 'absent' }],
      'u',
      'u@e.com',
    );
    expect(result.corrected).toBe(1);
    expect(written[0]?.data).toMatchObject({
      createdAt: 'CREATED-AT',
      createdBy: 'first-user',
      corrected: true,
      status: 'absent',
    });
  });
});

describe('isWorkingDay', () => {
  it('treats Sunday–Thursday as working days and Friday/Saturday as the weekend', () => {
    // 2026-01-04 is a Sunday.
    const week = [4, 5, 6, 7, 8, 9, 10].map((day) => new Date(2026, 0, day));
    expect(week.map(isWorkingDay)).toEqual([true, true, true, true, true, false, false]);
  });
});

describe('AttendanceService pending days', () => {
  // Thursday 2026-01-15. Fixed so the assertions do not depend on the machine clock.
  const TODAY = new Date(2026, 0, 15, 10);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(TODAY);
    for (const key of Object.keys(docsByDate)) delete docsByDate[key];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('detects a saved day from its records', async () => {
    docsByDate['2026-01-05'] = [
      { date: '2026-01-05', status: 'present' },
      { date: '2026-01-05', status: 'absent' },
    ];
    await expect(attendanceService.hasRecordsForDate(new Date(2026, 0, 5))).resolves.toBe(true);
    await expect(attendanceService.hasRecordsForDate(new Date(2026, 0, 6))).resolves.toBe(false);
  });

  it('lists only unsaved working days, oldest first', async () => {
    // Sun 2026-01-04 .. Thu 2026-01-08: five working days; Monday is saved.
    docsByDate['2026-01-05'] = [{ date: '2026-01-05', status: 'present' }];
    const pending = await attendanceService.listPendingWorkingDays({
      from: new Date(2026, 0, 4),
      to: new Date(2026, 0, 8),
    });
    expect(pending).toEqual(['2026-01-04', '2026-01-06', '2026-01-07', '2026-01-08']);
  });

  it('skips Friday and Saturday', async () => {
    const pending = await attendanceService.listPendingWorkingDays({
      from: new Date(2026, 0, 8), // Thursday
      to: new Date(2026, 0, 11), // Sunday
    });
    // Fri 9 and Sat 10 are the weekend; Thu 8 and Sun 11 are working days.
    expect(pending).toEqual(['2026-01-08', '2026-01-11']);
  });

  it('never reports today or the future as pending', async () => {
    const pending = await attendanceService.listPendingWorkingDays({
      from: new Date(2026, 0, 14),
      to: new Date(2026, 0, 20),
    });
    // Clamped to yesterday (Wed 14) even though `to` is in the future.
    expect(pending).toEqual(['2026-01-14']);
  });

  it('scans one payroll month by default', async () => {
    // Yesterday is Wed 2026-01-14; 31 days back is Mon 2025-12-15.
    const pending = await attendanceService.listPendingWorkingDays();
    expect(pending[0]).toBe('2025-12-15');
    expect(pending[pending.length - 1]).toBe('2026-01-14');
    // 31 calendar days contain 23 working days (Sun–Thu).
    expect(pending).toHaveLength(23);
  });

  it('returns nothing for an inverted range', async () => {
    await expect(attendanceService.listPendingWorkingDays({
      from: new Date(2026, 0, 8),
      to: new Date(2026, 0, 4),
    })).resolves.toEqual([]);
  });
});