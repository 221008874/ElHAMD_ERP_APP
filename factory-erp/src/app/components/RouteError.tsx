import { useNavigate } from 'react-router-dom';
import { useEffect } from 'react';

function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /dynamically imported module|Failed to fetch dynamically|Loading chunk/i.test(msg);
}

export function RouteError({ error }: { error?: unknown }) {
  const navigate = useNavigate();

  useEffect(() => {
    if (!isChunkLoadError(error)) return;
    const key = 'route-error-reloaded';
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    window.location.reload();
  }, [error]);

  const message = error instanceof Error ? error.message : 'حدث خطأ غير متوقع';

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center bg-background p-8">
      <div className="w-full max-w-md space-y-6 text-center">
        <div className="mx-auto w-fit rounded-full bg-destructive/10 p-4">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="48"
            height="48"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-destructive"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        </div>

        <div className="space-y-2">
          <h1 className="text-xl font-semibold tracking-tight">حدث خطأ ما</h1>
          <p className="text-sm text-muted-foreground">
            حدث خطأ غير متوقع أثناء عرض هذه الصفحة. يرجى المحاولة مرة أخرى أو الاتصال بالدعم.
          </p>
        </div>

        <div className="rounded-md bg-muted p-4 text-start">
          <p className="break-all font-mono text-xs text-muted-foreground">{message}</p>
        </div>

        <button
          onClick={() => navigate(0)}
          className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          حاول مرة أخرى
        </button>
      </div>
    </div>
  );
}
