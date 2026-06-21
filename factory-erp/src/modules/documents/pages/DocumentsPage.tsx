import { useState, useCallback } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { useDocumentList, useDocument, useCreateDocument, useUpdateDocument, useDeleteDocument } from '../hooks/useDocuments';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DocumentUploader } from '../../../components/documents/DocumentUploader';
import { useDocumentStore } from '../stores/documentStore';
import type { DocumentRecord } from '../../../types/firebase/documents';
import { documentService } from '../../../services/DocumentService';

export default function DocumentsPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [formOpen, setFormOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const pageSize = 20;
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('documents:write');

  const { data: listData, isLoading, error } = useDocumentList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
  });

  const { data: detailsDocument } = useDocument(detailsId);

  const createMutation = useCreateDocument();
  const updateMutation = useUpdateDocument();
  const deleteMutation = useDeleteDocument();

  const {
    currentFile, isUploading, isDownloading, isDeleting,
    setCurrentFile,
  } = useDocumentStore();

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
    setDeleteId(null);
  }, [deleteId, user, deleteMutation]);

  const handleUploadSelected = useCallback(async (file: File) => {
    setCurrentFile(file);
    setFormOpen(true);
  }, [setCurrentFile]);

  const handleFileUpload = useCallback(async (doc: DocumentRecord) => {
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    await documentService.deleteDocument(doc.id, userId, userEmail);
  }, [user]);

  const handleDownload = useCallback(async (doc: DocumentRecord) => {
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    const result = await documentService.getDownloadUrl(doc.id, userId, userEmail);
    const binaryStr = atob(result.content);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: result.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [user]);

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const detailsFields: DetailField[] = detailsDocument ? [
    { label: 'Name', value: detailsDocument.name },
    { label: 'Type', value: detailsDocument.type },
    { label: 'Module', value: detailsDocument.module },
    { label: 'Reference Type', value: detailsDocument.referenceType },
    { label: 'Reference ID', value: detailsDocument.referenceId },
    { label: 'Size', value: `${detailsDocument.size} bytes` },
    { label: 'Uploaded By', value: detailsDocument.uploadedBy },
    { label: 'Status', value: <StatusBadge status={detailsDocument.type ?? 'file'} /> },
    { label: 'Created', value: detailsDocument.createdAt?.toDate?.()?.toLocaleDateString() ?? '-' },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <EntityPageLayout
      title="Documents"
      description="Manage document uploads and storage"
      actions={canWrite ? <button onClick={() => { setCurrentFile(null); setFormOpen(true); }} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Upload Document</button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="Search documents..." />

      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : error ? (
        <p className="py-8 text-center text-sm text-destructive">
          Failed to load documents: {error.message}
        </p>
      ) : !listData?.data?.length ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No documents uploaded yet
        </p>
      ) : (
        <div className="space-y-1">
          {listData.data.map((doc: DocumentRecord) => (
            <div key={doc.id} className="flex items-center gap-3 rounded-md border px-3 py-2.5 text-sm">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded bg-muted text-[10px] font-bold text-muted-foreground">
                {doc.name.split('.').pop()?.toUpperCase() ?? 'FILE'}
              </span>
              <div className="flex-1 min-w-0">
                <p className="truncate font-medium">{doc.name}</p>
                <p className="text-xs text-muted-foreground truncate">
                  {doc.module}/{doc.referenceType}/{doc.referenceId}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleDownload(doc)}
                  disabled={isDownloading}
                  className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
                >
                  Download
                </button>
                {canWrite && (
                  <button
                    onClick={() => handleFileUpload(doc)}
                    disabled={isDeleting}
                    className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs text-destructive hover:bg-destructive/10 disabled:opacity-50"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={currentFile ? 'Upload Document' : 'Add Document Metadata'}
        isLoading={isUploading || mutationLoading}
      >
        <DocumentUploader onUpload={handleUploadSelected} isLoading={isUploading} error={null} />
        {currentFile && (
          <div className="rounded-lg border p-3">
            <p className="text-sm font-medium">{currentFile.name}</p>
            <p className="text-xs text-muted-foreground">{(currentFile.size / 1024 / 1024).toFixed(2)} MB</p>
          </div>
        )}
      </FormDialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="Delete Document"
        description="This will permanently delete the document from GitHub. Continue?"
        variant="destructive"
        confirmLabel="Delete"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsDocument?.name ?? 'Document Details'}
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
