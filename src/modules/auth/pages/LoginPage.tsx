import { useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import ForgotPasswordModal from '../components/ForgotPasswordModal';
import { ThemeToggle } from '../../../components/layout/ThemeToggle';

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
          <aside className="flex flex-col gap-gutter-lg border-b border-light-outline-variant bg-light-surface-container p-section dark:border-dark-outline-variant dark:bg-dark-surface-container lg:col-span-5 lg:border-b-0 lg:border-l">
            <h1 className="text-balance font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
              نظام إدارة موارد التصنيع والمخازن
            </h1>
            <p className="text-pretty font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              دخول موحّد للإدارة المالية، تخطيط الإنتاج، فحص الجودة، والمخازن. تُطبق صلاحيات الوصول تلقائياً حسب دورك الوظيفي وموقع العمل.
            </p>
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
                    <input
                      id="email"
                      type="email"
                      dir="ltr"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={`${inputClass} text-right`}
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
                    <input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      dir="ltr"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={`${inputClass} pe-[44px] text-right`}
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
                  className="inline-flex min-h-[46px] w-full items-center justify-center rounded-warm bg-light-primary px-gutter-lg py-gutter-sm text-light-on-primary transition-colors hover:bg-light-primary-container hover:text-light-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:hover:text-dark-on-primary-container dark:focus-visible:ring-dark-primary/40"
                >
                  <span className="font-warm-label text-warm-label-lg">{isLoading ? 'جاري تسجيل الدخول...' : 'تسجيل الدخول إلى النظام'}</span>
                </button>
              </form>
            </div>
          </section>
        </div>
      </main>

      {/*
        Developer credit. The mark is white/silver artwork on a transparent
        background (scripts/remove-logo-background.py), so on the light theme it
        is inverted to dark ink; `hue-rotate` puts the blue accent back after the
        inversion instead of leaving it orange. In the dark theme it is shown
        untouched.
      */}
      <footer className="flex items-center justify-center gap-gutter-sm pb-gutter-lg">
        <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          تطوير
        </span>
        <img
          src="/boda-logo.png"
          alt="BODA"
          className="h-4 w-auto opacity-80 invert hue-rotate-180 dark:opacity-90 dark:invert-0 dark:hue-rotate-0"
        />
      </footer>

      <ForgotPasswordModal open={showResetModal} onOpenChange={setShowResetModal} />
    </div>
  );
}
