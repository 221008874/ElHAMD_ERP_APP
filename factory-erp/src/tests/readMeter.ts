/**
 * TEST-ONLY Firestore read meter.
 *
 * The app's read-budget work is about a NUMBER: how many documents a screen
 * costs. Counting that by eye (or by reading the source) is how the previous
 * estimates drifted. This helper gives the in-memory Firestore mocks a place to
 * report every I/O call, so a scenario test can assert a before/after budget
 * instead of describing one.
 *
 * What it measures, and what it does not:
 *  - `requests`: one per SDK I/O call (getDocs / getDoc / count / aggregate).
 *    Network requests matter on their own because Security Rules document
 *    lookups are billed PER REQUEST, not per returned document.
 *  - `documents`: the billable document reads. A query bills one per returned
 *    document; an aggregation bills one per 1,000 index entries (minimum one);
 *    a single-document get bills one.
 *
 * It is deliberately NOT a profiler and holds no Firestore connection: the
 * scenarios feed it from a mock, so the numbers describe the code's read shape,
 * not a production project's usage. Real-project spot checks stay a separate,
 * manual artefact.
 */

export type ReadOperation = 'document' | 'query' | 'count' | 'aggregate';

export interface ReadEvent {
  operation: ReadOperation;
  collection: string;
  documents: number;
}

export interface OperationMetrics {
  requests: number;
  documents: number;
}

export interface ScenarioMetrics {
  scenario: string;
  requests: number;
  documents: number;
  byOperation: Record<ReadOperation, OperationMetrics>;
  byCollection: Record<string, OperationMetrics>;
}

const OPERATIONS: readonly ReadOperation[] = ['document', 'query', 'count', 'aggregate'];

function emptyOperationMetrics(): Record<ReadOperation, OperationMetrics> {
  return {
    document: { requests: 0, documents: 0 },
    query: { requests: 0, documents: 0 },
    count: { requests: 0, documents: 0 },
    aggregate: { requests: 0, documents: 0 },
  };
}

export interface ReadMeter {
  /** Begin measuring a named scenario. Only one scenario is active at a time. */
  start(scenario: string): void;
  /** Report one I/O call. Throws when no scenario is active. */
  record(operation: ReadOperation, collection: string, documents?: number): void;
  /** End the active scenario and return its metrics. */
  finish(): ScenarioMetrics;
  /** Every finished scenario, in completion order. */
  metrics(): ScenarioMetrics[];
  /** Drop all finished scenarios (a new test case starts from zero). */
  reset(): void;
}

export function createReadMeter(): ReadMeter {
  const finished: ScenarioMetrics[] = [];
  let active: { scenario: string; events: ReadEvent[] } | null = null;

  return {
    start(scenario: string): void {
      if (active) throw new Error(`Read meter scenario "${active.scenario}" is still active`);
      active = { scenario, events: [] };
    },

    record(operation: ReadOperation, collection: string, documents = 1): void {
      if (!active) throw new Error('Read meter recorded an I/O call outside a scenario');
      if (!Number.isInteger(documents) || documents < 0) {
        throw new Error(`Read meter documents must be a non-negative integer, got ${documents}`);
      }
      active.events.push({ operation, collection, documents });
    },

    finish(): ScenarioMetrics {
      if (!active) throw new Error('Read meter has no active scenario to finish');
      const { scenario, events } = active;
      active = null;

      const byOperation = emptyOperationMetrics();
      const byCollection: Record<string, OperationMetrics> = {};
      let requests = 0;
      let documents = 0;

      for (const event of events) {
        requests += 1;
        documents += event.documents;
        const op = byOperation[event.operation];
        op.requests += 1;
        op.documents += event.documents;
        const col = (byCollection[event.collection] ??= { requests: 0, documents: 0 });
        col.requests += 1;
        col.documents += event.documents;
      }

      const metrics: ScenarioMetrics = { scenario, requests, documents, byOperation, byCollection };
      finished.push(metrics);
      return metrics;
    },

    metrics(): ScenarioMetrics[] {
      return finished.map((m) => ({ ...m }));
    },

    reset(): void {
      active = null;
      finished.length = 0;
    },
  };
}

/**
 * Billing for an aggregation: one read per 1,000 index entries, minimum one.
 * Mirrors the published Firestore pricing rule, so a mocked `count()` costs
 * what a real one would.
 */
export function aggregationReads(matchedDocuments: number): number {
  if (!Number.isFinite(matchedDocuments) || matchedDocuments <= 0) return 1;
  return Math.max(1, Math.ceil(matchedDocuments / 1000));
}

/** Compact `{ scenario: { requests, reads } }` view used by the baseline file. */
export function readBudgetOf(metrics: readonly ScenarioMetrics[]): Record<string, OperationMetrics> {
  const budget: Record<string, OperationMetrics> = {};
  for (const m of metrics) budget[m.scenario] = { requests: m.requests, documents: m.documents };
  return budget;
}

/** Assertable totals for the whole run (useful in messages). */
export function totalsOf(metrics: readonly ScenarioMetrics[]): OperationMetrics {
  return metrics.reduce(
    (acc, m) => ({ requests: acc.requests + m.requests, documents: acc.documents + m.documents }),
    { requests: 0, documents: 0 },
  );
}

export function operationsOf(): readonly ReadOperation[] {
  return OPERATIONS;
}
