import { useNavigate } from 'react-router-dom';
import { useEffect } from 'react';
import { rawErrorMessage, toUserMessage } from '../../lib/errorMessages';

function isChunkLoadError(error: unknown): boolean {
  // The RAW message, deliberately: this classifies the failure, it does not
  // display it. `toUserMessage` would translate the loader text into Arabic and
  // the patterns below would never match, so neither the specific copy nor the
  // one-shot reload would ever fire.
  const msg = rawErrorMessage(error) ?? '';
  return /dynamically imported module|Failed to fetch dynamically|Loading chunk/i.test(msg);
}

export function RouteError({ error }: { error?: unknown }) {
  const navigate = useNavigate();

  useEffect(() => {
    // A route render error was previously not recorded anywhere at all — it was
    // displayed and then forgotten, so it could never reach support. The
    // console is the record; the screen stays Arabic.
    console.error('[RouteError] Uncaught route render error:', error);
  }, [error]);

  useEffect(() => {
    if (!isChunkLoadError(error)) return;
    const key = 'route-error-reloaded';
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    window.location.reload();
  }, [error]);

  // A failed lazy chunk is the one route error with a known, specific cause and
  // a known fix (reload to fetch the new bundle), so it gets its own copy rather
  // than a generic fallback. Everything else gets the honest Arabic message.
  const message = isChunkLoadError(error)
    ? 'تعذّر تحميل الشاشة المطلوبة. تم تحديث الصفحة تلقائياً، وإن لم تظهر الشاشة أعد المحاولة.'
    : toUserMessage(error, {
        fallback: 'تعذّر عرض هذه الشاشة بسبب خطأ في النظام. لم يتم حفظ أي بيانات.',
        context: 'RouteError',
      });

  return (
    // `p-4 sm:p-8` (audit D18): a flat `p-8` left 192px of usable width at 320px.
    <div className="flex min-h-[60vh] flex-col items-center justify-center bg-light-surface-container-lowest dark:bg-dark-surface-container p-4 sm:p-8">
      <div className="w-full max-w-md space-y-6 text-center">
        <div className="mx-auto w-fit rounded-full bg-light-error-container dark:bg-dark-error-container p-4">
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
            className="text-light-error dark:text-dark-error"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        </div>

        <div className="space-y-2">
          <h1 className="text-xl font-semibold">تعذّر عرض هذه الشاشة</h1>
          <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{message}</p>
        </div>

        <div className="rounded-warm bg-light-surface-container dark:bg-dark-surface-container-high p-4 text-start">
          <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إذا تكرر هذا الخطأ، تواصل مع مدير النظام واذكر اسم الشاشة التي ظهرت فيها المشكلة.
          </p>
        </div>

        <div className="flex justify-center">
          <button
            onClick={() => navigate(0)}
            className="inline-flex items-center justify-center whitespace-nowrap rounded-warm bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-medium text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-container dark:hover:bg-dark-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            حاول مرة أخرى
          </button>
        </div>
      </div>
    </div>
  );
}
