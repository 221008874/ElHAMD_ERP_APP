import { vi, describe, it, expect, beforeEach } from 'vitest';

const getByFirebaseUid = vi.hoisted(() => vi.fn());
const currentUser = vi.hoisted(() => ({ value: null as { uid: string; displayName?: string | null; email?: string | null } | null }));

vi.mock('../UsersService', () => ({
  usersService: { getByFirebaseUid },
}));

vi.mock('firebase/auth', () => ({
  getAuth: () => ({ currentUser: currentUser.value }),
}));

const { resolveActorLabel } = await import('../actorIdentity');

describe('resolveActorLabel', () => {
  beforeEach(() => {
    getByFirebaseUid.mockReset();
    currentUser.value = null;
  });

  it('prefers the users document displayName', async () => {
    getByFirebaseUid.mockResolvedValue({ id: 'u1', displayName: 'Elhamd Owner' });
    currentUser.value = { uid: 'u1', displayName: 'Auth Name', email: 'a@b.c' };
    await expect(resolveActorLabel('u1')).resolves.toBe('Elhamd Owner');
  });

  it('falls back to the auth displayName when the user doc has none', async () => {
    getByFirebaseUid.mockResolvedValue({ id: 'u1', displayName: '   ' });
    currentUser.value = { uid: 'u1', displayName: 'Auth Name', email: 'a@b.c' };
    await expect(resolveActorLabel('u1')).resolves.toBe('Auth Name');
  });

  it('falls back to the email when there is no display name anywhere', async () => {
    getByFirebaseUid.mockResolvedValue(null);
    currentUser.value = { uid: 'u1', displayName: null, email: 'owner@elhamd.com' };
    await expect(resolveActorLabel('u1')).resolves.toBe('owner@elhamd.com');
  });

  it('falls back to the uid when the user document is unreadable', async () => {
    getByFirebaseUid.mockRejectedValue(new Error('offline'));
    currentUser.value = null;
    await expect(resolveActorLabel('u1')).resolves.toBe('u1');
  });

  it('falls back to the uid when the user document is simply absent', async () => {
    getByFirebaseUid.mockResolvedValue(null);
    currentUser.value = null;
    await expect(resolveActorLabel('u1')).resolves.toBe('u1');
  });

  it('never returns an empty label for a known uid', async () => {
    getByFirebaseUid.mockResolvedValue(null);
    currentUser.value = { uid: 'u1', displayName: '', email: '' };
    await expect(resolveActorLabel('u1')).resolves.toBe('u1');
  });

  it('never borrows the auth profile of a different signed-in user', async () => {
    // The auth session belongs to somebody else (impersonation, a second tab
    // left signed in): its displayName must not be attributed to this uid.
    getByFirebaseUid.mockResolvedValue(null);
    currentUser.value = { uid: 'u9', displayName: 'Other Session', email: 'o@x.y' };
    await expect(resolveActorLabel('u1')).resolves.toBe('u1');
  });

  it('returns an empty string for a blank uid instead of a placeholder', async () => {
    await expect(resolveActorLabel('')).resolves.toBe('');
    await expect(resolveActorLabel('   ')).resolves.toBe('');
    expect(getByFirebaseUid).not.toHaveBeenCalled();
  });

  it('looks the user up by firebaseUid, never by document id', async () => {
    getByFirebaseUid.mockResolvedValue({ id: 'doc-id-differs', displayName: 'Name' });
    await resolveActorLabel('firebase-uid-1');
    expect(getByFirebaseUid).toHaveBeenCalledWith('firebase-uid-1');
  });
});
