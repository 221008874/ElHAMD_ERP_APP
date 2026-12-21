import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockSendPasswordResetEmail = vi.fn();

vi.mock('firebase/auth', () => ({
  sendPasswordResetEmail: (...args: unknown[]) => mockSendPasswordResetEmail(...args),
  signInWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(() => vi.fn()),
}));

vi.mock('../../lib/firebase', () => ({
  auth: {},
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    createWithId = vi.fn();
    getById = vi.fn();
  },
}));

vi.mock('../../constants/collections', () => ({
  COLLECTIONS: { USERS: 'users' },
}));

const { authService } = await import('../AuthService');

describe('AuthService.sendPasswordReset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should send reset email for valid email', async () => {
    mockSendPasswordResetEmail.mockResolvedValue(undefined);

    await expect(authService.sendPasswordReset('user@example.com')).resolves.toBeUndefined();
    expect(mockSendPasswordResetEmail).toHaveBeenCalledWith({}, 'user@example.com');
  });

  it('should not reveal whether email exists (user-not-found)', async () => {
    mockSendPasswordResetEmail.mockRejectedValue({ code: 'auth/user-not-found' });

    await expect(authService.sendPasswordReset('missing@example.com')).resolves.toBeUndefined();
  });

  it('should not reveal whether email exists (invalid-credential)', async () => {
    mockSendPasswordResetEmail.mockRejectedValue({ code: 'auth/invalid-credential' });

    await expect(authService.sendPasswordReset('bad@example.com')).resolves.toBeUndefined();
  });

  it('should throw friendly message for invalid email format', async () => {
    await expect(authService.sendPasswordReset('not-an-email')).rejects.toThrow(
      'Please enter a valid email address.',
    );
    expect(mockSendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it('should throw friendly message for too-many-requests', async () => {
    mockSendPasswordResetEmail.mockRejectedValue({ code: 'auth/too-many-requests' });

    await expect(authService.sendPasswordReset('user@example.com')).rejects.toThrow(
      'Too many requests. Please try again later.',
    );
  });

  it('should throw generic message for unknown Firebase errors', async () => {
    mockSendPasswordResetEmail.mockRejectedValue({ code: 'auth/network-request-failed' });

    await expect(authService.sendPasswordReset('user@example.com')).rejects.toThrow(
      'Unable to send password reset email. Please try again.',
    );
  });

  it('should throw generic message for non-Firebase errors', async () => {
    mockSendPasswordResetEmail.mockRejectedValue(new Error('Something went wrong'));

    await expect(authService.sendPasswordReset('user@example.com')).rejects.toThrow(
      'Unable to send password reset email. Please try again.',
    );
  });

  it('should reject empty email', async () => {
    await expect(authService.sendPasswordReset('')).rejects.toThrow(
      'Please enter a valid email address.',
    );
  });
});
