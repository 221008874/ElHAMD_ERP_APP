import { describe, expect, it } from 'vitest';
import { userFormSchema } from './userSchema';

const VALID = {
  email: 'user@example.com',
  password: 'longenough1',
  displayName: 'أحمد',
  roleId: 'role-1',
  phone: '',
};

describe('userFormSchema', () => {
  it('accepts a valid payload, with or without a phone', () => {
    expect(userFormSchema.safeParse(VALID).success).toBe(true);
    expect(userFormSchema.safeParse({ ...VALID, phone: '+20 100 123 4567' }).success).toBe(true);
    expect(userFormSchema.safeParse({ ...VALID, phone: undefined }).success).toBe(true);
  });

  it('accepts an empty password (edit mode has no password field)', () => {
    expect(userFormSchema.safeParse({ ...VALID, password: '' }).success).toBe(true);
  });

  // The limits below are the ones api/users/create.ts enforces. Before they
  // were mirrored, the form accepted the value and the request came back as a
  // generic English server error.
  it('rejects a display name longer than the API limit of 120', () => {
    const result = userFormSchema.safeParse({ ...VALID, displayName: 'ن'.repeat(121) });
    expect(result.success).toBe(false);
  });

  it('rejects a whitespace-only display name', () => {
    expect(userFormSchema.safeParse({ ...VALID, displayName: '   ' }).success).toBe(false);
  });

  it('rejects a phone longer than the API limit of 32', () => {
    const result = userFormSchema.safeParse({ ...VALID, phone: '1'.repeat(33) });
    expect(result.success).toBe(false);
  });

  it('rejects a phone the API would refuse', () => {
    expect(userFormSchema.safeParse({ ...VALID, phone: 'call me maybe' }).success).toBe(false);
  });

  it('still requires an email, a name and a role', () => {
    expect(userFormSchema.safeParse({ ...VALID, email: 'nope' }).success).toBe(false);
    expect(userFormSchema.safeParse({ ...VALID, roleId: '' }).success).toBe(false);
  });
});
