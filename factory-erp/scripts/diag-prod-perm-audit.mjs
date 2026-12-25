// READ-ONLY diagnostic over PRODUCTION Firestore (elhamd-erp-b755a).
// Why: `firestore.rules` denies every write for a caller when any link in the
// identity chain is off — users/{uid} missing/isActive!=true, role doc missing/
// inactive, custom claim roleId missing — and denies document numbering when a
// counter doc's `value` is not a number. All of those present to the user as
// the bare "Missing or insufficient permissions" mutation error. This script
// audits the shapes of exactly those documents. No writes anywhere.
import fs from 'node:fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const sa = JSON.parse(fs.readFileSync(new URL('./service-account.json', import.meta.url), 'utf8'));
const app = initializeApp({ credential: cert(sa), projectId: 'elhamd-erp-b755a' });
const db = getFirestore(app);

const usersSnap = await db.collection('users').get();
const users = usersSnap.docs.map((d) => {
  const v = d.data();
  return {
    id: d.id.slice(0, 8) + '…',
    email: v.email ?? '(none)',
    isActive: v.isActive ?? '(ABSENT)',
    roleId: v.roleId ?? '(ABSENT)',
    deletedAt: v.deletedAt ? 'SET' : null,
  };
});
console.log('== users ==');
for (const u of users) console.log(JSON.stringify(u));

const rolesSnap = await db.collection('roles').get();
console.log('== roles ==');
for (const d of rolesSnap.docs) {
  const v = d.data();
  const perms = v.permissions;
  console.log(JSON.stringify({
    id: d.id,
    name: v.name,
    isActive: v.isActive ?? '(ABSENT)',
    permissionsType: Array.isArray(perms) ? `list(${perms.length})` : typeof perms,
    deletedAt: v.deletedAt ? 'SET' : null,
  }));
}

const idxSnap = await db.collection('role_permission_index').get();
console.log('== role_permission_index ==');
for (const d of idxSnap.docs) {
  const v = d.data();
  console.log(JSON.stringify({
    id: d.id,
    keys: Object.keys(v).slice(0, 6),
    permissionsType: Array.isArray(v.permissions) ? `list(${v.permissions.length})` : typeof v.permissions,
  }));
}

const countersSnap = await db.collection('document_counters').get();
console.log('== document_counters ==');
for (const d of countersSnap.docs) {
  const v = d.data();
  const t = typeof v.value;
  console.log(JSON.stringify({
    id: d.id,
    value: t === 'number' ? v.value : `${t}:${JSON.stringify(v.value)}`,
    keys: Object.keys(v),
  }));
}

console.log('DIAG_DONE');
