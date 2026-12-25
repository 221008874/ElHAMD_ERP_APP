import { useQuery } from '@tanstack/react-query';
import { rolesService } from '../services/RolesService';

export function useRoles() {
  return useQuery({
    queryKey: ['roles'],
    queryFn: () => rolesService.getAllRoles(),
  });
}
