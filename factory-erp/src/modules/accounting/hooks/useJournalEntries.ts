import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { JournalService, journalService } from '../../../services/JournalService';
import type {
  JournalSourceModule,
  OpeningEntryCreate,
} from '../../../types/firebase/journal_entries';

export function useJournalEntries(params: {
  status?: 'draft' | 'posted' | 'reversed';
  sourceModule?: JournalSourceModule;
  search?: string;
  cursor?: unknown;
  pageSize?: number;
} = {}) {
  return useQuery({
    queryKey: ['journalEntries', params],
    queryFn: async () => {
      if (params.status === 'draft') {
        return journalService.getDraftEntries();
      }
      if (params.status === 'posted') {
        return journalService.getPostedEntries({
          cursor: params.cursor,
          pageSize: params.pageSize,
        });
      }
      // `reversed` and the "all" filter (status undefined) both used to fall
      // through to getPostedEntries, so reversed entries could never be seen and
      // "all" silently meant "posted only". They now honour the requested status.
      return journalService.getEntriesByStatus(params.status);
    },
    select: (data) => Array.isArray(data) ? data : data.data,
  });
}

export function useProductionJournalEntries(params: { cursor?: unknown; pageSize?: number } = {}) {
  return useQuery({
    queryKey: ['journalEntries', 'production', params],
    queryFn: async () => {
      const result = await journalService.getPostedEntries({
        cursor: params.cursor,
        pageSize: params.pageSize,
      });
      return result.data.filter((e) => e.sourceModule === 'production');
    },
  });
}

export function useJournalEntry(id: string) {
  return useQuery({
    queryKey: ['journalEntry', id],
    queryFn: () => journalService.getById(id),
    enabled: !!id,
  });
}

/** Thin UI wrappers over the existing JournalService actions (same payloads). */
export function usePostJournalEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => journalService.postEntry(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['journalEntries'] });
      qc.invalidateQueries({ queryKey: ['journalEntry'] });
    },
  });
}

export function useReverseJournalEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reversalDate }: { id: string; reversalDate: Date }) =>
      journalService.reverseEntry(id, reversalDate),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['journalEntries'] });
      qc.invalidateQueries({ queryKey: ['journalEntry'] });
    },
  });
}

/**
 * Every opening-balance entry, newest first.
 *
 * Opening entries carry a fixed `sourceDocumentId`, so this is one indexed query
 * (the same `sourceDocumentId + entryDate` shape the period-closing entry uses)
 * rather than a scan of the ledger filtered in the browser.
 */
export function useOpeningEntries() {
  return useQuery({
    queryKey: ['journalEntries', 'opening'],
    queryFn: () => journalService.getEntriesBySource(JournalService.OPENING_SOURCE_DOCUMENT_ID),
  });
}

/** Create a draft opening-balance entry (posting stays a separate step). */
export function useCreateOpeningEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: OpeningEntryCreate) => journalService.createOpeningDraft(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['journalEntries'] });
    },
  });
}
