import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuthStore } from '../../../stores/authStore';
import { useUpdateProfile } from '../hooks/useSettings';
import { profileSchema, type ProfileFormData } from '../schemas';
import { arDate } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

export default function ProfilePage() {
  // The signed-in user's own role document: `firestore.rules` allows reading
  // the role your own token points at, while reading the full role catalogue
  // is a `roles:read` capability — so the profile resolves its own role name
  // from the session instead of listing every role in the system.
  const { user, role, roleMissing, isLoading: isAuthLoading } = useAuthStore();
  const updateProfile = useUpdateProfile();

  // The `?? user?.roleId` fallback used to print the raw Firestore document id
  // (e.g. "QpWWjAnT3J1XpVlNMoOf") in the place where a human-readable role name
  // belongs, with nothing indicating anything was wrong — which is precisely
  // what happens when the role document is missing. An em dash plus the
  // dedicated missing-role banner communicates "unknown" without leaking an
  // internal identifier to the user.
  const roleName = role?.name ?? (user?.roleId === 'owner' ? 'المالك' : '—');

  const {
    register,
    handleSubmit,
    formState: { errors, isDirty, isValid },
    reset,
  } = useForm<ProfileFormData>({
    resolver: zodResolver(profileSchema),
    mode: 'onTouched',
    values: {
      displayName: user?.displayName ?? '',
      phone: user?.phone ?? '',
    },
  });

  const onSubmit = async (data: ProfileFormData) => {
    try {
      await updateProfile.mutateAsync({
        displayName: data.displayName,
        phone: data.phone || undefined,
      });
      reset({ displayName: data.displayName, phone: data.phone ?? '' });
    } catch {
      // error handled by mutation state
    }
  };

  if (isAuthLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="rounded-md bg-destructive/15 p-4 text-sm text-destructive">
        المستخدم غير موجود.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        {/* No `tracking-tight`: Arabic is a cursive script, so negative
            letter-spacing compresses the space between glyphs and visibly
            degrades the joins. */}
        <h1 className="text-2xl font-bold">الملف الشخصي</h1>
        <p className="mt-1 text-sm text-muted-foreground">عرض وتعديل معلومات ملفك الشخصي</p>
      </div>

      <div className="rounded-lg border bg-card">
        <div className="p-6">
          <div className="grid gap-6 sm:grid-cols-2">
            <div className="space-y-1">
              <p className="text-sm font-medium leading-snug">البريد الإلكتروني</p>
              {/* C13: a Latin address in an RTL block — `dir="ltr"` + `break-all`
                  so it anchors against the correct edge and wraps instead of
                  pushing the card wider at 320px. */}
              <p dir="ltr" className="break-all text-sm text-muted-foreground">{user.email}</p>
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium leading-snug">الدور</p>
              <p className="text-sm text-muted-foreground">{roleName}</p>
              {roleMissing && (
                <p className="text-xs text-destructive">
                  دورك غير مُسجَّل في النظام. راجع مدير النظام.
                </p>
              )}
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium leading-snug">أنشئ في</p>
              <p className="text-sm text-muted-foreground">
                {arDate(user.createdAt, 'غير متوفر')}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-lg border bg-card">
        <div className="p-6">
          <h2 className="text-lg font-semibold">تعديل الملف الشخصي</h2>
          <p className="mt-1 text-sm text-muted-foreground">تحديث اسمك ومعلومات الاتصال</p>

          {updateProfile.isSuccess && (
            <div className="mt-4 rounded-md bg-primary/10 p-3 text-sm text-primary">
              تم تحديث الملف الشخصي بنجاح.
            </div>
          )}

          {updateProfile.isError && (
            <div className="mt-4 rounded-md bg-destructive/15 p-3 text-sm text-destructive">
              {toUserMessage(updateProfile.error, { fallback: 'فشل تحديث الملف الشخصي.' })}
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4">
            <div className="space-y-2">
              <label htmlFor="displayName" className="text-sm font-medium leading-snug">
                الاسم
              </label>
              <input
                id="displayName"
                {...register('displayName')}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              />
              {errors.displayName && (
                <p className="text-sm text-destructive">{errors.displayName.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="phone" className="text-sm font-medium leading-snug">
                الهاتف
              </label>
              <input
                id="phone"
                dir="ltr"
                {...register('phone')}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              />
              {errors.phone && (
                <p className="text-sm text-destructive">{errors.phone.message}</p>
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={updateProfile.isPending || !isDirty || !isValid}
                className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground ring-offset-background transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
              >
                {updateProfile.isPending ? 'جاري الحفظ...' : 'حفظ التغييرات'}
              </button>
              <button
                type="button"
                onClick={() => reset()}
                disabled={updateProfile.isPending || !isDirty}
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
