import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useChangePassword } from '../hooks/useSettings';
import { changePasswordSchema, type ChangePasswordFormData } from '../schemas';
import { toUserMessage } from '../../../lib/errorMessages';

/**
 * Warm form-control recipe. `dir="ltr"` + mono are applied per input (see
 * below): a password is a Latin/opaque value inside an RTL page, and the
 * mockup renders it in the mono face.
 */
const fieldClass =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-mono text-warm-body-md text-light-on-surface transition-colors placeholder:text-light-on-surface-variant/70 focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant/70 dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';

const primaryButton =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

const secondaryButton =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

export default function ChangePasswordPage() {
  const changePassword = useChangePassword();

  const {
    register,
    handleSubmit,
    formState: { errors, isDirty, isValid },
    reset,
  } = useForm<ChangePasswordFormData>({
    resolver: zodResolver(changePasswordSchema),
    // Validate on touch: with the default onSubmit mode, isValid stays false
    // until a submit attempt, but the submit button is disabled while
    // !isValid — a deadlock that makes the form unsubmittable forever.
    mode: 'onTouched',
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
  });

  const onSubmit = async (data: ChangePasswordFormData) => {
    try {
      await changePassword.mutateAsync({
        currentPassword: data.currentPassword,
        newPassword: data.newPassword,
      });
      reset();
    } catch {
      // error handled by mutation state
    }
  };

  return (
    <div className="stitch-warm mx-auto flex w-full max-w-2xl flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <div className="min-w-0">
        {/* No `tracking-tight`: Arabic is a cursive script, so negative
            letter-spacing compresses the space between glyphs and visibly
            degrades the joins. */}
        <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
          تغيير كلمة المرور
        </h1>
        <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          تحديث كلمة مرور حسابك مع الالتزام بسياسة الأمان (8 أحرف على الأقل)
        </p>
      </div>

      {/* Success / error banners: text + icon, never colour alone. */}
      {changePassword.isSuccess && (
        <div
          role="status"
          className="flex items-center gap-gutter-sm rounded-warm-md border border-light-success/40 bg-light-success-container p-gutter-md text-light-on-success-container dark:border-dark-success/40 dark:bg-dark-success-container dark:text-dark-on-success-container"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
            <circle cx="12" cy="12" r="10" />
            <path d="m9 12 2 2 4-4" />
          </svg>
          <span className="font-warm-body text-warm-body-md">تم تحديث كلمة المرور بنجاح.</span>
        </div>
      )}

      {changePassword.isError && (
        <div
          role="alert"
          className="flex items-center gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" x2="12" y1="8" y2="12" />
            <line x1="12" x2="12.01" y1="16" y2="16" />
          </svg>
          <span className="font-warm-body text-warm-body-md">
            {toUserMessage(changePassword.error, { fallback: 'فشل تحديث كلمة المرور.' })}
          </span>
        </div>
      )}

      <section
        aria-labelledby="password-form-heading"
        className="flex flex-col gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <h2 id="password-form-heading" className="font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">
          كلمة المرور
        </h2>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-gutter-md">
          <div className="flex flex-col gap-1">
            <label htmlFor="currentPassword" className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">
              كلمة المرور الحالية
            </label>
            <input
              id="currentPassword"
              type="password"
              dir="ltr"
              placeholder="••••••••"
              autoComplete="current-password"
              {...register('currentPassword')}
              aria-invalid={errors.currentPassword ? true : undefined}
              aria-describedby={errors.currentPassword ? 'currentPassword-error' : undefined}
              className={fieldClass}
            />
            {errors.currentPassword && (
              <p id="currentPassword-error" role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
                {errors.currentPassword.message}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="newPassword" className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">
              كلمة المرور الجديدة
            </label>
            <input
              id="newPassword"
              type="password"
              dir="ltr"
              placeholder="••••••••"
              autoComplete="new-password"
              {...register('newPassword')}
              aria-invalid={errors.newPassword ? true : undefined}
              aria-describedby={errors.newPassword ? 'newPassword-error' : undefined}
              className={fieldClass}
            />
            {errors.newPassword && (
              <p id="newPassword-error" role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
                {errors.newPassword.message}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="confirmPassword" className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">
              تأكيد كلمة المرور الجديدة
            </label>
            <input
              id="confirmPassword"
              type="password"
              dir="ltr"
              placeholder="••••••••"
              autoComplete="new-password"
              {...register('confirmPassword')}
              aria-invalid={errors.confirmPassword ? true : undefined}
              aria-describedby={errors.confirmPassword ? 'confirmPassword-error' : undefined}
              className={fieldClass}
            />
            {errors.confirmPassword && (
              <p id="confirmPassword-error" role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
                {errors.confirmPassword.message}
              </p>
            )}
          </div>

          <div className="flex flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant pt-gutter-md dark:border-dark-outline-variant">
            <button
              type="button"
              onClick={() => reset()}
              disabled={changePassword.isPending || !isDirty}
              className={secondaryButton}
            >
              إعادة تعيين
            </button>
            <button
              type="submit"
              disabled={changePassword.isPending || !isDirty || !isValid}
              className={primaryButton}
            >
              {changePassword.isPending ? 'جاري التحديث...' : 'تحديث كلمة المرور'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
