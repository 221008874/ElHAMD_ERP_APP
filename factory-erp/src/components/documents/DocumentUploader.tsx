import { useState, useRef, useCallback } from 'react';
import { cn } from '../../lib/utils';

const ALLOWED_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/png',
  'image/jpeg',
];

const ALLOWED_EXTENSIONS = '.pdf,.docx,.xlsx,.png,.jpg,.jpeg';
// Must stay under the server cap (api/documents/upload.ts, 3 MB on Vercel Hobby).
const MAX_SIZE_MB = 3;
const MAX_SIZE = MAX_SIZE_MB * 1024 * 1024;

interface DocumentUploaderProps {
  onUpload: (file: File) => Promise<void>;
  isLoading?: boolean;
  error?: string | null;
}

export function DocumentUploader({ onUpload, isLoading, error }: DocumentUploaderProps) {
  const [dragOver, setDragOver] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const validateFile = useCallback((file: File): string | null => {
    if (!ALLOWED_TYPES.includes(file.type)) {
      return `نوع الملف غير مدعوم. المسموح: ${ALLOWED_EXTENSIONS}`;
    }
    if (file.size > MAX_SIZE) {
      return `الملف كبير جداً. الحد الأقصى ${MAX_SIZE_MB} ميجابايت.`;
    }
    return null;
  }, []);

  const handleFile = useCallback(async (file: File) => {
    setLocalError(null);
    const validationError = validateFile(file);
    if (validationError) {
      setLocalError(validationError);
      return;
    }
    await onUpload(file);
  }, [onUpload, validateFile]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }, [handleFile]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback(() => {
    setDragOver(false);
  }, []);

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    if (inputRef.current) inputRef.current.value = '';
  }, [handleFile]);

  const displayError = localError ?? error;

  return (
    <div className="space-y-2">
      <div
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onClick={() => inputRef.current?.click()}
        className={cn(
          'flex cursor-pointer flex-col items-center justify-center rounded-warm-lg border-2 border-dashed p-8 transition-colors',
          dragOver
            ? 'border-primary bg-light-surface-container dark:bg-dark-surface-container-high'
            : 'border-muted-foreground/25 hover:border-muted-foreground/50',
          isLoading && 'pointer-events-none opacity-50',
        )}
      >
        {isLoading ? (
          <div className="flex flex-col items-center gap-2">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جاري الرفع...</p>
          </div>
        ) : (
          <>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mb-2 text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <p className="text-sm font-medium">
              أسقط ملف هنا أو انقر للتصفح
            </p>
            <p className="mt-1 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
              PDF, DOCX, XLSX, PNG, JPG &mdash; حد أقصى {MAX_SIZE_MB} ميجابايت
            </p>
          </>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={ALLOWED_EXTENSIONS}
        onChange={handleInputChange}
        className="hidden"
      />

      {displayError && (
        <p className="text-sm text-light-error dark:text-dark-error">{displayError}</p>
      )}
    </div>
  );
}
