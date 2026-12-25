// READ-ONLY: list Firebase Auth users + customClaims + their users/{uid} doc.
// The rules resolve: users/{uid} (must exist, isActive) → roleId claim → roles
// doc (must exist, usable). Any broken link denies EVERYTHING for the caller.
import fs from 'node:fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const sa = JSON.parse(fs.readFileSync(new URL('./service-account.json', import.meta.url), 'utf8'));
initializeApp({ credential: cert(sa), projectId: 'elhamd-erp-b755a' });
const db = getFirestore();

const users = await getAuth().listUsers(1000);
const TEST_EMAIL = /@uitest\.local$|@example\.com$|@test\./;

const broken = [];
const rows = [];
for (const u of users.users) {
  const claimRoleId = u.customClaims?.roleId ?? '(ABSENT)';
  const usersDoc = await db.collection('users').doc(u.uid).get();
  const usersRoleId = usersDoc.exists ? (usersDoc.data().roleId ?? '(none)') : '(NO DOC)';
  let roleState = '(n/a)';
  if (claimRoleId === 'owner') roleState = 'owner-short-circuit';
  else if (typeof claimRoleId === 'string' && claimRoleId !== '(ABSENT)') {
    const roleDoc = await db.collection('roles').doc(claimRoleId).get();
    roleState = roleDoc.exists
      ? (roleDoc.data().isActive === undefined || roleDoc.data().isActive === true ? 'usable' : 'INACTIVE')
      : 'ROLE_DOC_MISSING';
  }
  const isTest = TEST_EMAIL.test(u.email ?? '') || (u.email ?? '').startsWith('ut9');
  const row = {
    email: u.email,
    created: (u.metadata?.creationTime ?? '').slice(0, 10),
    disabled: u.disabled,
    claimRoleId,
    roleState,
    usersDoc: usersRoleId,
    verdict: usersDoc.exists && roleState !== 'ROLE_DOC_MISSING' && roleState !== 'INACTIVE' ? 'OK' : 'DENIED-EVERYTHING',
    kind: isTest ? 'test' : 'real',
  };
  rows.push(row);
  if (row.verdict !== 'OK' && !isTest) broken.push(row);
}

console.log('== REAL accounts with broken identity chain ==');
for (const r of broken) console.log(JSON.stringify(r));
const testCount = rows.filter((r) => r.kind === 'test').length;
const realOk = rows.filter((r) => r.kind === 'real' && r.verdict === 'OK').length;
const testBroken = rows.filter((r) => r.kind === 'test' && r.verdict !== 'OK').length;
console.log(`SUMMARY: real-OK=${realOk}, real-BROKEN=${broken.length}, test-accounts=${testCount} (broken ${testBroken})`);
console.log('== All REAL accounts ==');
for (const r of rows.filter((r) => r.kind === 'real')) console.log(JSON.stringify(r));
console.log('AUTH_DIAG_DONE');
