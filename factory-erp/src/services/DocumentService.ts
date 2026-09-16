import { where } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { COLLECTIONS } from '../constants/collections';
import { auth } from '../lib/firebase';
import type { DocumentRecord } from '../types/firebase/documents';

interface UploadResult {
  repositoryPath: string;
}

interface DownloadResult {
  content: string;
  mimeType: string;
  fileName: string;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  // Fail closed: never send an unauthenticated /api request. A missing token
  // means the session is gone — surface 401 immediately instead of letting
  // the server reject a bare request with a generic message.
  if (!auth.currentUser) {
    throw new Error('Not signed in (401): please sign in again');
  }
  try {
    const token = await auth.currentUser.getIdToken();
    if (!token) {
      throw new Error('Not signed in (401): please sign in again');
    }
    headers['Authorization'] = `Bearer ${token}`;
  } catch (err) {
    if (err instanceof Error && err.message.includes('(401)')) throw err;
    throw new Error('Session expired (401): please sign in again', { cause: err });
  }
  return headers;
}

export class DocumentService extends BaseEntityService<DocumentRecord> {
  private static instance: DocumentService;
  private readonly apiBase = '/api/documents';

  private constructor() {
    super(COLLECTIONS.DOCUMENTS);
  }

  static getInstance(): DocumentService {
    if (!DocumentService.instance) {
      DocumentService.instance = new DocumentService();
    }
    return DocumentService.instance;
  }

  async upload(
    file: File,
    module: string,
    referenceType: string,
    referenceId: string,
    userId: string,
    userEmail: string,
  ): Promise<DocumentRecord> {
    const base64 = await this.fileToBase64(file);
    const content = base64.split(',')[1] ?? base64;

    let response: Response;
    try {
      response = await fetch(`${this.apiBase}/upload`, {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          content,
          module,
          referenceType,
          referenceId,
        }),
      });
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : 'Network error during upload', { cause: err });
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({ error: response.statusText }));
      throw new Error(err.error ?? `Upload failed: ${response.statusText}`);
    }

    const uploadResult: UploadResult = await response.json();

    return this.createWithAudit({
      name: file.name,
      type: file.type,
      url: '',
      repositoryPath: uploadResult.repositoryPath,
      mimeType: file.type,
      size: file.size,
      module,
      referenceType,
      referenceId,
      uploadedBy: userId,
    }, userId, userEmail);
  }

  async getByReference(referenceType: string, referenceId: string): Promise<DocumentRecord[]> {
    return this.query({
      constraints: [
        where('deletedAt', '==', null),
        where('referenceType', '==', referenceType),
        where('referenceId', '==', referenceId),
      ],
      orderByField: 'createdAt',
    });
  }

  async deleteDocument(id: string, userId: string, userEmail: string): Promise<void> {
    const doc = await this.getById(id);
    if (!doc) throw new Error('Document not found');

    let response: Response;
    try {
      response = await fetch(`${this.apiBase}/delete`, {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({ repositoryPath: doc.repositoryPath }),
      });
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : 'Network error during delete', { cause: err });
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({ error: response.statusText }));
      throw new Error(err.error ?? `Delete failed: ${response.statusText}`);
    }

    try {
      await this.softDeleteWithAudit(id, userId, userEmail);
    } catch {
      console.warn(`GitHub delete succeeded but Firestore delete failed for doc ${id}. Orphaned metadata.`);
    }
  }

  async getDownloadUrl(id: string, userId: string, userEmail: string): Promise<DownloadResult> {
    const doc = await this.getById(id);
    if (!doc) throw new Error('Document not found');

    const params = new URLSearchParams({ path: doc.repositoryPath, name: doc.name });
    let response: Response;
    try {
      response = await fetch(`${this.apiBase}/download?${params}`, {
        headers: await getAuthHeaders(),
      });
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : 'Network error during download', { cause: err });
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({ error: response.statusText }));
      throw new Error(err.error ?? `Download failed: ${response.statusText}`);
    }

    let result: DownloadResult;
    try {
      result = await response.json();
    } catch {
      throw new Error('Failed to parse download response');
    }

    try {
      await this.audit('download', id, userId, userEmail, {
        fileName: doc.name,
        repositoryPath: doc.repositoryPath,
      });
    } catch {
      console.warn('Audit log failed for download');
    }

    return result;
  }

  private fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
  }
}

export const documentService = DocumentService.getInstance();
