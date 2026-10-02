import { useState, useEffect, useId, useRef, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { authService } from '../../../services/AuthService';
import { toUserMessage } from '../../../lib/errorMessages';
import {
  pushModal,
  popModal,
  isTopModal,
  createModalId,
  type ModalId,
} from '../../../lib/modalStack';

interface ForgotPasswordModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function ForgotPasswordModal({ open, onOpenChange }: ForgotPasswordModalProps) {
  const [email, setEmail] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const uid = useId();
  const titleId = `forgot-password-title-${uid}`;

  // Mirrored into refs so the Escape listener does not have to re-bind on every
  // render (callers pass an inline arrow, and `isSending` flips mid-flight).
  const closeHandlerRef = useRef(onOpenChange);
  const sendingRef = useRef(isSending);
  useEffect(() => {
    closeHandlerRef.current = onOpenChange;
    sendingRef.current = isSending;
  });

  /*
    Register in the SHARED modal stack (`src/lib/modalStack.ts`).

    This modal listens for Escape on `document`, and so does every other dialog
    in the app. Without a stack entry it was invisible to `isTopModal`, so one
    Escape press was seen by BOTH this modal and whatever sat above it and
    discarded two layers at once. Registering also brings the reference-counted
    body scroll lock, so the login page no longer scrolls underneath the
    overlay.
  */
  useEffect(() => {
    if (!open) return;
    const id: ModalId = createModalId();
    pushModal(id);
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const handleEscape = (e: KeyboardEvent) => {
      if (!isTopModal(id)) return;
      if (e.key !== 'Escape') return;
      // Honour the in-flight guard, matching the backdrop and the close button.
      if (sendingRef.current) return;
      closeHandlerRef.current(false);
    };
    document.addEventListener('keydown', handleEscape);

    // Initial focus: the dialog announced `role="dialog" aria-modal="true"` but
    // never moved focus into itself, so a keyboard user stayed on the login form
    // behind the overlay. The email field is the only sensible landing spot.
    const timer = window.setTimeout(() => {
      if (isTopModal(id)) emailRef.current?.focus();
    }, 0);

    return () => {
      document.removeEventListener('keydown', handleEscape);
      window.clearTimeout(timer);
      popModal(id);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  const handleClose = () => {
    if (isSending) return;
    onOpenChange(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSending(true);
    try {
      await authService.sendPasswordReset(email);
      setSent(true);
    } catch (err) {
      setError(toUserMessage(err, { fallback: 'تعذر إرسال بريد إعادة التعيين.' }));
    } finally {
      setIsSending(false);
    }
  };

  const handleDialogClose = () => {
    setEmail('');
    setError(null);
    setSent(false);
    onOpenChange(false);
  };

  if (!open) return null;

  return createPortal(
    // `p-2 sm:p-4`: a flat `p-4` cost 32px of a 320px viewport, leaving a 288px
    // panel — identical to the shared `FormDialog` / `ConfirmDialog` treatment.
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <div
        ref={overlayRef}
        className="fixed inset-0 bg-black/60 backdrop-blur-sm"
        onClick={handleClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        // `aria-labelledby`: the dialog announced `role="dialog"` with NO
        // accessible name at all, so a screen-reader user heard only "dialog".
        aria-labelledby={titleId}
        className="relative z-50 flex max-h-[85dvh] w-full max-w-md flex-col rounded-lg border bg-card text-card-foreground shadow-xl"
      >
        {/* `shrink-0` header; `min-w-0` + `truncate` + `title` on the title so
            the fixed 40px close button can never be pushed off the panel edge. */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b px-6 py-4">
          <div className="min-w-0">
            <h2 id={titleId} title="إعادة تعيين كلمة المرور" className="truncate text-lg font-semibold leading-snug">
              إعادة تعيين كلمة المرور
            </h2>
          </div>
          <button
            onClick={handleClose}
            disabled={isSending}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="إغلاق"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {sent ? (
            <div className="space-y-4">
              <div className="rounded-md bg-primary/10 p-4 text-sm text-primary">
                تم إرسال بريد إعادة تعيين كلمة المرور.
                <br />
                يرجى التحقق من بريدك الإلكتروني واتباع التعليمات.
              </div>
              <div className="flex justify-end">
                <button
                  onClick={handleDialogClose}
                  className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  تم
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div role="alert" className="rounded-md bg-destructive/15 p-3 text-sm text-destructive">
                  {error}
                </div>
              )}

              <div className="space-y-2">
                <label htmlFor="reset-email" className="text-sm font-medium leading-snug">
                  عنوان البريد الإلكتروني
                </label>
                <input
                  id="reset-email"
                  ref={emailRef}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  placeholder="name@example.com"
                  required
                  autoComplete="email"
                />
              </div>

              {/*
                `flex-wrap` + `flex-1 sm:flex-none` on the primary action. The
                row was `flex justify-end gap-3` with no wrap, so the long Arabic
                `إرسال بريد إعادة التعيين` label plus 32px of inline padding
                overflowed a 288px panel and pushed the actions out of the
                dialog — the user could neither send nor cancel.
              */}
              <div className="flex flex-wrap justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={isSending}
                  className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-md border border-input bg-background px-4 py-2 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSending || !email}
                  className="inline-flex h-10 flex-1 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground ring-offset-background transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:flex-none"
                >
                  {isSending ? (
                    <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  ) : (
                    'إرسال بريد إعادة التعيين'
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
