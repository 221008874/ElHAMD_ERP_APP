import { useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import ForgotPasswordModal from '../components/ForgotPasswordModal';
import { ThemeToggle } from '../../../components/layout/ThemeToggle';

function MailIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {off ? (
        <>
          <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
          <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20" />
        </>
      ) : (
        <>
          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </>
      )}
    </svg>
  );
}

function LoginIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

const inputClass =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md py-gutter-sm font-warm-mono text-warm-mono-md text-light-on-surface transition-colors placeholder:text-light-on-surface-variant/70 focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/20 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant/70 dark:focus:border-dark-primary dark:focus:ring-dark-primary/20';

export default function LoginPage() {
  const { login, isLoading, error, clearError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearError();
    try {
      await login(email, password);
    } catch {
      // `authStore.login` sets the store error before rethrowing, so the red
      // box below already renders it. React does not await an onSubmit handler
      // and there is no window 'unhandledrejection' listener, so without this
      // catch every failed attempt produced an unhandled rejection in the
      // console. Swallowing here is safe precisely because the store owns the
      // message; the throw exists to abort the post-login navigation in
      // `useAuth`, not to reach the browser.
    }
  };

  return (
    <div className="stitch-warm flex min-h-[100dvh] flex-col bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Top utility bar */}
      <header className="flex w-full flex-wrap items-center justify-between gap-gutter-md border-b border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <div className="flex items-center gap-gutter-md">
          <div className="flex h-10 w-10 items-center justify-center rounded-warm bg-light-primary font-warm-headline text-warm-title-lg text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary" aria-hidden="true">
            ح
          </div>
          <div>
            <div className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">ELHAMD ERP</div>
            <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">مصنع الحمد للصناعات الهندسية</div>
          </div>
        </div>

        <ThemeToggle className="h-10 w-10 rounded-warm border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container-high dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high" />
      </header>

      <main className="flex flex-1 items-center justify-center p-gutter-lg sm:p-gutter-xl">
        <div className="grid w-full max-w-[960px] grid-cols-1 overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low lg:grid-cols-12">
          {/* Context panel (right side in RTL) */}
          <aside className="flex flex-col justify-between gap-gutter-xl border-b border-light-outline-variant bg-light-surface-container p-section dark:border-dark-outline-variant dark:bg-dark-surface-container lg:col-span-5 lg:border-b-0 lg:border-l">
            <div className="flex flex-col gap-gutter-lg">
              <span className="inline-flex items-center gap-gutter-xs self-start rounded-full bg-light-secondary-container px-gutter-sm py-gutter-xs text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
                <ShieldIcon />
                <span className="font-warm-label text-warm-label-sm">بوابة التشغيل الموحدة</span>
              </span>

              <h1 className="text-balance font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
                نظام إدارة موارد التصنيع والمخازن
              </h1>
              <p className="text-pretty font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                دخول موحّد للإدارة المالية، تخطيط الإنتاج، فحص الجودة، والمخازن. تُطبق صلاحيات الوصول تلقائياً حسب دورك الوظيفي وموقع العمل.
              </p>
            </div>

            <div className="flex flex-col gap-gutter-md border-t border-light-outline-variant pt-gutter-lg dark:border-dark-outline-variant">
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">الوصول</span>
                <span className="inline-flex items-center gap-gutter-xs font-warm-label text-warm-label-sm text-light-success dark:text-dark-success">
                  <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
                  حسب صلاحيات دورك
                </span>
              </div>
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">بيئة التشغيل</span>
                <span className="font-warm-mono text-warm-mono-sm text-light-on-surface dark:text-dark-on-surface" dir="ltr">
                  ELHAMD ERP
                </span>
              </div>
            </div>
          </aside>

          {/* Auth card */}
          <section className="flex flex-col justify-center p-section lg:col-span-7">
            <div className="flex flex-col gap-gutter-xl">
              <div>
                <h2 className="mb-gutter-xs font-warm-headline text-warm-headline-md text-light-on-surface dark:text-dark-on-surface">تسجيل الدخول إلى حسابك</h2>
                <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  أدخل بريدك الإلكتروني وكلمة المرور للمتابعة.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-warm border border-light-error/30 bg-light-error-container p-gutter-md font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/30 dark:bg-dark-error-container dark:text-dark-on-error-container"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="flex flex-col gap-gutter-lg">
                <div className="flex flex-col gap-gutter-xs">
                  <label htmlFor="email" className="font-warm-label text-warm-label-md leading-snug text-light-on-surface dark:text-dark-on-surface">
                    البريد الإلكتروني
                  </label>
                  <div className="relative flex items-center">
                    <span className="pointer-events-none absolute start-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <MailIcon />
                    </span>
                    <input
                      id="email"
                      type="email"
                      dir="ltr"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={`${inputClass} ps-10 text-right`}
                      placeholder="name@elhamd-factory.com"
                      required
                      autoComplete="email"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-gutter-xs">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <label htmlFor="password" className="font-warm-label text-warm-label-md leading-snug text-light-on-surface dark:text-dark-on-surface">
                      كلمة المرور
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowResetModal(true)}
                      className="inline-flex min-h-[44px] items-center font-warm-label text-warm-label-sm text-light-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 dark:text-dark-primary dark:focus-visible:ring-dark-primary/40"
                    >
                      نسيت كلمة المرور؟
                    </button>
                  </div>
                  <div className="relative flex items-center">
                    <span className="pointer-events-none absolute start-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <LockIcon />
                    </span>
                    <input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      dir="ltr"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={`${inputClass} ps-10 pe-[44px] text-right`}
                      placeholder="••••••••"
                      required
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      aria-pressed={showPassword}
                      className="absolute end-gutter-sm flex h-9 w-9 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40"
                    >
                      <EyeIcon off={showPassword} />
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-gutter-sm rounded-warm bg-light-primary px-gutter-lg py-gutter-sm text-light-on-primary transition-colors hover:bg-light-primary-container hover:text-light-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:hover:text-dark-on-primary-container dark:focus-visible:ring-dark-primary/40"
                >
                  <LoginIcon />
                  <span className="font-warm-label text-warm-label-lg">{isLoading ? 'جاري تسجيل الدخول...' : 'تسجيل الدخول إلى النظام'}</span>
                </button>
              </form>
            </div>
          </section>
        </div>
      </main>

      <ForgotPasswordModal open={showResetModal} onOpenChange={setShowResetModal} />
    </div>
  );
}
