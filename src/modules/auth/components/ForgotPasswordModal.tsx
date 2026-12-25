import { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { forgotPasswordSchema, type ForgotPasswordFormData } from '../../../schemas/authSchema';
import { createPortal } from 'react-dom';
import { authService } from '../../../services/AuthService';
import {
  pushModal,
  popModal,
  isTopModal,
  createModalId,
  type ModalId,
} from '../../../lib/modalStack';
import { toUserMessage } from '../../../lib/errorMessages';

interface ForgotPasswordModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function ForgotPasswordModal({ open, onOpenChange }: ForgotPasswordModalProps) {
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const uid = useId();
  const titleId = `forgot-password-title-${uid}`;

  const { register, handleSubmit, formState: { errors }, reset } = useForm<ForgotPasswordFormData>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: '' },
  });

  const handleClose = () => {
    if (isSending) return;
    onOpenChange(false);
  };

  const onSubmit = async (data: ForgotPasswordFormData) => {
    setError(null);
    setIsSending(true);
    try {
      const { db } = await import('../../../lib/firebase');
      const { collection, query, where, getDocs, addDoc, serverTimestamp, Timestamp } = await import('firebase/firestore');
      const requestsRef = collection(db, 'password_reset_requests');

      // Rate limit: one request per day per email
      const oneDayAgo = new Date();
      oneDayAgo.setHours(oneDayAgo.getHours() - 24);
      const recentQuery = query(
        requestsRef,
        where('email', '==', data.email),
        where('requestedAt', '>=', Timestamp.fromDate(oneDayAgo)),
      );
      const recentSnap = await getDocs(recentQuery);
      if (!recentSnap.empty) {
        setError('لقد تم إرسال طلب بالفعل. يُسمح بطلب واحد فقط كل 24 ساعة.');
        setIsSending(false);
        return;
      }

      await addDoc(requestsRef, {
        email: data.email,
        status: 'pending',
        requestedAt: serverTimestamp(),
        adminEmail: 'bedoboda22222@gmail.com',
      });
      setSent(true);
    } catch (err) {
      setError(toUserMessage(err, { fallback: 'تعذر إرسال طلب إعادة التعيين.' }));
    } finally {
      setIsSending(false);
    }
  };

  const handleDialogClose = () => {
    reset();
    setError(null);
    setSent(false);
    onOpenChange(false);
  };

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
    <div className="stitch-warm fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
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
        className="relative z-50 flex max-h-[85dvh] w-full max-w-md flex-col rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface shadow-xl dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
      >
        {/* `shrink-0` header; `min-w-0` + `truncate` + `title` on the title so
            the fixed 40px close button can never be pushed off the panel edge. */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-light-outline-variant px-6 py-4 dark:border-dark-outline-variant">
          <div className="min-w-0">
            <h2 id={titleId} title="إعادة تعيين كلمة المرور" className="truncate font-warm-headline text-warm-headline-sm leading-snug">
              إعادة تعيين كلمة المرور
            </h2>
          </div>
          <button
            onClick={handleClose}
            disabled={isSending}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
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
              <div className="rounded-warm bg-light-secondary-container p-4 font-warm-body text-warm-body-sm text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
                تم إرسال طلب إعادة تعيين كلمة المرور إلى المسؤول.
                <br />
                سيقوم المسؤول بتعيين كلمة مرور جديدة وإرسالها إليك.
              </div>
              <div className="flex justify-end">
                <button
                  onClick={handleDialogClose}
                  className="inline-flex h-10 items-center justify-center rounded-warm bg-light-primary px-4 py-2 font-warm-label text-warm-label-md text-light-on-primary hover:bg-light-primary-container hover:text-light-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:hover:text-dark-on-primary-container"
                >
                  تم
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              {error && (
                <div role="alert" className="rounded-warm bg-light-error-container p-3 font-warm-body text-warm-body-sm text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
                  {error}
                </div>
              )}

              <div className="space-y-2">
                <label htmlFor="reset-email" className="font-warm-label text-warm-label-md leading-snug text-light-on-surface dark:text-dark-on-surface">
                  عنوان البريد الإلكتروني
                </label>
                <input
                  id="reset-email"
                  ref={emailRef}
                  type="email"
                  {...register('email')}
                  className="flex h-11 w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 font-warm-mono text-warm-mono-md text-light-on-surface placeholder:text-light-on-surface-variant/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/30 disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant/70"
                  placeholder="name@example.com"
                  autoComplete="email"
                />
                {errors.email && (
                  <p className="text-warm-body-sm text-light-error dark:text-dark-error">{errors.email.message}</p>
                )}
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
                  className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-transparent px-4 py-2 font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/30 disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSending}
                  className="inline-flex h-10 flex-1 items-center justify-center whitespace-nowrap rounded-warm bg-light-primary px-4 py-2 font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container hover:text-light-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:hover:text-dark-on-primary-container sm:flex-none"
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
