import type { Timestamp } from 'firebase/firestore';
import type { BusinessDocumentAudit } from './business_document';
import type { Timestamps, LineItem, RequisitionStatus } from './common';

export interface PurchaseRequisition extends Timestamps, BusinessDocumentAudit {
  id: string;
  prNumber: string;
  /**
   * Display name of the requester — the human-readable identity shown in the
   * requisition list. Never a raw Firebase uid: the list renders it verbatim.
   * The uid lives in `requestedByUserId`.
   */
  requestedBy: string;
  /** Firebase uid of the requester, for ownership checks and notification fanout. */
  requestedByUserId?: string;
  department: string;
  status: RequisitionStatus;
  items: LineItem[];
  notes?: string;
  submittedBy?: string;
  submittedAt?: Timestamp;
  rejectedBy?: string;
  rejectedAt?: Timestamp;
  rejectionReason?: string;
}

export interface PurchaseRequisitionCreate {
  department: string;
  items: LineItem[];
  notes?: string;
}

export interface PurchaseRequisitionUpdate {
  status?: RequisitionStatus;
  items?: LineItem[];
  notes?: string;
  approvedBy?: string;
  approvedAt?: Timestamp;
  rejectedBy?: string;
  rejectedAt?: Timestamp;
  rejectionReason?: string;
}
