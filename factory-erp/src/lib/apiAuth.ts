import { auth } from './firebase';

export async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!auth.currentUser) {
    throw new Error('Not signed in (401): please sign in again');
  }
  try {
    const token = await auth.currentUser.getIdToken();
    if (!token) {
      throw new Error('Not signed in (401): please sign in again');
    }
    headers['Authorization'] = `Bearer ${token}`;
  } catch (err) {
    if (err instanceof Error && err.message.includes('(401)')) throw err;
    throw new Error('Session expired (401): please sign in again', { cause: err });
  }
  return headers;
}
