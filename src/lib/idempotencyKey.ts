/**
 * A key for one user submission, stable across retries.
 *
 * Minted when a dialog opens (not on every click), so a retry after a network
 * error carries the SAME key and the service can recognise it as a replay.
 * `crypto.randomUUID` is unavailable in some embedded webviews, hence the
 * fallback.
 */
export function newIdempotencyKey(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
