/**
 * Focused emulator security tests for the SA-01 / SA-02 rule hardening,
 * plus a non-regression guard that F4-01's valid confirmation still works.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, serverTimestamp, writeBatch, updateDoc, getDoc } from 'firebase/firestore';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { adb } from './lib/harness';

const RULES = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
let env: RulesTestEnvironment;
const OUT: string[] = [];
const log = (s: string) => OUT.push(s);

const kind = (e: unknown) => {
  const m = String((e as Error)?.message ?? '').replace(/\s+/g, ' ');
  if (!m) return 'ALLOW';
  if (/evaluation error|Null value|undefined on object|Type error|maximum of \d+ expressions/i.test(m)) return 'EVAL_ERROR';
  if (/PERMISSION_DENIED|insufficient permissions/i.test(m)) return 'DENY';
  return 'OTHER';
};
let LAST_RAW = '';
const attempt = async (uid: string, roleId: string, fn: (d: any) => Promise<unknown>) => {
  const d = env.authenticatedContext(uid, { roleId }).firestore();
  try { await fn(d); LAST_RAW = ''; return 'ALLOW'; } catch (e) { LAST_RAW = String((e as Error)?.message ?? '').replace(/\s+/g, ' ').slice(0, 300); return kind(e); }
};

const movement = (over: Record<string, unknown> = {}) => ({
  productId: 'PRD-1', warehouseId: 'WH-1', movementType: 'in', quantity: 5,
  referenceType: 'manual', referenceId: 'REF-1', notes: '',
  createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: 'uid-inv',
  ...over,
});

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'elhamd-erp-b755a',
    firestore: { host: '127.0.0.1', port: 8081, rules: RULES },
  });
}, 120000);
afterAll(async () => {
  await env?.cleanup();
  writeFileSync(`${process.env.TEMP ?? 'C:/Temp'}\\opencode\\sa0102-results.txt`, OUT.join('\n'), 'utf8');
});
beforeEach(async () => {
  await env.clearFirestore();
  const db = adb();
  await db.collection('roles').doc('inv-clerk').set({
    name: 'inv-clerk', isSystem: false, isActive: true,
    permissions: ['inventory:read', 'inventory:write'], createdAt: new Date(), updatedAt: new Date(),
  });
  await db.collection('roles').doc('role-admin').set({
    name: 'role-admin', isSystem: false, isActive: true,
    permissions: ['roles:read', 'roles:write', 'users:read'],
    createdAt: new Date(), updatedAt: new Date(),
  });
  await db.collection('roles').doc('role-super').set({
    name: 'role-super', isSystem: false, isActive: true,
    permissions: ['roles:read', 'roles:write', 'users:read', 'users:write', 'users:delete', 'roles:delete'],
    createdAt: new Date(), updatedAt: new Date(),
  });
}, 120000);

describe('SA-01 stock_movements create validation', () => {
  it('valid create is ALLOWED for inventory:write', async () => {
    const r = await attempt('uid-inv', 'inv-clerk', (d) => setDoc(doc(d, 'stock_movements', 'm-ok'), movement()));
    log(`SA-01 valid create            -> ${r}`);
    console.log(`SA01RAW|${r}|${LAST_RAW}`);
    expect(r).toBe('ALLOW');
  });

  it('every movementType the service allows is accepted', async () => {
    for (const mt of ['in', 'out', 'adjustment', 'transfer_in', 'transfer_out']) {
      const r = await attempt('uid-inv', 'inv-clerk', (d) => setDoc(doc(d, 'stock_movements', `m-${mt}`), movement({ movementType: mt, id: `m-${mt}` })));
      expect(r, `movementType ${mt}`).toBe('ALLOW');
    }
    log('SA-01 all 5 movementTypes     -> ALLOW');
  });

  it('malformed creates are DENIED', async () => {
    const cases: [string, Record<string, unknown>][] = [
      ['unknown movementType', { movementType: 'teleport' }],
      ['zero quantity', { quantity: 0 }],
      ['negative oldQuantity', { oldQuantity: -1 }],
      ['empty productId', { productId: '' }],
      ['missing referenceId', { referenceId: undefined }],
    ];
    for (const [label, over] of cases) {
      const body = movement(over);
      if (over.referenceId === undefined) delete (body as Record<string, unknown>).referenceId;
      const r = await attempt('uid-inv', 'inv-clerk', (d) => setDoc(doc(d, 'stock_movements', `bad-${label.replace(/\W/g, '')}`), body));
      log(`SA-01 malformed (${label}) -> ${r}`);
      expect(r, label).not.toBe('ALLOW');   // refused; DENY vs EVAL_ERROR is the tracked F4-01 emulator artifact
    }
  });

  it('forged createdBy is DENIED (cannot impersonate)', async () => {
    const r = await attempt('uid-inv', 'inv-clerk', (d) => setDoc(doc(d, 'stock_movements', 'm-forge'), movement({ createdBy: 'someone-else' })));
    log(`SA-01 forged createdBy       -> ${r}`);
    expect(r).not.toBe('ALLOW');
  });

  it('unauthorized create is DENIED (no inventory:write)', async () => {
    const r = await attempt('uid-x', 'role-admin', (d) => setDoc(doc(d, 'stock_movements', 'm-denied'), movement({ createdBy: 'uid-x' })));
    log(`SA-01 unauthorized create    -> ${r}`);
    expect(r).not.toBe('ALLOW');
  });

  it('movements stay immutable (existing update:false preserved)', async () => {
    await attempt('uid-inv', 'inv-clerk', (d) => setDoc(doc(d, 'stock_movements', 'm-imm'), movement()));
    const r = await attempt('uid-inv', 'inv-clerk', (d) => updateDoc(doc(d, 'stock_movements', 'm-imm'), { quantity: 999 }));
    log(`SA-01 update still denied    -> ${r}`);
    expect(r).not.toBe('ALLOW');
  });
});

describe('SA-02 roles create privilege-escalation', () => {
  const role = (over: Record<string, unknown> = {}) => ({
    roleId: 'new-role', name: 'New Role', isSystem: false, isActive: true,
    permissions: ['users:read'],
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: 'uid-ra',
    ...over,
  });

  it('a role granting only permissions the caller holds is ALLOWED', async () => {
    const r = await attempt('uid-ra', 'role-admin', (d) => setDoc(doc(d, 'roles', 'r-ok'), role()));
    log(`SA-02 subset create          -> ${r}`);
    expect(r).toBe('ALLOW');
  });

  it('granting a permission the caller does NOT hold is DENIED', async () => {
    const r = await attempt('uid-ra', 'role-admin', (d) =>
      setDoc(doc(d, 'roles', 'r-escalate'), role({ permissions: ['users:read', 'users:delete'] })));
    log(`SA-02 escalation attempt     -> ${r}`);
    expect(r).not.toBe('ALLOW');
  });

  it('granting roles:write IS allowed when the caller already holds it (subset semantics)', async () => {
    // role-admin holds ['roles:read','roles:write','users:read'], so handing a new
    // role `roles:write` is inside its own grant set and must remain possible -
    // otherwise the subset rule would break legitimate delegated role management.
    const r = await attempt('uid-ra', 'role-admin', (d) =>
      setDoc(doc(d, 'roles', 'r-grant-rw'), role({ permissions: ['users:read', 'roles:write'] })));
    log(`SA-02 grant held roles:write  -> ${r}`);
    expect(r).toBe('ALLOW');
  });

  it('permissions must be a list', async () => {
    const r = await attempt('uid-ra', 'role-admin', (d) =>
      setDoc(doc(d, 'roles', 'r-badtype'), role({ permissions: 'users:read' })));
    log(`SA-02 permissions not a list -> ${r}`);
    expect(r).not.toBe('ALLOW');
  });

  it("minting the 'owner' role is DENIED even for a super role", async () => {
    const r = await attempt('uid-rs', 'role-super', (d) => setDoc(doc(d, 'roles', 'r-owner'), role({ roleId: 'owner', createdBy: 'uid-rs' })));
    log(`SA-02 mint 'owner'           -> ${r}`);
    expect(r).not.toBe('ALLOW');
  });

  it('a caller without roles:write is DENIED', async () => {
    const r = await attempt('uid-i', 'inv-clerk', (d) => setDoc(doc(d, 'roles', 'r-nope'), role({ createdBy: 'uid-i' })));
    log(`SA-02 no roles:write         -> ${r}`);
    expect(r).not.toBe('ALLOW');
  });

  it('a super role may still create an all-powerful non-owner role (workflow preserved)', async () => {
    const r = await attempt('uid-rs', 'role-super', (d) =>
      setDoc(doc(d, 'roles', 'r-super-made'), role({ permissions: ['users:read', 'users:delete', 'roles:write'], createdBy: 'uid-rs' })));
    log(`SA-02 super role subset     -> ${r}`);
    expect(r).toBe('ALLOW');
  });

  it('existing system-role UPDATE behaviour is unchanged', async () => {
    await adb().collection('roles').doc('r-sys').set({ roleId: 'r-sys', name: 'Sys', isSystem: true, isActive: true, permissions: ['roles:read'], createdAt: new Date(), updatedAt: new Date() });
    // self-role guard: roleId() != roleDocId
    const self = await attempt('uid-ra', 'role-admin', (d) => updateDoc(doc(d, 'roles', 'role-admin'), { name: 'Renamed' }));
    log(`SA-02 update own role doc    -> ${self}`);
    expect(self).not.toBe('ALLOW');
    // isSystem immutability
    const flip = await attempt('uid-rs', 'role-super', (d) => updateDoc(doc(d, 'roles', 'r-sys'), { isSystem: false }));
    log(`SA-02 flip isSystem          -> ${flip}`);
    expect(flip).not.toBe('ALLOW');
    // a legitimate edit still works
    const ok = await attempt('uid-rs', 'role-super', (d) => updateDoc(doc(d, 'roles', 'r-sys'), { name: 'Renamed OK' }));
    log(`SA-02 legitimate role edit   -> ${ok}`);
    expect(ok).toBe('ALLOW');
  });
});

describe('F4-01 non-regression after SA-01/SA-02 rule changes', () => {
  it('a valid sales-confirm reservation create is still ALLOWED', async () => {
    await adb().collection('roles').doc('sales-mgr').set({
      name: 'sales-mgr', isSystem: false, isActive: true,
      permissions: ['sales:read', 'sales:write', 'sales:approve', 'inventory:read', 'inventory:write'],
      createdAt: new Date(), updatedAt: new Date(),
    });
    const soId = 'so-regress-1';
    const stockLevelId = 'PRD-1_WH-1';
    const reservationId = `${soId.length}:${soId}:${stockLevelId.length}:${stockLevelId}`;
    const body = {
      id: reservationId, salesOrderId: soId, salesOrderNumber: 'SO-000001',
      productId: 'PRD-1', warehouseId: 'WH-1', stockLevelId,
      originalQuantity: 10, reservedQuantity: 10, consumedQuantity: 0, releasedQuantity: 0,
      status: 'active', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: 'uid-s',
    };
    const r = await attempt('uid-s', 'sales-mgr', (d) => setDoc(doc(d, 'inventory_reservations', reservationId), body));
    log(`F4-01 regression reservation -> ${r}`);
    expect(r).toBe('ALLOW');

    // and the matching stock_levels bump in the same batch still works
    await adb().collection('stock_levels').doc(stockLevelId).set({
      productId: 'PRD-1', warehouseId: 'WH-1', quantity: 100, reservedQuantity: 0,
      availableQuantity: 100, minimumStockLevel: 0, quarantinedQuantity: 0, blockedQuantity: 0,
      createdAt: new Date(), updatedAt: new Date(),
    });
    const bump = await attempt('uid-s', 'sales-mgr', (d) => writeBatch(d)
      .update(doc(d, 'stock_levels', stockLevelId), { reservedQuantity: 10, availableQuantity: 90, updatedAt: serverTimestamp() })
      .commit());
    log(`F4-01 regression stock bump  -> ${bump}`);
    expect(bump).toBe('ALLOW');
  });
});
