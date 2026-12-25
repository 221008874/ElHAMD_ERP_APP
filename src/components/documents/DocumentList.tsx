import { useMemo } from 'react';
import type { DocumentRecord } from '../../types/firebase/documents';
import { DocumentActions } from './DocumentActions';
import { DocumentPreview } from './DocumentPreview';
import { StatusBadge } from '../data-display/StatusBadge';
import { LoadingState } from '../feedback/LoadingState';
import { cn } from '../../lib/utils';
import { toUserMessage } from '../../lib/errorMessages';
import { AR_EG } from '../../lib/arLocale';

interface DocumentListProps {
  documents: DocumentRecord[];
  isLoading: boolean;
  error: Error | null;
  onDownload: (doc: DocumentRecord) => Promise<void>;
  onDelete: (doc: DocumentRecord) => Promise<void>;
  isDownloading?: boolean;
  isDeleting?: boolean;
  previewDoc: DocumentRecord | null;
  previewContent: string | null;
  previewMimeType: string;
  onPreviewClose: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileTypeIcon(mimeType: string): string {
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType.includes('word')) return 'DOCX';
  if (mimeType.includes('sheet')) return 'XLSX';
  if (mimeType.includes('png')) return 'PNG';
  if (mimeType.includes('jpeg')) return 'JPG';
  return 'FILE';
}

export function DocumentList({
  documents,
  isLoading,
  error,
  onDownload,
  onDelete,
  isDownloading,
  isDeleting,
  previewDoc,
  previewContent,
  previewMimeType,
  onPreviewClose,
}: DocumentListProps) {
  const formatDate = useMemo(() => {
    return (timestamp: unknown): string => {
      if (!timestamp) return '-';
      if (typeof timestamp === 'object' && timestamp !== null && 'toDate' in timestamp) {
        // ar-EG via arLocale (audit C15). A bare `toLocaleDateString()` follows
        // the BROWSER locale, so the same row read Latin digits on one machine
        // and Arabic-Indic on another.
        return (timestamp as { toDate: () => Date }).toDate().toLocaleDateString(AR_EG);
      }
      return String(timestamp);
    };
  }, []);

  if (isLoading) return <LoadingState />;

  if (error) {
    return (
      // The rejection is rendered through `toUserMessage`, not interpolated:
      // the query error was reaching the user as raw English (or a Firestore
      // code) inside an Arabic-only list.
      <p className="text-sm text-light-error dark:text-dark-error">
        {`فشل في تحميل المستندات: ${toUserMessage(error, { fallback: 'تعذّر تحميل المستندات.' })}`}
      </p>
    );
  }

  if (documents.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        لم يتم رفع أي مستندات بعد
      </p>
    );
  }

  return (
    <>
      <div className="space-y-1">
        {documents.map((doc) => (
          <div
            key={doc.id}
            // `flex-wrap`: the row is icon + name/size block + status pill +
            // actions. The actions did not shrink, so on a narrow row the name
            // column collapsed to a sliver and the file name became
            // unreadable. Wrapping lets the action pair drop to a second line
            // instead of squeezing the only identifying text in the row.
            className="flex flex-wrap items-center gap-3 rounded-warm border px-3 py-2.5 text-sm"
          >
            <span
              className={cn(
                'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-[10px] font-bold',
                doc.mimeType === 'application/pdf'
                  ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                  : doc.mimeType.includes('word')
                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                    : doc.mimeType.includes('sheet')
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                      : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400',
              )}
            >
              {getFileTypeIcon(doc.mimeType)}
            </span>

            <div className="min-w-0 flex-1">
              {/* `title` pairs with the `truncate`: a truncated FILENAME is
                  permanently unreadable, and the name is the only thing that
                  identifies the document in this list. */}
              <p className="truncate font-medium" title={doc.name}>{doc.name}</p>
              <div className="flex items-center gap-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <span>{formatFileSize(doc.size)}</span>
                <span aria-hidden="true">&middot;</span>
                <span className="truncate">{formatDate(doc.createdAt)}</span>
              </div>
            </div>

            <div className="shrink-0">
              <StatusBadge status={doc.type ?? doc.mimeType} className="hidden sm:inline-flex" />
            </div>

            <DocumentActions
              onDownload={() => onDownload(doc)}
              onDelete={() => onDelete(doc)}
              isDownloading={isDownloading}
              isDeleting={isDeleting}
            />
          </div>
        ))}
      </div>

      {previewDoc && previewContent && (
        <DocumentPreview
          mimeType={previewMimeType}
          content={previewContent}
          fileName={previewDoc.name}
          onClose={onPreviewClose}
        />
      )}
    </>
  );
}
