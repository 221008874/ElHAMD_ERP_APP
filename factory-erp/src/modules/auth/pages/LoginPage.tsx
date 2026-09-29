import { useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import ForgotPasswordModal from '../components/ForgotPasswordModal';

export default function LoginPage() {
  const { login, isLoading, error, clearError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
    // `min-h-[100dvh]`, not `min-h-screen`: `100vh` does not account for the
    // dynamic mobile toolbar, so on a phone the bottom of the card (and the
    // "نسيت كلمة المرور؟" link) could sit under the browser chrome.
    // `px-4 py-6` keeps a vertical gutter at 320px×568.
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-background px-4 py-6">
      <div className="pointer-events-none absolute inset-0 dashboard-header" aria-hidden />
      {/* `p-4 sm:p-8`: a flat `p-8` (32px) left 240px of content inside a 320px
          viewport — narrower than the two 40px inputs plus their labels need. */}
      <div className="relative w-full max-w-md space-y-6 rounded-2xl border bg-card/95 p-4 shadow-xl backdrop-blur sm:p-8">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-linear-to-br from-primary to-accent text-2xl font-bold text-white shadow-lg shadow-primary/30">
            E
          </div>
          <div>
            {/* Latin brand mark, so `tracking-tight` is safe here — but the
                Arabic sub-line below it must never carry negative tracking
                (cursive script: it degrades the glyph joins). */}
            <h1 className="text-2xl font-bold tracking-tight">ELHAMD ERP</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">سجّل الدخول إلى حسابك</p>
          </div>
        </div>

        {error && (
          <div className="rounded-lg bg-destructive/15 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="email" className="text-sm font-medium leading-snug">
              البريد الإلكتروني
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background shadow-xs transition-colors placeholder:text-muted-foreground hover:border-ring/60 file:border-0 file:bg-transparent file:text-sm file:font-medium focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              placeholder="name@example.com"
              required
              autoComplete="email"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="password" className="text-sm font-medium leading-snug">
              كلمة المرور
            </label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background shadow-xs transition-colors placeholder:text-muted-foreground hover:border-ring/60 file:border-0 file:bg-transparent file:text-sm file:font-medium focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              placeholder="••••••••"
              required
              autoComplete="current-password"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-linear-to-b from-primary to-primary/85 px-4 py-2 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/30 ring-1 ring-primary/30 ring-inset transition-all hover:from-primary/90 hover:to-primary/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
          >
            {isLoading ? 'جاري تسجيل الدخول...' : 'تسجيل الدخول'}
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-center text-sm">
          <button
            type="button"
            className="inline-flex min-h-[44px] items-center justify-center rounded-md px-2 text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setShowResetModal(true)}
          >
            نسيت كلمة المرور؟
          </button>
        </div>
      </div>

      <ForgotPasswordModal open={showResetModal} onOpenChange={setShowResetModal} />
    </div>
  );
}
