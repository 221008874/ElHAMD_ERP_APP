import { makeEntityHooks } from './useEntityData';
import { locationsService } from '../services/LocationsService';
import type { Location } from '../types/firebase/locations';

export const { useList: useLocationList, useById: useLocation, useCreate: useCreateLocation, useUpdate: useUpdateLocation, useDelete: useDeleteLocation } = makeEntityHooks<Location>(locationsService, 'locations');
