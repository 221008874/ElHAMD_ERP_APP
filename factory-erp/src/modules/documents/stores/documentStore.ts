import { create } from 'zustand';
import { documentService } from '../../../services/DocumentService';

interface UploadState {
  currentFile: File | null;
  isUploading: boolean;
  isDownloading: boolean;
  isDeleting: boolean;
  previewContent: string | null;
  previewMimeType: string;
  setCurrentFile: (file: File | null) => void;
  clearCurrentFile: () => void;
  uploadDocument: (params: { file: File; module: string; referenceType: string; referenceId: string; userId: string; userEmail: string }) => Promise<void>;
  downloadDocument: (id: string, userId: string, userEmail: string) => Promise<void>;
  deleteDocument: (id: string, userId: string, userEmail: string) => Promise<void>;
  setPreview: (content: string, mimeType: string) => void;
  clearPreview: () => void;
  setUploading: (loading: boolean) => void;
  setDownloading: (loading: boolean) => void;
  setDeleting: (loading: boolean) => void;
}

export const useDocumentStore = create<UploadState>((set) => ({
  currentFile: null,
  isUploading: false,
  isDownloading: false,
  isDeleting: false,
  previewContent: null,
  previewMimeType: '',

  setCurrentFile: (file) => set({ currentFile: file }),
  clearCurrentFile: () => set({ currentFile: null }),

  uploadDocument: async ({ file, module, referenceType, referenceId, userId, userEmail }) => {
    set({ isUploading: true });
    try {
      await documentService.upload(file, module, referenceType, referenceId, userId, userEmail);
    } finally {
      set({ isUploading: false });
    }
  },

  downloadDocument: async (id, userId, userEmail) => {
    set({ isDownloading: true });
    try {
      const result = await documentService.getDownloadUrl(id, userId, userEmail);
      set({ previewContent: result.content, previewMimeType: result.mimeType });
    } finally {
      set({ isDownloading: false });
    }
  },

  deleteDocument: async (id, userId, userEmail) => {
    set({ isDeleting: true });
    try {
      await documentService.deleteDocument(id, userId, userEmail);
    } finally {
      set({ isDeleting: false });
    }
  },

  setPreview: (content, mimeType) => set({ previewContent: content, previewMimeType: mimeType }),
  clearPreview: () => set({ previewContent: null, previewMimeType: '' }),

  setUploading: (loading) => set({ isUploading: loading }),
  setDownloading: (loading) => set({ isDownloading: loading }),
  setDeleting: (loading) => set({ isDeleting: loading }),
}));