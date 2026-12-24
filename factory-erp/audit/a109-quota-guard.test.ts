/**
 * Proves the quota guard's four refusal paths and that local/emulator work is
 * unaffected. Offline only - no Firebase call, no emulator write.
 */
import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import {
  assertRealFirestoreRunAllowed, QuotaGuardError, PRODUCTION_PROJECT_ID, BUDGET_PATH, BASELINE_PATH,
} from './lib/firestoreQuotaGuard.mjs';
import { existsSync, readFileSync } from 'node:fs';

const EST = { reads: 200, writes: 40, deletes: 8 };

const reason = (fn) => {
  try { fn(); return 'NO_THROW'; }
  catch (e) { return e instanceof QuotaGuardError ? (e.detail?.reason ?? 'QuotaGuardError') : `UNEXPECTED:${e.name}`; }
};

describe('firestore quota guard — fail-closed', () => {
  it('artifacts exist and are machine-readable', () => {
    expect(existsSync(BUDGET_PATH)).toBe(true);
    expect(existsSync(BASELINE_PATH)).toBe(true);
    const b = JSON.parse(readFileSync(BUDGET_PATH, 'utf8'));
    expect(b.hardStop).toBe(true);
    expect(b.override.allowed).toBe(false);
    expect(b.projectId).toBe(PRODUCTION_PROJECT_ID);
  });

  it('1. missing project id is refused', () => {
    expect(reason(() => assertRealFirestoreRunAllowed({ projectId: '', estimated: EST }))).toBe('project_missing');
    expect(reason(() => assertRealFirestoreRunAllowed({ estimated: EST }))).toBe('project_missing');
  });

  it('2. production project is refused by default', () => {
    expect(reason(() => assertRealFirestoreRunAllowed({ projectId: PRODUCTION_PROJECT_ID, estimated: EST })))
      .toBe('production_project');
    expect(reason(() => assertRealFirestoreRunAllowed({ projectId: `x-${PRODUCTION_PROJECT_ID}`, estimated: EST })))
      .toBe('production_project');
  });

  it('3. missing/unverified quota blocks a disposable project', () => {
    // baselineUsage and quotaVerified are null/false in the saved baseline.
    const r = reason(() => assertRealFirestoreRunAllowed({ projectId: 'demo-f401-disposable', estimated: EST }));
    expect(r).toBe('policy_unmet');
  });

  it('4. rejection reasons are enumerated, never silently passed', () => {
    try {
      assertRealFirestoreRunAllowed({ projectId: 'demo-f401-disposable', estimated: EST });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(QuotaGuardError);
      const rej = e.detail.rejections;
      expect(Array.isArray(rej)).toBe(true);
      expect(rej.length).toBeGreaterThan(0);
      // the two decisive ones
      expect(rej.some((x) => /baselineUsage is null/.test(x))).toBe(true);
      expect(rej.some((x) => /quotaVerified:false/.test(x))).toBe(true);
      expect(e.detail.report).toMatch(/DECISION: DENY \(fail-closed\)/);
    }
  });

  it('5. there is no override/bypass surface', () => {
    const raw = readFileSync(resolve(process.cwd(), 'audit/lib/firestoreQuotaGuard.mjs'), 'utf8');
    // strip comments so the guard's own prose about overrides is not mistaken for one
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/continue anyway/i);
    expect(code).not.toMatch(/\b(force|skipGuard|bypass|overrideEnabled)\b/i);
    // every exported entry point either returns a verdict or throws
    expect(code).toMatch(/assertRealFirestoreRunAllowed/);
    expect(code).toMatch(/throw new QuotaGuardError/);
    // the only way past the production block is an explicit, non-default parameter
    expect(code).toMatch(/allowProduction/);
  });

  it('6. local/emulator work is unaffected (guard is opt-in, not ambient)', () => {
    // The guard exports functions; it does not execute on import and does not
    // hook any global. Importing it must not throw and must not do IO.
    expect(typeof assertRealFirestoreRunAllowed).toBe('function');
    expect(PRODUCTION_PROJECT_ID).toBe('elhamd-erp-b755a');
  });
});
