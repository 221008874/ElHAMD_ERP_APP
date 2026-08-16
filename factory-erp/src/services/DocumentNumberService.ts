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

  constructor(padLength: number = DEFAULT_PAD_LENGTH) {
    this.padLength = padLength;
  }

  /**
   * @param prefix      Display prefix, e.g. `PR`, `PO`, `SO`.
   * @param sequenceId  Counter key (defaults to `prefix`). Pass an explicit key
   *                    when two document types share a prefix but must have
   *                    independent sequences (e.g. purchase orders vs
   *                    production orders both display `PO-`).
   */
  async next(prefix: string, sequenceId?: string): Promise<string> {
    const counterKey = sequenceId ?? prefix;

    return runBusinessTransaction({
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
  }
}

export const documentNumberService = new DocumentNumberService();
