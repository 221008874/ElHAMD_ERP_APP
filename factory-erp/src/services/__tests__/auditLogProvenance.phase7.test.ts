/**
 * PHASE 7 - audit-log provenance.
 *
 * Classification: ACCEPTED_ARCHITECTURAL_LIMITATION, precisely bounded.
 *
 * What the rules DO guarantee, and what these tests pin so the boundary cannot
 * drift silently:
 *   - the actor cannot be forged: `userId == request.auth.uid`;
 *   - the time cannot be forged: `timestamp == request.time`, so no backdating;
 *   - the field set is an allow-list, so nothing can be injected;
 *   - a record is IMMUTABLE (`update: if false`, `delete: if false`), so a
 *     genuine entry can never be edited or removed;
 *   - a deactivated account cannot append at all.
 *
 * What they CANNOT guarantee, and why no mitigation is offered here: a client
 * may append a schema-valid record claiming a business action that never
 * happened. Firestore rules cannot correlate an audit row with the business
 * document it describes, and the same client performs the business write through
 * the same public boundary - so restricting which `action` strings may be
 * written would break every legitimate client-side audit entry while stopping
 * nothing. Trusted provenance requires a server-side writer, which is explicitly
 * out of scope for this phase.
 *
 * These tests are therefore written to lock the enforceable half, and one test
 * documents the unenforceable half explicitly so it is a recorded, dated
 * decision rather than a forgotten assumption.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, expect } from 'vitest';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import * as fs from 'fs';
import * as path from 'path';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

const uid = () => 'p7-auditor';
const db = () => testEnv!.authenticatedContext(uid(), { roleId: 'p7-auditor-role' }).firestore();

/** Exactly what TransactionContext.flush() writes. */
const entry = (over: Record<string, unknown> = {}) => ({
  action: 'USER_UPDATED',
  resource: 'users',
  resourceId: 'someone-1',
  userId: uid(),
  userEmail: 'auditor@example.com',
  details: { changed: ['displayName'] },
  timestamp: serverTimestamp(),
  ...over,
});

