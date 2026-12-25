import { useCallback, useEffect, useRef } from 'react';
import { pushModal, popModal, isTopModal, createModalId } from '../../lib/modalStack';

interface DocumentPreviewProps {
  mimeType: string;
  content: string;
  fileName: string;
  onClose: () => void;
  /** Optional: keeps "download" available from the preview itself. */
  onDownload?: () => void;
}

/** Text-like types that can be shown verbatim instead of "unsupported". */
function isTextLike(mimeType: string): boolean {
  const value = mimeType.toLowerCase();
  return value.startsWith('text/') || value === 'application/json' || value === 'application/xml' || value === 'application/csv';
}

/**
 * Decode base64 UTF-8 text.
 *
 * `atob` yields one char per BYTE, so Arabic text (multi-byte UTF-8) must go
 * through TextDecoder on the byte array; decoding the atob string directly
 * would render mojibake.
 */
function decodeBase64Text(content: string): string {
  const binary = atob(content);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function getFileIcon(mimeType: string): string {
  if (mimeType.toLowerCase().includes('pdf')) return 'pdf';
  if (mimeType.includes('word')) return 'docx';
  if (mimeType.includes('sheet')) return 'xlsx';
  if (mimeType.includes('png') || mimeType.includes('jpeg')) return 'image';
  if (isTextLike(mimeType)) return 'txt';
  return 'file';
}

export function DocumentPreview({ mimeType, content, fileName, onClose, onDownload }: DocumentPreviewProps) {
  const dataUrl = `data:${mimeType};base64,${content}`;
  const icon = getFileIcon(mimeType);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    // Register on the modal stack for the same reason `DetailsDrawer` does
    // (see src/lib/modalStack.ts): `DocumentList` renders this overlay AND a
    // `DocumentActions` ConfirmDialog per row, so a delete-confirm can be open
    // above the preview. Without `isTopModal` the two document-level keydown
    // listeners would BOTH act on one Escape and close both layers.
    // `pushModal` also brings the reference-counted body scroll lock.
    const id = createModalId();
    pushModal(id);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (!isTopModal(id)) return;
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    // Focus the close button: this overlay has `role="dialog"`-like modal
    // behaviour but never moved focus into itself.
    const timer = setTimeout(() => {
      if (isTopModal(id)) closeButtonRef.current?.focus();
    }, 0);
    return () => {
      document.removeEventListener('keydown', onKey);
      clearTimeout(timer);
      popModal(id);
      previouslyFocused?.focus?.();
    };
  }, []);

  const handleBackdropClick = useCallback((e: React.MouseEvent) => {
    if (e.target === e.currentTarget) onClose();
  }, [onClose]);

  const isImage = mimeType.startsWith('image/');
  const isPdf = mimeType.toLowerCase().includes('pdf');
  const isText = isTextLike(mimeType);
  let text = '';
  if (isText) {
    try {
      text = decodeBase64Text(content);
    } catch {
      text = 'تعذّر قراءة محتوى الملف كنص.';
    }
  }

  return (
    // `p-2 sm:p-4`: the 16px inset on both sides of a 320px viewport left a
    // 288px sheet for a PDF/image preview, and this is the same overlay the
    // shared dialogs use.
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 backdrop-blur-sm sm:p-4"
      onClick={handleBackdropClick}
    >
      <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-xl dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
        {/* `min-w-0` on the title group + `shrink-0` on the close button. The
            name is a raw FILENAME (`DocumentsPage` passes it straight through)
            and is `truncate`d with a fixed `max-w-md`, so a long name pushed
            the close button — the panel's only dismissal control — off the
            header. `title` keeps the full name recoverable. */}
        <div className="flex items-center justify-between gap-2 border-b border-light-outline-variant bg-light-surface-container-low px-4 py-3 dark:border-dark-outline-variant dark:bg-dark-surface-container-high">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-warm bg-light-surface-container text-[10px] font-bold uppercase text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
              {icon}
            </span>
            <span className="min-w-0 truncate font-warm-label text-warm-label-lg" title={fileName}>{fileName}</span>
          </div>
          <button
            ref={closeButtonRef}
            onClick={onClose}
            aria-label="إغلاق"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <div className="flex-1 overflow-auto p-4">
          {isImage ? (
            <img
              src={dataUrl}
              alt={fileName}
              className="mx-auto max-h-[70vh] rounded object-contain"
            />
          ) : isPdf ? (
            <iframe
              src={dataUrl}
              title={fileName}
              className="h-[70vh] w-full rounded border"
            />
          ) : isText ? (
            /* `dir="auto"` lets an Arabic CSV read right-to-left while a
               machine log stays left-to-right, without guessing. */
            <pre
              dir="auto"
              className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-warm border border-light-outline-variant bg-light-surface-container-lowest p-3 font-warm-mono text-warm-mono-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
            >
              {text}
            </pre>
          ) : (
            <div className="flex flex-col items-center justify-center py-16 text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="mb-4">
                <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
              <p className="text-sm">معاينة هذا النوع من الملفات غير متاحة</p>
              <p className="mt-1 text-xs">استخدم زر التحميل للفتح في التطبيق الأصلي</p>
              {onDownload && (
                <button
                  type="button"
                  onClick={onDownload}
                  className="mt-4 inline-flex min-h-[44px] items-center gap-1 rounded-warm bg-light-primary px-4 font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
                >
                  تحميل الملف
                </button>
              )}
            </div>
          )}
        </div>
        {onDownload && (isImage || isPdf || isText) && (
          <div className="flex justify-end border-t border-light-outline-variant px-4 py-2 dark:border-dark-outline-variant">
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-warm border border-light-outline-variant px-3 font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
            >
              تحميل
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
