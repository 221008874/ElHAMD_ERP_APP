import { describe, it, expect } from 'vitest';
import { profileSchema, changePasswordSchema } from '../schemas';

describe('profileSchema', () => {
  it('should accept valid profile data', () => {
    const result = profileSchema.safeParse({ displayName: 'John Doe', phone: '' });
    expect(result.success).toBe(true);
  });

  it('should accept profile with phone number', () => {
    const result = profileSchema.safeParse({ displayName: 'John Doe', phone: '+1234567890' });
    expect(result.success).toBe(true);
  });

  it('should reject name less than 2 characters', () => {
    const result = profileSchema.safeParse({ displayName: 'J', phone: '' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe('Name must be at least 2 characters');
    }
  });

  it('should reject empty name', () => {
    const result = profileSchema.safeParse({ displayName: '', phone: '' });
    expect(result.success).toBe(false);
  });
});

describe('changePasswordSchema', () => {
  it('should accept valid password data', () => {
    const result = changePasswordSchema.safeParse({
      currentPassword: 'oldpass123',
      newPassword: 'newpassword123',
      confirmPassword: 'newpassword123',
    });
    expect(result.success).toBe(true);
  });

  it('should reject when passwords do not match', () => {
    const result = changePasswordSchema.safeParse({
      currentPassword: 'oldpass123',
      newPassword: 'newpassword123',
      confirmPassword: 'different456',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const confirmIssue = result.error.issues.find((i) => i.path[0] === 'confirmPassword');
      expect(confirmIssue?.message).toBe('Passwords do not match');
    }
  });

  it('should reject new password shorter than 8 characters', () => {
    const result = changePasswordSchema.safeParse({
      currentPassword: 'oldpass123',
      newPassword: 'short',
      confirmPassword: 'short',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe('New password must be at least 8 characters');
    }
  });

  it('should reject empty current password', () => {
    const result = changePasswordSchema.safeParse({
      currentPassword: '',
      newPassword: 'newpassword123',
      confirmPassword: 'newpassword123',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe('Current password is required');
    }
  });

  it('should reject empty confirm password', () => {
    const result = changePasswordSchema.safeParse({
      currentPassword: 'oldpass123',
      newPassword: 'newpassword123',
      confirmPassword: '',
    });
    expect(result.success).toBe(false);
  });
});
