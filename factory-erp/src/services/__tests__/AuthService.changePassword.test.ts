import { vi, describe, it, expect, beforeEach } from 'vitest';

let mockCurrentUser: { uid: string; email: string; getIdTokenResult: ReturnType<typeof vi.fn> } | null = null;

const mockReauthenticateWithCredential = vi.fn();
const mockUpdatePassword = vi.fn();
const mockGetById = vi.fn();
const mockUpdate = vi.fn();

vi.mock('firebase/auth', () => ({
  signInWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(() => vi.fn()),
  sendPasswordResetEmail: vi.fn(),
  EmailAuthProvider: { credential: vi.fn(() => ({ providerId: 'password' })) },
  reauthenticateWithCredential: (...args: any[]) => mockReauthenticateWithCredential(...args),
  updatePassword: (...args: any[]) => mockUpdatePassword(...args),
}));

vi.mock('../../lib/firebase', () => ({
  auth: {
    get currentUser() {
      return mockCurrentUser;
    },
  },
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    getById = (...args: any[]) => mockGetById(...args);
    update = (...args: any[]) => mockUpdate(...args);
  },
}));

vi.mock('../../constants/collections', () => ({
  COLLECTIONS: { USERS: 'users' },
}));

const { authService } = await import('../AuthService');

describe('AuthService.changePassword', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentUser = { uid: 'user-1', email: 'user@test.com', getIdTokenResult: vi.fn() };
  });

  it('should succeed with valid credentials', async () => {
    mockReauthenticateWithCredential.mockResolvedValue(undefined);
    mockUpdatePassword.mockResolvedValue(undefined);

    await expect(authService.changePassword('correct-password', 'new-password-123')).resolves.toBeUndefined();
    expect(mockReauthenticateWithCredential).toHaveBeenCalledTimes(1);
    expect(mockUpdatePassword).toHaveBeenCalledTimes(1);
  });

  it('should throw friendly message for wrong current password', async () => {
    mockReauthenticateWithCredential.mockRejectedValue({ code: 'auth/wrong-password' });

    await expect(authService.changePassword('wrong', 'new-password-123')).rejects.toThrow(
      'Current password is incorrect.',
    );
  });

  it('should throw friendly message for weak new password', async () => {
    mockReauthenticateWithCredential.mockResolvedValue(undefined);
    mockUpdatePassword.mockRejectedValue({ code: 'auth/weak-password' });

    await expect(authService.changePassword('correct', 'short')).rejects.toThrow(
      'New password is too weak. Minimum 8 characters required.',
    );
  });

  it('should throw friendly message for requires-recent-login', async () => {
    mockReauthenticateWithCredential.mockRejectedValue({ code: 'auth/requires-recent-login' });

    await expect(authService.changePassword('correct', 'new-password-123')).rejects.toThrow(
      'Please log out and log in again before changing your password.',
    );
  });

  it('should throw when user is not authenticated', async () => {
    mockCurrentUser = null;

    await expect(authService.changePassword('any', 'new-password-123')).rejects.toThrow(
      'You must be logged in to change your password.',
    );
  });

  it('should throw generic message for unknown errors', async () => {
    mockReauthenticateWithCredential.mockRejectedValue({ code: 'auth/network-request-failed' });

    await expect(authService.changePassword('correct', 'new-password-123')).rejects.toThrow(
      'Unable to change password. Please try again.',
    );
  });

  it('should throw friendly message for too-many-requests', async () => {
    mockReauthenticateWithCredential.mockRejectedValue({ code: 'auth/too-many-requests' });

    await expect(authService.changePassword('correct', 'new-password-123')).rejects.toThrow(
      'Too many attempts. Please try again later.',
    );
  });
});

describe('AuthService.updateProfile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentUser = { uid: 'user-1', email: 'user@test.com', getIdTokenResult: vi.fn() };
  });

  it('should succeed with valid data', async () => {
    mockGetById.mockResolvedValue({ id: 'user-1', displayName: 'Old Name' });

    await expect(authService.updateProfile({ displayName: 'New Name', phone: '+123' })).resolves.toBeUndefined();
    expect(mockGetById).toHaveBeenCalledWith('user-1');
    expect(mockUpdate).toHaveBeenCalledWith('user-1', { displayName: 'New Name', phone: '+123' });
  });

  it('should throw when user is not authenticated', async () => {
    mockCurrentUser = null;

    await expect(authService.updateProfile({ displayName: 'New Name' })).rejects.toThrow(
      'You must be logged in to update your profile.',
    );
  });

  it('should throw when user document not found', async () => {
    mockGetById.mockResolvedValue(null);

    await expect(authService.updateProfile({ displayName: 'New Name' })).rejects.toThrow(
      'User profile not found.',
    );
  });
});
