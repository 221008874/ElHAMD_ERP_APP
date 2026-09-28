import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export type StageStatus = 'pending' | 'in_progress' | 'completed' | 'skipped' | 'failed';

export interface ProductionStage extends Timestamps {
  id: string;
  productionOrderId: string;
  orderNumber: string;
  routingId: string;
  stepNumber: number;
  name: string;
  workCenterId: string;
  workCenterName?: string;
  status: StageStatus;
  // Stored as a Firestore Timestamp: `serverTimestamp()` produces one, and
  // Firestore serialises a `Date` to one. Declaring these as `Date` made the
  // type a lie and would break any consumer that trusted it (e.g.
  // `.toISOString()`). Only `ProductionOrderDetailPage` reads them and it takes
  // `unknown`, so nothing depends on the wrong declaration.
  startedAt?: Timestamp;
  completedAt?: Timestamp;
  assignedTo?: string;
  assignedToName?: string;
  quantityStarted: number;
  quantityCompleted: number;
  quantityScrapped: number;
  /** Planned minutes snapshotted from the routing step at stage creation. Absent on pre-snapshot stages. */
  plannedSetupTimeMinutes?: number;
  plannedRunTimeMinutes?: number;
  actualSetupTimeMinutes?: number;
  actualRunTimeMinutes?: number;
  actualQueueTimeMinutes?: number;
  machineId?: string;
  operatorNotes?: string;
  supervisorNotes?: string;
  qualityStatus?: 'pending' | 'passed' | 'failed';
  defectCount?: number;
  downtimeMinutes?: number;
  downtimeReason?: string;
}

export interface ProductionStageCreate {
  productionOrderId: string;
  orderNumber: string;
  routingId: string;
  stepNumber: number;
  name: string;
  workCenterId: string;
  workCenterName?: string;
  plannedSetupTimeMinutes?: number;
  plannedRunTimeMinutes?: number;
}

export interface ProductionStageUpdate {
  status?: StageStatus;
  // Stored as a Firestore Timestamp: `serverTimestamp()` produces one, and
  // Firestore serialises a `Date` to one. Declaring these as `Date` made the
  // type a lie and would break any consumer that trusted it (e.g.
  // `.toISOString()`). Only `ProductionOrderDetailPage` reads them and it takes
  // `unknown`, so nothing depends on the wrong declaration.
  startedAt?: Timestamp;
  completedAt?: Timestamp;
  assignedTo?: string;
  assignedToName?: string;
  quantityStarted?: number;
  quantityCompleted?: number;
  quantityScrapped?: number;
  plannedSetupTimeMinutes?: number;
  plannedRunTimeMinutes?: number;
  actualSetupTimeMinutes?: number;
  actualRunTimeMinutes?: number;
  actualQueueTimeMinutes?: number;
  operatorNotes?: string;
  supervisorNotes?: string;
  qualityStatus?: 'pending' | 'passed' | 'failed';
  defectCount?: number;
  downtimeMinutes?: number;
  downtimeReason?: string;
}

export interface ProductionStageListParams {
  productionOrderId?: string;
  status?: StageStatus;
  workCenterId?: string;
  limit?: number;
  search?: string;
}
