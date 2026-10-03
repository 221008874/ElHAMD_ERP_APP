import { beforeEach, describe, expect, it, vi } from 'vitest';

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
  where: () => ({ __op: 'where' }),
  doc: (...parts: string[]) => parts.join('/'),
  collection: (name: string) => name,
  serverTimestamp: () => ({ toDate: () => new Date() }),
  getDocs: async () => ({ docs: [] }),
  getDoc: async () => ({ exists: () => false, id: '', data: () => undefined }),
  query: () => ({}),
  orderBy: () => ({}),
  limit: () => ({}),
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
});