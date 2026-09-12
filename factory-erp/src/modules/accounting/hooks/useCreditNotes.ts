import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { creditNoteService } from '../../../services/CreditNoteService';
import { useAuthStore } from '../../../stores/authStore';

export function useCreditNotes() {
  return useQuery({
    queryKey: ['creditNotes'],
    queryFn: () => creditNoteService.getAll(),
  });
}

export function useCreateCreditNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof creditNoteService.createCreditNote>[0]) => creditNoteService.createCreditNote(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['creditNotes'] }),
  });
}

export function usePostCreditNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => creditNoteService.postCreditNote(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['creditNotes'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['payments'] });
    },
  });
}

export function useCancelCreditNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => creditNoteService.cancelCreditNote(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['creditNotes'] }),
  });
}
