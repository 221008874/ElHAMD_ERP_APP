export interface SurfaceErrorDetail {
  title: string;
  description?: string;
}

export const SURFACE_ERROR_EVENT = 'app:surface-error';

/**
 * Errors thrown by the service layer are written in English because they are
 * also read in logs and in tests, and several are asserted on verbatim (e.g.
 * `AuthorizationService` throws "Role document 'X' not found" and
 * `BaseService` throws "create refused: the acting user could not be
 * resolved…"). Those raw strings were being rendered straight into the Arabic
 * UI by the global MutationCache/QueryCache handlers, which leaked internal
 * identifiers and told an Arabic-speaking clerk nothing actionable.
 *
 * The mapping lives here — at the single point where an internal error becomes
 * user-visible — rather than at each throw site, so:
 *   - the English message is preserved for `console.error` and for tests;
 *   - the rules that decide when to throw are untouched;
 *   - adding a new known failure is one entry here.
 *
 * `unknownError` is the fallback: it is honest rather than pretending to know
 * the cause. An unmapped error still surfaces, which is the important part.
 */
const ERROR_TRANSLATIONS: ReadonlyArray<{
  test: (message: string) => boolean;
  ar: string;
}> = [
  {
    test: (m) => m.includes('Role document') && m.includes('not found'),
    ar: 'الدور المرتبط بحسابك غير موجود. راجع مدير النظام.',
  },
  {
    test: (m) => m.includes('has no role assignment') || m.includes("User has no role"),
    ar: 'لم يتم تعيين دور لحسابك. راجع مدير النظام.',
  },
  {
    test: (m) => m.includes('is deactivated'),
    ar: 'تم تعطيل دورك. راجع مدير النظام.',
  },
  {
    test: (m) => m.includes('the acting user could not be resolved'),
    ar: 'تعذّر التحقق من هوية المستخدم المنفّذ. أعد تسجيل الدخول.',
  },
  {
    test: (m) => m.includes('permission-denied'),
    ar: 'لا تملك صلاحية تنفيذ هذه العملية. راجع مدير النظام.',
  },
  {
    test: (m) => m.includes('failed-precondition'),
    ar: 'تعذّر تنفيذ العملية بسبب إعداد غير مكتمل في النظام. راجع مدير النظام.',
  },
  {
    test: (m) => m.includes('not-indexed') || m.includes('requires a composite index'),
    ar: 'تعذّر تنفيذ الاستعلام: فهرس Firestore مطلوب مفقود. راجع مدير النظام.',
  },
  {
    test: (m) => m.includes('unavailable') || m.includes('deadline-exceeded'),
    ar: 'تعذّر الاتصال بخدمة البيانات. تحقق من الاتصال ثم أعد المحاولة.',
  },
  {
    test: (m) => m.includes('exceeds the maximum number of writes'),
    ar: 'تجاوزت العملية الحد المسموح به من عمليات الكتابة. قلّل عدد العناصر وأعد المحاولة.',
  },
];

/** Returns the Arabic rendering of a known internal error, or null if unknown. */
export function translateError(message: string): string | null {
  for (const { test, ar } of ERROR_TRANSLATIONS) {
    if (test(message)) return ar;
  }
  return null;
}

export function surfaceError(detail: SurfaceErrorDetail): void {
  if (typeof window === 'undefined') return;
  if (!detail?.title) return;

  let { description } = detail;
  if (description) {
    const ar = translateError(description);
    // The original English is still useful for support, but it must not be the
    // only thing the user sees, and an internal id must not be rendered. For a
    // mapped error we show the Arabic alone; for an unmapped one we keep the
    // raw text because an unrecognised message is more useful than a generic
    // "something went wrong".
    if (ar) description = ar;
  }

  window.dispatchEvent(new CustomEvent<SurfaceErrorDetail>(SURFACE_ERROR_EVENT, { detail: { ...detail, description } }));
}
