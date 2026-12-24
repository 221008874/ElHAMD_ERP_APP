/**
 * Non-vacuity proof for the Firestore I/O gate.
 *
 * A gate that cannot fail is not a gate. This exercises the REAL `setup()` from
 * `src/tests/firestore-io-gate.globalSetup.ts` with a faked `process.argv` and
 * `process.env`, and asserts that it refuses exactly the sessions that could
 * perform Firestore I/O.
 *
 * ZERO Firestore I/O. The analysis it runs is a pure source scan, and the gate
 * itself never probes the network.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { setup } from './firestore-io-gate.globalSetup';

const realArgv = process.argv;
const realEnv = { ...process.env };

function withArgv(argv: string[], env: Record<string, string | undefined>) {
  process.argv = ['node', 'vitest', 'run', ...argv];
  for (const k of ['FACTORY_ERP_ALLOW_FIRESTORE_IO', 'FACTORY_ERP_TEST_MODE']) {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
}

afterEach(() => {
  process.argv = realArgv;
  process.env = { ...realEnv };
});

describe('firestore-io-gate', () => {
  it('refuses a session that would run the emulator project', async () => {
    withArgv(['--project', 'emulator'], {});
    await expect(setup()).rejects.toThrow(/BLOCKED/);
    await expect(setup()).rejects.toThrow('Firestore I/O performed: none');
  });

  it('refuses a session with no --project filter, because that selects every project', async () => {
    // With no filter every project runs, so the emulator project is included and
    // the gate reports it by name. That is the `npx vitest run` case.
    withArgv([], {});
    await expect(setup()).rejects.toThrow('BLOCKED');
    await expect(setup()).rejects.toThrow('"emulator" project');
    await expect(setup()).rejects.toThrow('npx vitest run --project unit');
  });

  it('refuses a wildcard project filter it cannot reason about', async () => {
    withArgv(['--project', '*'], {});
    await expect(setup()).rejects.toThrow(/BLOCKED/);
  });

  it('refuses a filter that could match the emulator project', async () => {
    withArgv(['--project', 'em*'], {});
    await expect(setup()).rejects.toThrow(/BLOCKED/);
  });

  it('refuses the combined --project= form as well', async () => {
    withArgv(['--project=emulator'], {});
    await expect(setup()).rejects.toThrow(/BLOCKED/);
  });

  it('allows an explicit opt-in, and says nothing when it does', async () => {
    withArgv(['--project', 'emulator'], { FACTORY_ERP_ALLOW_FIRESTORE_IO: '1' });
    await expect(setup()).resolves.toBeUndefined();
  });

  it('does not treat a non-"1" opt-in value as consent', async () => {
    for (const v of ['0', 'true', 'yes', '']) {
      withArgv(['--project', 'emulator'], { FACTORY_ERP_ALLOW_FIRESTORE_IO: v });
      await expect(setup()).rejects.toThrow(/BLOCKED/);
    }
  });

  it('admits the unit project, and reports the analysis it performed', async () => {
    const logs: string[] = [];
    const realLog = console.log;
    console.log = (...a: unknown[]) => {
      logs.push(a.join(' '));
    };
    try {
      withArgv(['--project', 'unit'], {});
      await expect(setup()).resolves.toBeUndefined();
    } finally {
      console.log = realLog;
    }
    expect(logs.join('\n')).toMatch(/client-reachable=0/);
    expect(logs.join('\n')).toContain('Firestore I/O performed: none');
  });

  it('admits several explicit projects when none of them is the emulator one', async () => {
    withArgv(['--project', 'unit', '--project', 'other'], {});
    await expect(setup()).resolves.toBeUndefined();
  });
});
