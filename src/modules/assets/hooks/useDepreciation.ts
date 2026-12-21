import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { depreciationService } from '../../../services/DepreciationService';

export function useDepreciationRuns(params: { period?: string; status?: string } = {}) {
  return useQuery({
    queryKey: ['depreciationRuns', params],
    queryFn: () => depreciationService.listRuns(params),
  });
}

export function useDepreciationRun(id: string) {
  return useQuery({
    queryKey: ['depreciationRun', id],
    queryFn: () => depreciationService.getById(id),
    enabled: !!id,
  });
}

export function useCreateDepreciationRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof depreciationService.createRun>[0]) => depreciationService.createRun(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['depreciationRuns'] }),
  });
}

export function usePostDepreciationRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => depreciationService.postRun(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['depreciationRuns'] }),
  });
}

export function useReverseDepreciationRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => depreciationService.reverseRun(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['depreciationRuns'] }),
  });
}

export function useCalculateDepreciationLines() {
  return useMutation({
    mutationFn: (data: { assetIds?: string[]; period: string }) =>
      depreciationService.calculateLines(data),
  });
}
