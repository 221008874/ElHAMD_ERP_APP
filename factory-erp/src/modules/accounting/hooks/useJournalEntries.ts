import { useQuery } from '@tanstack/react-query';
import { journalService } from '../../../services/JournalService';
import type { JournalSourceModule } from '../../../types/firebase/journal_entries';

export function useJournalEntries(params: {
  status?: 'draft' | 'posted' | 'reversed';
  sourceModule?: JournalSourceModule;
  search?: string;
} = {}) {
  return useQuery({
    queryKey: ['journalEntries', params],
    queryFn: async () => {
      if (params.status === 'draft') {
        return journalService.getDraftEntries();
      }
      return journalService.getPostedEntries();
    },
  });
}

export function useProductionJournalEntries() {
  return useQuery({
    queryKey: ['journalEntries', 'production'],
    queryFn: async () => {
      const all = await journalService.getPostedEntries();
      return all.filter((e) => e.sourceModule === 'production');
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
