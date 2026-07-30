import { makeEntityHooks } from '../../../hooks/useEntityData';
import { documentService } from '../../../services/DocumentService';
import type { DocumentRecord } from '../../../types/firebase/documents';

export const { useList: useDocumentList, useById: useDocument, useCreate: useCreateDocument, useUpdate: useUpdateDocument, useDelete: useDeleteDocument } = makeEntityHooks<DocumentRecord>(documentService, 'documents');