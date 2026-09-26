import { serverTimestamp } from 'firebase/firestore';
import { runBusinessTransaction } from './TransactionContext';
import { COLLECTIONS } from '../constants/collections';

const DEFAULT_PAD_LENGTH = 6;

/**
 * Issues atomic, sequential document numbers (e.g. `PR-000001`, `SO-000002`).
 *
 * Each sequence is backed by a Firestore counter document at
 * `document_counters/<sequenceId>` whose `value` field is read and incremented
 * inside a single transaction. Firestore transactions are serializable, so two
 * concurrent calls can never receive the same number.
 *
 * The counter runs in its own transaction, separate from the document write
 * that uses the number. If the subsequent create fails, the sequence advances
 * anyway (numbers may gap) — this is intentional and standard for sequence
 * counters; it guarantees uniqueness, not gaplessness.
 *
 * Replaces `Date.now()`-based numbering, which is neither sequential nor
 * collision-proof under concurrency.
 */
export class DocumentNumberService {
  private readonly padLength: number;
  private readonly chains = new Map<string, Promise<unknown>>();

  constructor(padLength: number = DEFAULT_PAD_LENGTH) {
    this.padLength = padLength;
  }

  /**
   * @param prefix      Display prefix, e.g. `PR`, `PO`, `SO`.
   * @param sequenceId  Counter key (defaults to `prefix`). Pass an explicit key
   *                    when two document types share a prefix but must have
   *                    independent sequences (e.g. purchase orders vs
   *                    production orders both display `PO-`).
   * @param retries     Contention retries (WI-6): the counter is a single hot
   *                    document, so concurrent creates can abort each other's
   *                    transaction. Retries with backoff turn that into a
   *                    short wait instead of a failed create.
   */
  async next(prefix: string, sequenceId?: string, retries = 4): Promise<string> {
    const counterKey = sequenceId ?? prefix;
    const previous = this.chains.get(counterKey) ?? Promise.resolve();
    const run = previous.then(
      () => this.allocate(prefix, counterKey, retries),
      () => this.allocate(prefix, counterKey, retries),
    );
    this.chains.set(
      counterKey,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private async allocate(prefix: string, counterKey: string, retries: number): Promise<string> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await runBusinessTransaction({
          operation: async (ctx) => {
            const ref = ctx.docRef(COLLECTIONS.DOCUMENT_COUNTERS, counterKey);
            const snapshot = await ctx.get(ref);

            const stored = snapshot.exists() ? Number(snapshot.data()?.value ?? 0) : 0;
            const current = Number.isFinite(stored) && stored > 0 ? stored : 0;
            const next = current + 1;

            ctx.set(ref, { value: next, updatedAt: serverTimestamp() });

            return `${prefix}-${String(next).padStart(this.padLength, '0')}`;
          },
        });
      } catch (e) {
        lastError = e;
        if (!isContentionError(e) || attempt === retries) throw e;
        await contentionBackoffMs(attempt);
      }
    }
    throw lastError;
  }
}

/** Firestore transaction contention signatures worth one more attempt. */
function isContentionError(e: unknown): boolean {
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return /aborted|contention|transaction.*(failed|closed|expired)|deadline|unavailable|internal/i.test(msg);
}

function contentionBackoffMs(attempt: number): Promise<void> {
  // 120ms, 260ms, 540ms, 1100ms… + jitter; small enough to stay invisible.
  const delay = Math.min(120 * 2 ** attempt + Math.floor(Math.random() * 80), 1500);
  return new Promise((resolve) => setTimeout(resolve, delay));
}

export const documentNumberService = new DocumentNumberService();
