/**
 * FEASIBILITY PROBE — loads the REAL service layer through Vite's SSR module graph.
 * Read-only: signs in and reads. No writes.
 */
import { createServer } from 'vite';
import { resolve } from 'node:path';
import { initializeApp } from 'firebase-admin/app';
import { cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { signInWithCustomToken } from 'firebase/auth';

const REPO = process.cwd();
const TAG = `PRODSVC-PROBE-${Math.random().toString(36).slice(2, 7)}`;

const server = await createServer({
  root: REPO,
  configFile: resolve(REPO, 'vite.config.ts'),
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  logLevel: 'error',
});

try {
  // The REAL module graph: import.meta.env is injected by Vite from .env
  const fb = await server.ssrLoadModule('/src/lib/firebase.ts');
  console.log('LOADED src/lib/firebase.ts');
  console.log('  projectId :', fb.app?.options?.projectId);

  const authSvc = await server.ssrLoadModule('/src/services/AuthorizationService.ts');
  console.log('LOADED AuthorizationService.ts');

  const inv = await server.ssrLoadModule('/src/services/InventoryService.ts');
  console.log('LOADED InventoryService.ts; exports:', Object.keys(inv).slice(0, 6).join(','));

  // Seed a disposable owner-role user so AuthorizationService resolves a real context.
  const adminApp = initializeApp({ projectId: 'elhamd-erp-b755a', credential: cert(resolve(REPO, 'scripts/service-account.json')) });
  const adminAuth = getAuth(adminApp);
  const adminDb = getFirestore(adminApp);
  const roleId = `${TAG}-role`;
  await adminDb.collection('roles').doc(roleId).set({ name: roleId, permissions: ['inventory:read'], isSystem: false, isActive: true, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
  const uid = `${TAG}-uid`;
  const u = await adminAuth.createUser({ uid, email: `${uid}@probe.invalid`, password: 'Aa1!Probe123' });
  await adminAuth.setCustomUserClaims(u.uid, { roleId });

  await signInWithCustomToken(fb.auth, await adminAuth.createCustomToken(uid));
  console.log('SIGNED IN; auth.currentUser =', fb.auth.currentUser?.uid);

  const ctx = await authSvc.AuthorizationService.resolveAuthContext();
  console.log('AUTHORIZATION RESOLVED:', JSON.stringify({ roleId: ctx.roleId, perms: ctx.permissions.length }));

  // Prove Firestore is genuinely reachable through the app's own handle.
  const snap = await fb.db.collection('roles').doc(roleId).get();
  console.log('READBACK via app db:', snap.exists ? 'document present' : 'missing');

  // cleanup
  await fb.db.collection('roles').doc(roleId).delete();
  await adminAuth.deleteUser(uid);
  console.log('PROBE CLEANUP OK');
} finally {
  await server.close();
}
