import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuthStore } from '../../../stores/authStore';
import { useUpdateProfile } from '../hooks/useSettings';
import { profileSchema, type ProfileFormData } from '../schemas';
import { arDate } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

/**
 * Warm form-control recipe shared by both profile inputs.
 *
 * `min-h-[44px]` is the touch-target floor the mockup uses; the rest is the
 * warm token translation from `docs/STITCH_WARM_UI_CONVENTIONS.md`. The phone
 * field is `font-warm-mono` + LTR because it is a Latin/numeric value living
 * inside an RTL page.
 */
const fieldClass =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-body text-warm-body-md text-light-on-surface transition-colors placeholder:text-light-on-surface-variant/70 focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant/70 dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';

const primaryButton =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

const secondaryButton =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

/** Two-letter initials for the identity avatar (first letters of the first two words). */
function initialsOf(name: string | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '؟';
  return parts.slice(0, 2).map((p) => p[0]).join('');
}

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
      <div className="stitch-warm flex items-center justify-center py-section">
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل الملف الشخصي"
          className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary dark:border-t-transparent"
        />
      </div>
    );
  }

  if (!user) {
    return (
      <div
        role="alert"
        className="stitch-warm rounded-warm-md border border-light-error/40 bg-light-error-container/40 p-gutter-lg font-warm-body text-warm-body-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container/25 dark:text-dark-on-error-container"
      >
        المستخدم غير موجود.
      </div>
    );
  }

  return (
    <div className="stitch-warm mx-auto flex w-full max-w-4xl flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <div className="min-w-0">
        {/* No `tracking-tight`: Arabic is a cursive script, so negative
            letter-spacing compresses the space between glyphs and visibly
            degrades the joins. */}
        <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
          الملف الشخصي
        </h1>
        <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          عرض بيانات الهوية الوظيفية وتحديث الاسم ورقم الهاتف
        </p>
      </div>

      {/* Success / error banners. A saved profile and a rejected save must be
          distinguishable by text and icon, not only by colour. */}
      {/* `!isDirty`: the mutation state stays `success` until the next save, so
          without it the "saved" banner kept claiming success while the user was
          already editing new (unsaved) values. */}
      {updateProfile.isSuccess && !isDirty && (
        <div
          role="status"
          className="flex items-center gap-gutter-sm rounded-warm-md border border-light-success/40 bg-light-success-container p-gutter-md text-light-on-success-container dark:border-dark-success/40 dark:bg-dark-success-container dark:text-dark-on-success-container"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
            <circle cx="12" cy="12" r="10" />
            <path d="m9 12 2 2 4-4" />
          </svg>
          <span className="font-warm-body text-warm-body-md">تم حفظ تعديلات الملف الشخصي بنجاح.</span>
        </div>
      )}

      {updateProfile.isError && (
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
            {toUserMessage(updateProfile.error, { fallback: 'فشل تحديث الملف الشخصي.' })}
          </span>
        </div>
      )}

      {/* Identity card */}
      <section
        aria-labelledby="profile-identity-heading"
        className="flex flex-col gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex items-center gap-gutter-md">
          <div
            aria-hidden="true"
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-light-secondary-container font-warm-headline text-warm-title-lg text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container"
          >
            {initialsOf(user.displayName)}
          </div>
          <div className="min-w-0">
            <h2 id="profile-identity-heading" className="truncate font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">
              {user.displayName || user.email}
            </h2>
            <span className="mt-gutter-xs inline-flex rounded-full bg-light-primary-container px-2.5 py-0.5 font-warm-label text-warm-label-sm text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container">
              {roleName}
            </span>
          </div>
        </div>

        <dl className="grid grid-cols-1 gap-gutter-md border-t border-light-outline-variant pt-gutter-md dark:border-dark-outline-variant sm:grid-cols-3">
          <div className="min-w-0">
            <dt className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              البريد الإلكتروني
            </dt>
            {/* C13: a Latin address in an RTL block — `dir="ltr"` + `break-all`
                so it anchors against the correct edge and wraps instead of
                pushing the card wider at 320px. */}
            <dd dir="ltr" className="break-all text-start font-warm-mono text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
              {user.email}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              الدور الوظيفي
            </dt>
            <dd className="font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">{roleName}</dd>
            {roleMissing && (
              <p className="mt-gutter-xs font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
                دورك غير مُسجَّل في النظام. راجع مدير النظام.
              </p>
            )}
          </div>
          <div className="min-w-0">
            <dt className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              تاريخ إنشاء الحساب
            </dt>
            <dd className="font-warm-mono text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
              {arDate(user.createdAt, 'غير متوفر')}
            </dd>
          </div>
        </dl>
      </section>

      {/* Edit card */}
      <section
        aria-labelledby="profile-edit-heading"
        className="flex flex-col gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div>
          <h2 id="profile-edit-heading" className="font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">
            تعديل البيانات الشخصية
          </h2>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تحديث اسمك ومعلومات الاتصال
          </p>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-gutter-md">
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="displayName" className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">
                الاسم الكامل
              </label>
              <input
                id="displayName"
                {...register('displayName')}
                aria-invalid={errors.displayName ? true : undefined}
                aria-describedby={errors.displayName ? 'displayName-error' : undefined}
                className={fieldClass}
              />
              {errors.displayName && (
                <p id="displayName-error" role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
                  {errors.displayName.message}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="phone" className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">
                رقم الهاتف
              </label>
              <input
                id="phone"
                dir="ltr"
                inputMode="tel"
                {...register('phone')}
                aria-invalid={errors.phone ? true : undefined}
                aria-describedby={errors.phone ? 'phone-error' : undefined}
                className={`${fieldClass} font-warm-mono`}
              />
              {errors.phone && (
                <p id="phone-error" role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
                  {errors.phone.message}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant pt-gutter-md dark:border-dark-outline-variant">
            <button
              type="button"
              onClick={() => reset()}
              disabled={updateProfile.isPending || !isDirty}
              className={secondaryButton}
            >
              إعادة تعيين
            </button>
            <button
              type="submit"
              disabled={updateProfile.isPending || !isDirty || !isValid}
              className={primaryButton}
            >
              {updateProfile.isPending ? 'جاري الحفظ...' : 'حفظ التعديلات'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
