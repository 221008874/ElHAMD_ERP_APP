import type { Timestamps } from './common';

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
}
