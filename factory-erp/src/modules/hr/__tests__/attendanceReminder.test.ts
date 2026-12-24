import { describe, expect, it } from 'vitest';
import {
  attendanceReminderKey,
  markAttendanceReminderSent,
  pendingAttendanceMessage,
  shouldSendAttendanceReminder,
} from '../attendanceReminder';

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('attendance reminder de-duplication', () => {
  it('keys the marker by day and user', () => {
    expect(attendanceReminderKey('2026-12-20', 'u1')).toBe(
      'factory-erp:attendance-reminder:2026-12-20:u1',
    );
  });

  it('sends once per day per user, then stays quiet', () => {
    const storage = memoryStorage();
    expect(shouldSendAttendanceReminder(storage, '2026-12-20', 'u1')).toBe(true);
    markAttendanceReminderSent(storage, '2026-12-20', 'u1');
    expect(shouldSendAttendanceReminder(storage, '2026-12-20', 'u1')).toBe(false);
    // A new day, or another user, is a new reminder.
    expect(shouldSendAttendanceReminder(storage, '2026-12-21', 'u1')).toBe(true);
    expect(shouldSendAttendanceReminder(storage, '2026-12-20', 'u2')).toBe(true);
  });

  it('never claims to de-duplicate when storage is unavailable', () => {
    expect(shouldSendAttendanceReminder(null, '2026-12-20', 'u1')).toBe(false);
    expect(() => markAttendanceReminderSent(null, '2026-12-20', 'u1')).not.toThrow();
  });

  it('survives a storage that throws (private mode / quota)', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(shouldSendAttendanceReminder(broken, '2026-12-20', 'u1')).toBe(false);
    expect(() => markAttendanceReminderSent(broken, '2026-12-20', 'u1')).not.toThrow();
  });
});

describe('pendingAttendanceMessage', () => {
  it('is empty without pending days', () => {
    expect(pendingAttendanceMessage([])).toBe('');
  });

  it('names a single day', () => {
    const message = pendingAttendanceMessage(['2026-12-20']);
    expect(message).toContain('2026-12-20');
    expect(message).toContain('يوم العمل');
  });

  it('summarises a span, de-duplicated and sorted', () => {
    const message = pendingAttendanceMessage([
      '2026-12-22',
      '2026-12-20',
      '2026-12-20',
      '2026-12-21',
    ]);
    expect(message).toContain('3 أيام عمل');
    expect(message).toContain('من 2026-12-20 إلى 2026-12-22');
  });
});
