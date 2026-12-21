import { getAuth } from 'firebase/auth';
import { usersService } from './UsersService';

export async function resolveActorLabel(userId: string): Promise<string> {
  const uid = (userId ?? '').trim();
  if (!uid) return '';

  const user = await usersService.getByFirebaseUid(uid).catch(() => null);
  const name = (user?.displayName ?? '').trim();
  if (name) return name;

  const authUser = (() => {
    try {
      return getAuth().currentUser as { uid: string; displayName?: string | null; email?: string | null } | null;
    } catch {
      return null;
    }
  })();
  if (authUser?.uid === uid) {
    const name = (authUser.displayName ?? '').trim();
    if (name) return name;
    const email = (authUser.email ?? '').trim();
    if (email) return email;
  }

  return uid;
}