describe('Phase 7 - audit log provenance', () => {
  beforeAll(async () => {
    const rulesPath = path.resolve(__dirname, '../../..', 'firestore.rules');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: HOST, port: PORT },
    });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const d = ctx.firestore();
      await setDoc(doc(d, 'roles', 'p7-auditor-role'), {
        name: 'Auditor', permissions: ['audit:read', 'users:write'], isSystem: false,
      });
      await setDoc(doc(d, 'users', uid()), {
        firebaseUid: uid(), email: 'auditor@example.com', displayName: 'Auditor',
        roleId: 'p7-auditor-role', isActive: true, deletedAt: null,
      });
      // An ordinary user with NO permissions at all: still allowed to append the
      // audit entries its own business operations produce.
      await setDoc(doc(d, 'roles', 'p7-plain-role'), { name: 'Plain', permissions: ['products:read'], isSystem: false });
      await setDoc(doc(d, 'users', 'p7-plain'), {
        firebaseUid: 'p7-plain', email: 'plain@example.com', displayName: 'Plain',
        roleId: 'p7-plain-role', isActive: true, deletedAt: null,
      });
      await setDoc(doc(d, 'users', 'p7-plain-off'), {
        firebaseUid: 'p7-plain-off', email: 'off@example.com', displayName: 'Off',
        roleId: 'p7-plain-role', isActive: false, deletedAt: null,
      });
    });
  });

  afterAll(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  // ── What IS guaranteed ────────────────────────────────────────────────────

  it('ALLOW: an active user appends a well-formed entry', async () => {
    await assertSucceeds(setDoc(doc(db(), 'audit_logs', 'p7-ok'), entry()));
  });

  it('DENY: the actor cannot be forged to another user', async () => {
    // The single most important provenance property: an entry can never claim
    // somebody else performed the action.
    await assertFails(setDoc(doc(db(), 'audit_logs', 'p7-forged-actor'), entry({ userId: 'p7-plain' })));
  });

  it('DENY: the timestamp cannot be backdated or future-dated', async () => {
    await assertFails(setDoc(doc(db(), 'audit_logs', 'p7-backdated'), entry({ timestamp: new Date('2020-01-01T00:00:00Z') })));
    await assertFails(setDoc(doc(db(), 'audit_logs', 'p7-future'), entry({ timestamp: new Date('2999-01-01T00:00:00Z') })));
  });

  it('DENY: no field can be injected outside the allow-list', async () => {
    await assertFails(setDoc(doc(db(), 'audit_logs', 'p7-injected'), entry({ ipAddress: '10.0.0.1', severity: 'critical' })));
  });

  it('DENY: a required field cannot be dropped', async () => {
    for (const field of ['action', 'resource', 'resourceId', 'userId', 'details', 'timestamp']) {
      const payload = entry() as Record<string, unknown>;
      delete payload[field];
      await assertFails(setDoc(doc(db(), 'audit_logs', `p7-missing-${field}`), payload as never), field);
    }
  });

  it('DENY: a genuine record can never be edited', async () => {
    await assertSucceeds(setDoc(doc(db(), 'audit_logs', 'p7-immutable'), entry()));
    await assertFails(updateDoc(doc(db(), 'audit_logs', 'p7-immutable'), { action: 'SOMETHING_ELSE' }));
  });

  it('DENY: a genuine record can never be deleted', async () => {
    await assertSucceeds(setDoc(doc(db(), 'audit_logs', 'p7-undeletable'), entry()));
    await assertFails(deleteDoc(doc(db(), 'audit_logs', 'p7-undeletable')));
    // Still there, untouched.
    const snap = await getDoc(doc(db(), 'audit_logs', 'p7-undeletable'));
    expect(snap.exists()).toBe(true);
    expect(snap.data()?.action).toBe('USER_UPDATED');
  });

  it('DENY: a DEACTIVATED account cannot append', async () => {
    const offDb = testEnv!.authenticatedContext('p7-plain-off', { roleId: 'p7-plain-role' }).firestore();
    await assertFails(setDoc(doc(offDb, 'audit_logs', 'p7-off'), entry({ userId: 'p7-plain-off' })));
  });

  it('DENY: an unauthenticated caller cannot append', async () => {
    await assertFails(setDoc(doc(testEnv!.unauthenticatedContext().firestore(), 'audit_logs', 'p7-anon'), entry({ userId: 'anon' })));
  });

  it('ALLOW: an ordinary user appends without holding audit:write (its own operations)', async () => {
    const plainDb = testEnv!.authenticatedContext('p7-plain', { roleId: 'p7-plain-role' }).firestore();
    await assertSucceeds(setDoc(doc(plainDb, 'audit_logs', 'p7-plain-ok'), entry({
      userId: 'p7-plain', userEmail: 'plain@example.com',
    })));
  });

  // ── Reads: audit:read, unchanged ──────────────────────────────────────────

  it('ALLOW: an audit:read holder reads the trail', async () => {
    const snap = await getDoc(doc(db(), 'audit_logs', 'p7-ok'));
    expect(snap.exists()).toBe(true);
  });

  it('DENY: a caller without audit:read cannot read the trail', async () => {
    const plainDb = testEnv!.authenticatedContext('p7-plain', { roleId: 'p7-plain-role' }).firestore();
    await assertFails(getDoc(doc(plainDb, 'audit_logs', 'p7-ok')));
  });

  // ── The documented limitation ─────────────────────────────────────────────

  it('KNOWN LIMITATION (documented): a client may append a claim about an action it never performed', async () => {
    // This asserts the LIMITATION, not a desired outcome. No rule can tie an
    // audit row to the business document it describes, and the same client
    // performs that business write through the same public boundary, so
    // filtering `action` strings would break legitimate entries while stopping
    // nothing. Recorded so the decision is visible; closing it needs a
    // server-side writer, which is out of scope.
    await assertSucceeds(setDoc(doc(db(), 'audit_logs', 'p7-fabricated-claim'), entry({
      action: 'INVOICE_POSTED',
      resource: 'supplier_invoices',
      resourceId: 'an-invoice-that-does-not-exist',
    })));
  });

  it('the client write path really does carry userId from the payload, so the rules are the backstop', () => {
    // TransactionContext.normalizeAuditEntries lets a caller pass `userId`, and
    // flush() writes `entry.userId ?? this.userId`. A spoofed value is NOT caught
    // by the service - it is caught by `data.userId == request.auth.uid` at the
    // database. This documents which layer actually holds the guarantee.
    const source = fs.readFileSync(path.resolve(__dirname, '..', 'TransactionContext.ts'), 'utf8');
    expect(source).toContain('userId: entry.userId ?? this.userId');
    const rules = fs.readFileSync(path.resolve(__dirname, '../../..', 'firestore.rules'), 'utf8');
    expect(rules).toContain('data.userId == request.auth.uid');
  });
});
