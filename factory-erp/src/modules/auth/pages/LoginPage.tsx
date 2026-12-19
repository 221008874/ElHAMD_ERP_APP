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

const inputClass =
  'min-h-[44px] w-full rounded-md border border-outline-variant bg-surface-container-lowest py-2 pe-3 ps-10 text-body-md text-foreground transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20';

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
    // `min-h-[100dvh]`: `100vh` does not account for the dynamic mobile
    // toolbar, so on a phone the bottom of the form could sit under the
    // browser chrome.
    <div className="grid min-h-[100dvh] grid-cols-1 bg-background lg:grid-cols-12">
      {/* Form column (start side in RTL) */}
      <main className="flex flex-col justify-between gap-8 border-e border-outline-variant bg-surface-container-lowest p-4 sm:p-6 lg:col-span-5 lg:p-8">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-sm">
              <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 22V4l6 4v4l6-4v4l6-4v12H2zM6 14h4v4H6z" />
              </svg>
            </div>
            <div className="leading-tight">
              <span className="block text-title-md font-semibold text-foreground">نظام الحمد</span>
              <span className="block font-mono text-[11px] text-muted-foreground">ELHAMD ERP</span>
            </div>
          </div>
          <ThemeToggle className="rounded-md border border-outline-variant text-muted-foreground hover:bg-surface-container hover:text-foreground" />
        </header>

        <section className="mx-auto flex w-full max-w-md flex-col gap-6">
          <div className="space-y-1">
            <h1 className="text-headline-lg text-foreground">تسجيل الدخول إلى المنظومة</h1>
            <p className="text-body-md text-muted-foreground">
              أدخل بيانات حسابك للوصول إلى وحدات المصنع حسب صلاحيات دورك الوظيفي.
            </p>
          </div>

          {error && (
            <div role="alert" className="rounded-md border border-error/30 bg-error-container p-3 text-sm text-on-error-container">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <label htmlFor="email" className="text-label-md leading-snug text-foreground">
                البريد الإلكتروني
              </label>
              <div className="relative flex items-center">
                <span className="pointer-events-none absolute start-3 text-muted-foreground">
                  <MailIcon />
                </span>
                <input
                  id="email"
                  type="email"
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={`${inputClass} text-left`}
                  placeholder="name@elhamd-factory.com"
                  required
                  autoComplete="email"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="password" className="text-label-md text-foreground">
                  كلمة المرور
                </label>
                <button
                  type="button"
                  className="inline-flex min-h-[44px] items-center text-label-md text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setShowResetModal(true)}
                >
                  نسيت كلمة المرور؟
                </button>
              </div>
              <div className="relative flex items-center">
                <span className="pointer-events-none absolute start-3 text-muted-foreground">
                  <LockIcon />
                </span>
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`${inputClass} pe-11 text-left`}
                  placeholder="••••••••"
                  required
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  aria-pressed={showPassword}
                  className="absolute end-1 inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <EyeIcon off={showPassword} />
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-label-lg text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" />
              </svg>
              {isLoading ? 'جاري تسجيل الدخول...' : 'تسجيل الدخول'}
            </button>
          </form>

          <div className="flex items-start gap-3 rounded-md border border-outline-variant bg-surface-container p-4">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mt-0.5 shrink-0 text-secondary">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
            <div className="space-y-1">
              <span className="text-label-md text-foreground">وصول محمي بالصلاحيات (RBAC)</span>
              <p className="text-body-sm text-muted-foreground">
                تظهر لك الوحدات والإجراءات المصرح بها فقط لدورك (إدارة، إنتاج، مخازن، مشتريات، جودة، صيانة، أو محاسبة).
              </p>
            </div>
          </div>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-outline-variant pt-4 text-body-sm text-muted-foreground">
          <span>© 2026 مصانع الحمد للصناعات الهندسية</span>
          <span>الدعم الفني الداخلي</span>
        </footer>
      </main>

      {/* Context column (design: industrial operational context) */}
      <aside className="hidden flex-col justify-between gap-8 bg-surface p-8 lg:col-span-7 lg:flex" aria-label="نبذة عن المنظومة">
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-2 rounded-sm bg-success-container px-3 py-1 text-label-sm text-on-success-container">
            <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
            منصة التصنيع الموحدة
          </span>
          <span className="font-mono text-mono-sm text-muted-foreground">ELHAMD ERP</span>
        </div>

        <div className="mx-auto flex max-w-xl flex-col gap-6">
          <div className="flex flex-col gap-3">
            <span className="text-label-md text-primary">منصة التصنيع الموحدة</span>
            <h2 className="text-display-lg text-balance text-foreground">
              تحكم كامل في خطوط الإنتاج، المخازن، والقيود المحاسبية.
            </h2>
            <p className="text-body-lg text-pretty text-muted-foreground">
              تربط منظومة الحمد بين تخطيط الاحتياجات (MRP) وأوامر الشراء وفحص الجودة والترحيل المحاسبي الفوري في بيئة عربية دقيقة.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <article className="flex flex-col gap-2 rounded-md border border-outline-variant bg-surface-container-lowest p-4">
              <div className="flex items-center justify-between">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-brand-purple">
                  <path d="M21 8v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8m18 0-2-4H7L5 8m16 0H3M10 12h4" />
                </svg>
                <span className="font-mono text-mono-sm text-muted-foreground">WH-01..06</span>
              </div>
              <h3 className="text-title-md text-foreground">تتبع التشغيلات واللوت</h3>
              <p className="text-body-sm text-muted-foreground">مراقبة فورية للأرصدة والتحويلات بين المستودعات.</p>
            </article>

            <article className="flex flex-col gap-2 rounded-md border border-outline-variant bg-surface-container-lowest p-4">
              <div className="flex items-center justify-between">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-brand-cyan">
                  <path d="M3 21h18M5 21V7l7-4 7 4v14M9 9h1m4 0h1M9 13h1m4 0h1M9 17h1m4 0h1" />
                </svg>
                <span className="font-mono text-mono-sm text-muted-foreground">GL</span>
              </div>
              <h3 className="text-title-md text-foreground">ترحيل محاسبي مترابط</h3>
              <p className="text-body-sm text-muted-foreground">ربط تلقائي بين إذون الاستلام وفواتير الموردين وقيود اليومية.</p>
            </article>
          </div>
        </div>

        <div className="flex items-center gap-4 text-muted-foreground">
          <span className="text-label-md">بيئة تشغيل آمنة</span>
          <span className="font-mono text-mono-md text-foreground">RBAC • Firestore</span>
        </div>
      </aside>

      <ForgotPasswordModal open={showResetModal} onOpenChange={setShowResetModal} />
    </div>
  );
}
