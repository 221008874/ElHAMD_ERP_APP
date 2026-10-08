import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useChangePassword } from '../hooks/useSettings';
import { changePasswordSchema, type ChangePasswordFormData } from '../schemas';
import { toUserMessage } from '../../../lib/errorMessages';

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
    <div className="space-y-6">
      <div>
        {/* No `tracking-tight`: Arabic is a cursive script, so negative
            letter-spacing compresses the space between glyphs and visibly
            degrades the joins. */}
        <h1 className="text-2xl font-bold">تغيير كلمة المرور</h1>
        <p className="mt-1 text-sm text-muted-foreground">تحديث كلمة مرور حسابك</p>
      </div>

      <div className="rounded-lg border bg-card">
        <div className="p-6">
          <h2 className="text-lg font-semibold">كلمة المرور</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            أدخل كلمة المرور الحالية وكلمة المرور الجديدة
          </p>

          {changePassword.isSuccess && (
            <div className="mt-4 rounded-md bg-primary/10 p-3 text-sm text-primary">
              تم تحديث كلمة المرور بنجاح.
            </div>
          )}

          {changePassword.isError && (
            <div className="mt-4 rounded-md bg-destructive/15 p-3 text-sm text-destructive">
              {toUserMessage(changePassword.error, { fallback: 'فشل تحديث كلمة المرور.' })}
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4">
            <div className="space-y-2">
              <label htmlFor="currentPassword" className="text-sm font-medium leading-snug">
                كلمة المرور الحالية
              </label>
              <input
                id="currentPassword"
                type="password"
                {...register('currentPassword')}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              />
              {errors.currentPassword && (
                <p className="text-sm text-destructive">{errors.currentPassword.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="newPassword" className="text-sm font-medium leading-snug">
                كلمة المرور الجديدة
              </label>
              <input
                id="newPassword"
                type="password"
                {...register('newPassword')}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              />
              {errors.newPassword && (
                <p className="text-sm text-destructive">{errors.newPassword.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="confirmPassword" className="text-sm font-medium leading-snug">
                تأكيد كلمة المرور الجديدة
              </label>
              <input
                id="confirmPassword"
                type="password"
                {...register('confirmPassword')}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              />
              {errors.confirmPassword && (
                <p className="text-sm text-destructive">{errors.confirmPassword.message}</p>
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={changePassword.isPending || !isDirty || !isValid}
                className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground ring-offset-background transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
              >
                {changePassword.isPending ? 'جاري التحديث...' : 'تحديث كلمة المرور'}
              </button>
              <button
                type="button"
                onClick={() => reset()}
                disabled={changePassword.isPending || !isDirty}
                className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border border-input bg-background px-4 py-2 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
              >
                إعادة تعيين
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
