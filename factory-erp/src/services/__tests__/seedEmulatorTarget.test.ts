/**
 * Regression check: the emulator seeder must be unable to target production.
 *
 * `scripts/seed-emulator.ts` used to call
 * `initializeApp({ projectId: 'elhamd-erp-b755a' })` with no credential, so it
 * picked up ambient application-default credentials. The Admin SDK bypasses
 * security rules, so running it without an emulator would have written roles,
 * users, products, suppliers, customers, warehouses, locations and stock levels
 * into PRODUCTION. The file name did not protect it.
 *
 * `resolveSeedTarget` is now a pure, exported function so this can be asserted
 * without touching Firebase. ZERO Firestore I/O, ZERO network, and importing the
 * module must not run the seeder (it only self-executes when run directly).
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveSeedTarget, SeedTargetError, PRODUCTION_PROJECT_ID } from '../../../scripts/seed-emulator';

const OK = {
  ERP_SEED_ALLOW: '1',
  ERP_SEED_PROJECT_ID: 'demo-factory-erp',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8081',
} as NodeJS.ProcessEnv;

describe('seed-emulator target resolution fails closed', () => {
  it('accepts a disposable emulator project', () => {
    const t = resolveSeedTarget(OK);
    expect(t.projectId).toBe('demo-factory-erp');
    expect(t.emulatorHost).toBe('127.0.0.1:8081');
  });

  it('refuses when the explicit allow flag is absent', () => {
    const { ERP_SEED_ALLOW, ...noFlag } = OK;
    void ERP_SEED_ALLOW;
    expect(() => resolveSeedTarget(noFlag)).toThrow(/ERP_SEED_ALLOW/);
  });

  it('refuses when no project id is named', () => {
    const { ERP_SEED_PROJECT_ID, ...noProject } = OK;
    void ERP_SEED_PROJECT_ID;
    expect(() => resolveSeedTarget(noProject)).toThrow(/ERP_SEED_PROJECT_ID/);
  });

  it('REFUSES the production project id', () => {
    expect(() => resolveSeedTarget({ ...OK, ERP_SEED_PROJECT_ID: PRODUCTION_PROJECT_ID }))
      .toThrow(/PRODUCTION project/);
  });

  it('refuses a project id that merely CONTAINS the production id', () => {
    expect(() => resolveSeedTarget({ ...OK, ERP_SEED_PROJECT_ID: `x-${PRODUCTION_PROJECT_ID}-y` }))
      .toThrow(/PRODUCTION project/);
  });

  it('refuses when no emulator host is set (Admin SDK bypasses rules)', () => {
    const { FIRESTORE_EMULATOR_HOST, ...noEmu } = OK;
    void FIRESTORE_EMULATOR_HOST;
    expect(() => resolveSeedTarget(noEmu)).toThrow(/FIRESTORE_EMULATOR_HOST/);
  });

  it('refuses PRODUCTION service-account credentials', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-guard-'));
    const p = join(dir, 'prod-sa.json');
    writeFileSync(p, JSON.stringify({ project_id: PRODUCTION_PROJECT_ID, type: 'service_account' }));
    expect(() => resolveSeedTarget({ ...OK, GOOGLE_APPLICATION_CREDENTIALS: p }))
      .toThrow(/PRODUCTION project/);
  });

  it('accepts disposable credentials when an emulator is targeted', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-guard-'));
    const p = join(dir, 'demo-sa.json');
    writeFileSync(p, JSON.stringify({ project_id: 'demo-factory-erp', type: 'service_account' }));
    expect(resolveSeedTarget({ ...OK, GOOGLE_APPLICATION_CREDENTIALS: p }).projectId)
      .toBe('demo-factory-erp');
  });

  it('every refusal is a typed SeedTargetError, never a partial run', () => {
    for (const env of [{}, { ...OK, ERP_SEED_PROJECT_ID: PRODUCTION_PROJECT_ID }, { ...OK, FIRESTORE_EMULATOR_HOST: '' }]) {
      let err: unknown;
      try { resolveSeedTarget(env as NodeJS.ProcessEnv); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(SeedTargetError);
    }
  });
});
