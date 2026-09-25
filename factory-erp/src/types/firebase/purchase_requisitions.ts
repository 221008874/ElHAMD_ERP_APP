import type { Timestamp } from 'firebase/firestore';
import type { BusinessDocumentAudit } from './business_document';
import type { Timestamps, LineItem, RequisitionStatus } from './common';

export interface PurchaseRequisition extends Timestamps, BusinessDocumentAudit {
  id: string;
  prNumber: string;
  requestedBy: string;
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
  requestedBy: string;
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
