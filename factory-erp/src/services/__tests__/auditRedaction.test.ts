import { describe, it, expect } from 'vitest';
import {
  AUDIT_REDACTION_PLACEHOLDER,
  isRedactedAuditField,
  redactAuditMetadata,
  redactAuditValue,
} from '../auditRedaction';

describe('audit metadata redaction', () => {
  it('strips email, phone, mobile and contact from user audit snapshots', () => {
    const before = {
      id: 'u1',
      email: 'victim@example.com',
      displayName: 'Victim',
      roleId: 'viewer-role',
      phone: '01000000000',
      mobile: '01111111111',
      contact: { email: 'other@example.com', phone: '01222222222' },
      isActive: true,
    };

    const redacted = redactAuditMetadata({ before, after: { ...before, roleId: 'admin' } }, 'users') as {
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    };

    expect(redacted.before).toEqual({
      id: 'u1',
      email: AUDIT_REDACTION_PLACEHOLDER,
      displayName: 'Victim',
      roleId: 'viewer-role',
      phone: AUDIT_REDACTION_PLACEHOLDER,
      mobile: AUDIT_REDACTION_PLACEHOLDER,
      contact: AUDIT_REDACTION_PLACEHOLDER,
      isActive: true,
    });
    expect(redacted.after.roleId).toBe('admin');
    expect(JSON.stringify(redacted)).not.toContain('victim@example.com');
    expect(JSON.stringify(redacted)).not.toContain('01000000000');
    expect(JSON.stringify(redacted)).not.toContain('01111111111');
  });

  it('keeps the diff meaningful: only the PII value is masked, the field is kept', () => {
    const redacted = redactAuditValue(
      { displayName: 'A', email: 'a@b.com' },
      'users',
    ) as Record<string, unknown>;

    expect('email' in redacted).toBe(true);
    expect(redacted.displayName).toBe('A');
    expect(redacted.email).toBe(AUDIT_REDACTION_PLACEHOLDER);
  });

  it('does not redact the same field names for other collections', () => {
    const redacted = redactAuditValue(
      { email: 'buyer@example.com', phone: '01000000000' },
      'suppliers',
    ) as Record<string, unknown>;

    expect(redacted).toEqual({ email: 'buyer@example.com', phone: '01000000000' });
  });

  it('redacts credentials globally regardless of collection', () => {
    for (const collection of ['users', 'suppliers', 'products']) {
      const redacted = redactAuditValue(
        { email: 'a@b.com', password: 'hunter2', idToken: 'abc' },
        collection,
      ) as Record<string, unknown>;
      expect(redacted.password).toBe(AUDIT_REDACTION_PLACEHOLDER);
      expect(redacted.idToken).toBe(AUDIT_REDACTION_PLACEHOLDER);
    }
  });

  it('recurses into nested structures and lists', () => {
    const redacted = redactAuditMetadata(
      { changes: [{ email: 'x@y.com', keep: 1 }], nested: { deep: { phone: '010', keep: 2 } } },
      'users',
    ) as Record<string, unknown>;

    expect(redacted).toEqual({
      changes: [{ email: AUDIT_REDACTION_PLACEHOLDER, keep: 1 }],
      nested: { deep: { phone: AUDIT_REDACTION_PLACEHOLDER, keep: 2 } },
    });
  });

  it('passes through opaque values (timestamps, dates) untouched', () => {
    const ts = { seconds: 1, nanoseconds: 2, toDate: () => new Date(0) };
    const date = new Date('2026-01-01T00:00:00.000Z');
    const redacted = redactAuditValue({ ts, date, at: null }, 'users') as Record<string, unknown>;

    expect(redacted.ts).toBe(ts);
    expect(redacted.date).toBe(date);
    expect(redacted.at).toBeNull();
  });

  it('is a no-op for non-object payloads', () => {
    expect(redactAuditMetadata(null, 'users')).toBeNull();
    expect(redactAuditMetadata(undefined, 'users')).toBeUndefined();
    expect(redactAuditMetadata(7, 'users')).toBe(7);
  });

  it('does not mutate the input snapshot', () => {
    const before = { email: 'a@b.com', roleId: 'viewer-role' };
    redactAuditMetadata({ before }, 'users');
    expect(before.email).toBe('a@b.com');
  });

  it('exposes the field classification used by the redaction', () => {
    expect(isRedactedAuditField('email', 'users')).toBe(true);
    expect(isRedactedAuditField('mobile', 'users')).toBe(true);
    expect(isRedactedAuditField('email', 'suppliers')).toBe(false);
    expect(isRedactedAuditField('password')).toBe(true);
  });
});
