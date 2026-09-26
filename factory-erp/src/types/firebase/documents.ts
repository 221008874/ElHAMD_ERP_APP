import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export const DOCUMENT_RETENTION_CLASSES = [
  'transient',
  'operational',
  'statutory',
  'permanent',
] as const;

export type DocumentRetentionClass = (typeof DOCUMENT_RETENTION_CLASSES)[number];

export const MIN_DOCUMENT_VERSION = 1;

export interface DocumentRecord extends Timestamps {
  id: string;
  name: string;
  type: string;
  url: string;
  repositoryPath: string;
  mimeType: string;
  size: number;
  module: string;
  referenceType: string;
  referenceId: string;
  uploadedBy: string;
  /** Supersedes the unversioned uploads: 1 for the first revision, +1 per replacement. */
  version: number;
  /** How long the governed copy must be kept. */
  retentionClass: DocumentRetentionClass;
  /** Set when the retention class is time-bound; absent for `permanent`. */
  expiresAt?: Timestamp;
  /** Who signed the document, and when. */
  signedBy?: string;
  signedAt?: Timestamp;
  /** Who approved the document for release, and when. */
  approvedBy?: string;
  approvedAt?: Timestamp;
}

export interface DocumentCreate {
  name: string;
  type: string;
  url: string;
  repositoryPath: string;
  mimeType: string;
  size: number;
  module: string;
  referenceType: string;
  referenceId: string;
  version?: number;
  retentionClass?: DocumentRetentionClass;
  expiresAt?: Timestamp;
}
