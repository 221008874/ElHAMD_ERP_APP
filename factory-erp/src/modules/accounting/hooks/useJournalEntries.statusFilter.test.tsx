/**
 * Regression test: the Journal Entries status filters must actually filter.
 *
 * `useJournalEntries` only special-cased `draft`; every other value — including
 * `reversed` and the "all" filter (status undefined) — was sent to
 * `getPostedEntries`. So selecting "reversed" showed posted entries, "all" meant
 * "posted only", and a reversed entry was unreachable from the UI.
 *
 * The hook is rendered for real (renderHook + QueryClient) so its routing is
 * exercised, not re-implemented here.
 *
 * ZERO Firestore I/O. `lib/firebase` is mocked; `useJournalEntries` and the hook
 * it wraps are the real implementations, and the `JournalService` it calls is
 * mocked so the routing each status filter takes can be observed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import type { JournalEntry } from '../../../types/firebase/journal_entries';

vi.mock('../../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const svc = vi.hoisted(() => ({
  getDraftEntries: vi.fn(async (): Promise<JournalEntry[]> => []),
  getPostedEntries: vi.fn(async () => ({ data: [] as JournalEntry[], nextCursor: null })),
  getEntriesByStatus: vi.fn(async (): Promise<JournalEntry[]> => []),
}));
vi.mock('../../../services/JournalService', () => ({ journalService: svc }));

import { useJournalEntries } from './useJournalEntries';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client: qc }, children);
}

beforeEach(() => {
  svc.getDraftEntries.mockClear().mockResolvedValue([]);
  svc.getPostedEntries.mockClear().mockResolvedValue({ data: [], nextCursor: null });
  svc.getEntriesByStatus.mockClear().mockResolvedValue([]);
});

type StatusFilter = 'draft' | 'posted' | 'reversed';

async function runWith(status?: StatusFilter) {
  const { result } = renderHook(() => useJournalEntries({ status, pageSize: 20 }), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return result;
}

describe('useJournalEntries routes each status filter to the right query', () => {
  it('draft uses the dedicated draft query', async () => {
    await runWith('draft');
    expect(svc.getDraftEntries).toHaveBeenCalledTimes(1);
    expect(svc.getPostedEntries).not.toHaveBeenCalled();
    expect(svc.getEntriesByStatus).not.toHaveBeenCalled();
  });

  it('posted uses the paginated posted query', async () => {
    await runWith('posted');
    expect(svc.getPostedEntries).toHaveBeenCalledTimes(1);
    expect(svc.getDraftEntries).not.toHaveBeenCalled();
    expect(svc.getEntriesByStatus).not.toHaveBeenCalled();
  });

  it('reversed does NOT fall back to posted', async () => {
    await runWith('reversed');
    // The defect: this branch used to call getPostedEntries.
    expect(svc.getPostedEntries).not.toHaveBeenCalled();
    expect(svc.getEntriesByStatus).toHaveBeenCalledWith('reversed');
  });

  it('the "all" filter (no status) is not posted-only', async () => {
    await runWith(undefined);
    // The defect: this branch used to call getPostedEntries.
    expect(svc.getPostedEntries).not.toHaveBeenCalled();
    expect(svc.getEntriesByStatus).toHaveBeenCalledWith(undefined);
  });

  it('the hook returns the entries the chosen query produced', async () => {
    const reversedEntry = { id: 'JE-9', status: 'reversed' } as JournalEntry;
    svc.getEntriesByStatus.mockResolvedValue([reversedEntry]);
    const result = await runWith('reversed');
    // A reversed entry is now actually reachable from the UI.
    expect(result.current.data?.data).toEqual([reversedEntry]);
  });

  it('a source filter reads the complete status set instead of one page', async () => {
    // No deployed (status, sourceModule) index exists, so the source filter
    // must not be applied to a single loaded page (it used to hide matches on
    // later pages). It reads the full status set and filters in the page.
    const { result } = renderHook(
      () => useJournalEntries({ status: 'posted', sourceModule: 'production', pageSize: 20 }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(svc.getPostedEntries).not.toHaveBeenCalled();
    expect(svc.getEntriesByStatus).toHaveBeenCalledWith();
  });
});
