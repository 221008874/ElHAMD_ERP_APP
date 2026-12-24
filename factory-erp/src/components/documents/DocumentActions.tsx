import { useState, useCallback } from 'react';
import { ConfirmDialog } from '../feedback/ConfirmDialog';

interface DocumentActionsProps {
  onDownload: () => Promise<void>;
  onDelete: () => Promise<void>;
  isDownloading?: boolean;
  isDeleting?: boolean;
}

export function DocumentActions({ onDownload, onDelete, isDownloading, isDeleting }: DocumentActionsProps) {
  const [deleteOpen, setDeleteOpen] = useState(false);

  const handleDownload = useCallback(async () => {
    await onDownload();
  }, [onDownload]);

  const handleDeleteConfirm = useCallback(async () => {
    await onDelete();
    setDeleteOpen(false);
  }, [onDelete]);

  return (
    <>
      {/* `flex-wrap` (canonical decision 8: every flex row of buttons wraps) and
          `whitespace-nowrap` on the labels. These are 28px icon buttons inside a
          table row that is itself inside `overflow-x-auto`; a non-wrapping pair
          beside a long file name forced the row wider. */}
      <div className="flex flex-wrap items-center gap-1">
        <button
          onClick={handleDownload}
          disabled={isDownloading}
          className="inline-flex h-7 items-center justify-center whitespace-nowrap rounded-warm px-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          title="تحميل"
          aria-label="تحميل"
        >
          {isDownloading ? (
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          )}
        </button>
        <button
          onClick={() => setDeleteOpen(true)}
          disabled={isDeleting}
          className="inline-flex h-7 items-center justify-center whitespace-nowrap rounded-warm px-2 text-xs text-light-error dark:text-dark-error hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          title="حذف"
          aria-label="حذف"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
          </svg>
        </button>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="حذف المستند"
        description="سيتم حذف هذا المستند نهائياً من GitHub. هل تريد المتابعة?"
        variant="destructive"
        confirmLabel="حذف"
        onConfirm={handleDeleteConfirm}
        isLoading={isDeleting}
      />
    </>
  );
}
