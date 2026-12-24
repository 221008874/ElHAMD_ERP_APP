import type { ServiceAccount } from 'firebase-admin/app';
import type { Firestore } from 'firebase-admin/firestore';

/**
 * The Admin SDK Firestore handle for handlers that run WITHOUT an
 * authenticated caller (the public document verification endpoint).
 *
 * Authenticated endpoints get the app initialized as a side effect of
 * `verifyAuth`; a public one has no such step, so it must initialize from
 * `FIREBASE_SERVICE_ACCOUNT` itself. `getApps()` keeps it idempotent per
 * instance and `initializeApp` is only called once.
 */
export async function adminDb(): Promise<Firestore> {
  const { getApps, initializeApp, cert } = await import('firebase-admin/app');
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT not configured');
    initializeApp({ credential: cert(JSON.parse(raw) as ServiceAccount) });
  }
  const { getFirestore } = await import('firebase-admin/firestore');
  return getFirestore();
}
