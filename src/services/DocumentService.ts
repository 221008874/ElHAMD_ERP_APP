import { Timestamp } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import { getAuthHeaders } from '../lib/apiAuth';
import {
  DOCUMENT_RETENTION_CLASSES,
  MIN_DOCUMENT_VERSION,
  type DocumentRecord,
  type DocumentRetentionClass,
} from '../types/firebase/documents';
import { documentLifecycleSchema } from '../schemas/documentSchema';

interface UploadResult {
  repositoryPath: string;
}

interface DownloadResult {
  content: string;
  mimeType: string;
  fileName: string;
}

export const DEFAULT_DOCUMENT_RETENTION_CLASS: DocumentRetentionClass = 'operational';

export function validateDocumentLifecycle(input: {
  retentionClass?: string;
  version?: number;
  expiresAt?: Timestamp | null;
}): { retentionClass: DocumentRetentionClass; version: number; expiresAt?: Timestamp } {
  const retentionClass = input.retentionClass ?? DEFAULT_DOCUMENT_RETENTION_CLASS;
  const version = input.version ?? MIN_DOCUMENT_VERSION;
  const expiresAt = input.expiresAt ?? undefined;

  const parsed = documentLifecycleSchema.safeParse({
    retentionClass,
    version,
    ...(expiresAt ? { expiresAt } : {}),
  });

  if (!parsed.success) {
    const reason = parsed.error.issues.map((issue) => issue.message).join('، ');
    throw new Error(`بيانات دورة حياة المستند غير صالحة: ${reason}`);
  }

  return {
    retentionClass: parsed.data.retentionClass,
    version: parsed.data.version,
    ...(expiresAt ? { expiresAt } : {}),
  };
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
    options: { retentionClass?: DocumentRetentionClass; expiresAt?: Timestamp } = {},
  ): Promise<DocumentRecord> {
    // PHASE 5: the rules already require documents:write on the metadata row,
    // but the bytes land in the document store first, so the check has to come
    // before the first externally visible side effect, not after it.
    await AuthorizationService.requirePermission(Permissions.DOCUMENTS_WRITE);
    const lifecycle = validateDocumentLifecycle({
      retentionClass: options.retentionClass,
      version: MIN_DOCUMENT_VERSION,
      expiresAt: options.expiresAt,
    });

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
      ...lifecycle,
    }, userId, userEmail);
  }

  async setRetention(
    id: string,
    input: { retentionClass: DocumentRetentionClass; expiresAt?: Timestamp | null },
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.DOCUMENTS_WRITE);
    const existing = await this.getById(id);
    if (!existing) throw new Error('Document not found');
    if (existing.approvedBy) {
      throw new Error('A document that has been approved for release cannot change its retention class');
    }

    const lifecycle = validateDocumentLifecycle({
      retentionClass: input.retentionClass,
      version: existing.version,
      expiresAt: input.expiresAt,
    });

    await this.updateWithAudit(id, { retentionClass: lifecycle.retentionClass, ...(lifecycle.expiresAt ? { expiresAt: lifecycle.expiresAt } : {}), updatedBy: userId }, userId, userEmail);
  }

  async sign(id: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.DOCUMENTS_WRITE);
    const existing = await this.getById(id);
    if (!existing) throw new Error('Document not found');
    if (existing.signedBy && existing.signedBy !== userId) {
      throw new Error(`Document is already signed by ${existing.signedBy}`);
    }
    validateDocumentLifecycle({
      retentionClass: existing.retentionClass,
      version: existing.version,
      expiresAt: existing.expiresAt,
    });
    await this.updateWithAudit(id, { signedBy: userId, signedAt: Timestamp.now() }, userId, userEmail);
  }

  async approve(id: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.DOCUMENTS_WRITE);
    const existing = await this.getById(id);
    if (!existing) throw new Error('Document not found');
    if (!existing.signedBy) {
      throw new Error('A document must be signed before it can be approved for release');
    }
    validateDocumentLifecycle({
      retentionClass: existing.retentionClass,
      version: existing.version,
      expiresAt: existing.expiresAt,
    });
    await this.updateWithAudit(id, { approvedBy: userId, approvedAt: Timestamp.now() }, userId, userEmail);
  }

  isExpired(document: Pick<DocumentRecord, 'expiresAt' | 'retentionClass'>, now: Date = new Date()): boolean {
    if (!document.expiresAt) return false;
    if (document.retentionClass === 'permanent') return false;
    return document.expiresAt.toDate().getTime() <= now.getTime();
  }

  async deleteDocument(id: string, userId: string, userEmail: string): Promise<void> {
    // documents:write is the permission the rules use for every documents write
    // (there is no documents:delete); the lifecycle ends in a soft delete.
    await AuthorizationService.requirePermission(Permissions.DOCUMENTS_WRITE);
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
    } catch (err) {
      await this.recordIncompleteDelete(doc, id, userId, userEmail, err);
      throw new Error(
        'The file was removed from the document store but its record could not be removed, so the document is now orphaned. Retry the delete, or re-upload the file once the record is restored.',
        { cause: err },
      );
    }
  }

  private async recordIncompleteDelete(
    doc: DocumentRecord,
    id: string,
    userId: string,
    userEmail: string,
    err: unknown,
  ): Promise<void> {
    const details = {
      repositoryPath: doc.repositoryPath,
      fileDeleted: true,
      metadataDeleted: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    };

    try {
      await this.audit('delete-incomplete', id, userId, userEmail, details);
    } catch (auditErr) {
      console.error(
        `Could not audit the incomplete delete of doc ${id} (${doc.repositoryPath}).`,
        auditErr,
      );
    }
  }

  /**
   * Signed content of one document.
   *
   * `purpose` only decides the audit action: viewing a document in the app is
   * not a download, and the trail should say which one happened. Both are
   * privilege-bearing reads, so both require `documents:read`.
   */
  async getDownloadUrl(
    id: string,
    userId: string,
    userEmail: string,
    purpose: 'view' | 'download' = 'download',
  ): Promise<DownloadResult> {
    // Returning a signed URL is a privilege-bearing read, not a neutral one: it
    // hands the caller the bytes regardless of what the metadata row would let
    // them see, so documents:read is required before anything is looked up.
    await AuthorizationService.requirePermission(Permissions.DOCUMENTS_READ);
    const doc = await this.getById(id);
    if (!doc) throw new Error('Document not found');

    const actor = await this.resolveAuditActor(id, userId, userEmail);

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

    await this.audit(purpose === 'view' ? 'view' : 'download', id, actor.userId, actor.userEmail, {
      fileName: doc.name,
      repositoryPath: doc.repositoryPath,
    });

    return result;
  }

  private async resolveAuditActor(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<{ userId: string; userEmail: string }> {
    const provided = (userId ?? '').trim();
    if (provided) {
      return { userId: provided, userEmail: (userEmail ?? '').trim() };
    }

    try {
      const ctx = await AuthorizationService.resolveAuthContext();
      return { userId: ctx.userId, userEmail: ctx.userEmail || (userEmail ?? '').trim() };
    } catch (err) {
      console.error(
        `Download of doc ${id} refused: no audit actor. The audit trail requires the authenticated uid, so an unattributed download cannot be recorded.`,
        err,
      );
      throw new Error(
        'Download refused: the acting user could not be resolved, so the download would be unattributed in the audit trail.',
        { cause: err },
      );
    }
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

export const documentRetentionClasses = DOCUMENT_RETENTION_CLASSES;
export const documentService = DocumentService.getInstance();
