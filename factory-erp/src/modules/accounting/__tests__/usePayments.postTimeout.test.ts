/**
 * Regression: posting a payment must never hang the UI forever.
 *
 * `postPayment` is a Firestore transaction, and Firestore accepts no
 * AbortSignal, so `AbortSignal.timeout` around the call would be inert. The only
 * way to bound the wait is to stop awaiting it â€” which means the transaction may
 * still commit unseen. These tests pin that behaviour, and in particular pin the
 * distinction the caller depends on: `outcomeUnknown` is NOT a failure.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

// `usePayments` imports the payment/invoice/procurement services, which construct
// a Firestore client at import time via src/lib/firebase. The I/O gate blocks a
// unit test that can reach it, and nothing here touches Firestore - the subject
// is the timeout race, not the posting path - so the module is stubbed.
vi.mock('../../../lib/firebase', () => ({
  db: {},
  auth: { onIdTokenChanged: () => () => { /* no teardown needed */ }, currentUser: null },
}));

import {
  withUnknownOutcomeTimeout,
  PaymentOutcomeUnknownError,
  PAYMENT_POST_TIMEOUT_MS,
} from '../hooks/usePayments';

afterEach(() => { vi.useRealTimers(); });

describe('withUnknownOutcomeTimeout', () => {
  it('resolves normally when the work finishes first', async () => {
    await expect(withUnknownOutcomeTimeout(Promise.resolve('posted'), 1000)).resolves.toBe('posted');
  });

  it('propagates a REAL failure unchanged â€” a genuine error is not an unknown outcome', async () => {
    const boom = new Error('Invoice not found: inv-1');
    await expect(withUnknownOutcomeTimeout(Promise.reject(boom), 1000)).rejects.toBe(boom);
  });

  it('gives up on a promise that NEVER settles, instead of hanging', async () => {
    vi.useFakeTimers();
    // Never settles: no resolve, no reject. This is the exact shape of a stuck
    // Firestore transaction, and without the race the caller waits forever.
    const never = new Promise<never>(() => { /* intentionally pending */ });

    const raced = withUnknownOutcomeTimeout(never, 50);
    const assertion = expect(raced).rejects.toBeInstanceOf(PaymentOutcomeUnknownError);

    await vi.advanceTimersByTimeAsync(50);
    await assertion;
  });

  it('marks the timeout as an UNKNOWN outcome, not a failure', async () => {
    vi.useFakeTimers();
    const raced = withUnknownOutcomeTimeout(new Promise<never>(() => { /* pending */ }), 50);
    const assertion = raced.catch((e: unknown) => e);

    await vi.advanceTimersByTimeAsync(50);
    const err = await assertion;

    expect(err).toBeInstanceOf(PaymentOutcomeUnknownError);
    expect((err as PaymentOutcomeUnknownError).outcomeUnknown).toBe(true);
    // The message must tell the user what to do, and must NOT invite a retry.
    expect((err as Error).message).toMatch(/check payment history before retrying/i);
    expect((err as Error).message).not.toMatch(/\bretry\b(?![^.]*before)/i);
  });

  it('does not commit even if the work resolves AFTER the timeout', async () => {
    vi.useFakeTimers();
    let settle!: (v: string) => void;
    const slow = new Promise<string>((resolve) => { settle = resolve; });

    const raced = withUnknownOutcomeTimeout(slow, 50);
    const assertion = expect(raced).rejects.toBeInstanceOf(PaymentOutcomeUnknownError);
    await vi.advanceTimersByTimeAsync(50);
    await assertion;

    // The transaction lands late. The caller must already be in the
    // "unknown outcome" state, which is why the message forbids a blind retry.
    settle('posted-too-late');
    await vi.advanceTimersByTimeAsync(10);
    await expect(raced).rejects.toBeInstanceOf(PaymentOutcomeUnknownError);
  });

  it('swallows a late rejection so it never becomes an unhandled rejection', async () => {
    vi.useFakeTimers();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let fail!: (e: Error) => void;
      const later = new Promise<string>((_res, rej) => { fail = rej; });

      const raced = withUnknownOutcomeTimeout(later, 50);
      const assertion = expect(raced).rejects.toBeInstanceOf(PaymentOutcomeUnknownError);
      await vi.advanceTimersByTimeAsync(50);
      await assertion;

      fail(new Error('late failure nobody is waiting for'));
      await vi.advanceTimersByTimeAsync(10);

      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('clears its timer on the happy path so nothing leaks', async () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    await withUnknownOutcomeTimeout(Promise.resolve('ok'), 1000);
    expect(clearSpy).toHaveBeenCalled();
    clearSpy.mockRestore();
  });

  it('exposes a default long enough not to trip on a slow link', () => {
    // A too-tight default would turn ordinary latency into a false "unknown
    // outcome", which is worse than waiting: it blocks a legitimate retry.
    expect(PAYMENT_POST_TIMEOUT_MS).toBeGreaterThanOrEqual(15_000);
  });
});

