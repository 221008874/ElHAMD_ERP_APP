import http from 'http';

/**
 * A positive check that the endpoint really is a Firestore emulator.
 *
 * A raw TCP connect is not evidence of anything: any listener satisfies it, and
 * on this machine port 8081 is an unrelated TLS service that a TCP probe happily
 * accepted, so a whole security suite once skipped silently while the run still
 * looked green.
 *
 * This speaks the Firestore v1 REST surface instead:
 *
 *   POST /v1/projects/{project}/databases/(default)/documents:listCollectionIds
 *     -> 403 {"error":{"code":403,"message":"Metadata operations require admin
 *              authentication.","status":"PERMISSION_DENIED"}}
 *
 * `status` comes from the Firestore/Google API status enum, and the refusal
 * happens before any data is touched - so the probe reads and writes nothing. A
 * TLS listener fails the cleartext request; a generic HTTP or JSON service does
 * not return this envelope; anything else would have to forge a Firestore status.
 *
 * The port is always read from the environment, never hardcoded.
 */
const FIRESTORE_STATUS_VALUES = new Set([
  'PERMISSION_DENIED', 'INVALID_ARGUMENT', 'NOT_FOUND', 'UNAUTHENTICATED',
  'UNAVAILABLE', 'INTERNAL', 'FAILED_PRECONDITION', 'RESOURCE_EXHAUSTED',
  'ABORTED', 'OUT_OF_RANGE', 'UNIMPLEMENTED', 'DEADLINE_EXCEEDED',
]);

/**
 * One probe attempt.
 */
function probeOnce(
  port: number,
  projectId: string,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    let payload = '';
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: `/v1/projects/${projectId}/databases/(default)/documents:listCollectionIds`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': '2' },
      },
      (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => { payload += chunk; });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(payload) as { error?: { status?: unknown } };
            const status = parsed?.error?.status;
            finish(typeof status === 'string' && FIRESTORE_STATUS_VALUES.has(status));
          } catch {
            finish(false);
          }
        });
      },
    );
    req.setTimeout(timeoutMs, () => { req.destroy(); finish(false); });
    req.on('error', () => finish(false));
    req.write('{}');
    req.end();
  });
}

/**
 * Probe with retries.
 *
 * A cold Firestore emulator compiles `firestore.rules` lazily on its FIRST
 * request, which can outlast a single timeout. Callers run this at module scope
 * — during test collection — and a single-shot probe turned that warm-up into a
 * hard failure (or, in the duplicated inline copy, a silent skip of an entire
 * security suite). Neither outcome is acceptable for a gate that exists to make
 * the run trustworthy, so the refusal is retried briefly before being believed.
 */
export async function probeFirestoreEmulator(
  port: number,
  projectId: string,
  timeoutMs = 5000,
  attempts = 6,
  retryDelayMs = 2000,
): Promise<boolean> {
  for (let i = 0; i < attempts; i += 1) {
    if (await probeOnce(port, projectId, timeoutMs)) return true;
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  }
  return false;
}

/**
 * Fail the run unless a real Firestore emulator is listening.
 *
 * Deliberately THROWS rather than skipping: a skipped security suite must never
 * be reportable as a pass. Call it at the top level of an emulator-suite file so
 * the failure is immediate and names the remedy.
 */
export async function assertRealFirestoreEmulator(projectId: string): Promise<void> {
  const port = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);
  const ok = await probeFirestoreEmulator(port, projectId);
  if (ok) return;
  throw new Error(
    `[firestore-emulator-probe] ${'127.0.0.1'}:${port} did not answer as a Firestore emulator. ` +
      `This suite asserts firestore.rules against a real database, so it will not be skipped: ` +
      `an unrelated listener must never be mistaken for the emulator. Start it with: ` +
      `npx firebase emulators:start --only firestore --config <config with this port> ` +
      `--project ${projectId}`,
  );
}
