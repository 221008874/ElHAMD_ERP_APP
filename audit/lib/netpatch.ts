/* eslint-disable @typescript-eslint/no-explicit-any -- node:dns lookup overloads cannot be expressed without ny */
/**
 * AUDIT-ONLY: redirects `localhost` -> 127.0.0.1 in the test process.
 * `src/lib/firebase.ts` hardcodes the emulator host as `localhost`; on hosts
 * where `localhost` resolves only to ::1 while the emulators bind 127.0.0.1,
 * every client call fails with an opaque network error. Browsers fall back to
 * IPv4, which is why the Playwright suite passes.
 */
import dns from 'node:dns';

type AnyCb = (err: NodeJS.ErrnoException | null, address: any, family?: number) => void;
const originalLookup = dns.lookup.bind(dns);
const isLocalhost = (h: unknown) => h === 'localhost' || h === 'localhost.' || h === '::1';

dns.lookup = function patched(hostname: string, options: any, callback?: AnyCb): any {
  if (typeof options === 'function') return originalLookup('127.0.0.1', 4, options as any);
  if (typeof callback === 'function') {
    if (isLocalhost(hostname)) {
      if (options && options.all) return callback(null, [{ address: '127.0.0.1', family: 4 }] as any);
      return callback(null, '127.0.0.1', 4);
    }
    return originalLookup(hostname, options, callback as any);
  }
  if (options && options.all) return originalLookup('127.0.0.1', { all: true, ...options }) as any;
  if (isLocalhost(hostname)) return Promise.resolve({ address: '127.0.0.1', family: 4 }) as any;
  return originalLookup(hostname, options) as any;
} as typeof dns.lookup;

export {};
