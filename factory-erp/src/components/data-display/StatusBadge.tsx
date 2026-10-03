import { cn } from '../../lib/utils';

const statusVariants: Record<string, string> = {
  active: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  inactive: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  // PHASE 5: a soft-deleted record is a distinct state from a deactivated one.
  // Deliberately red rather than the grey `inactive`, so a deleted row can never
  // be read as "just switched off" - which is exactly how it rendered before.
  deleted: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  draft: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  picking: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  packed: 'bg-violet-100 text-violet-800 dark:bg-violet-900/30 dark:text-violet-400',
  superseded: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  cancelled: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  archived: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  open: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  critical: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  major: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400',
  minor: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400',
  maintenance: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  breakdown: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  investigating: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-400',
  scheduled: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-400',
  pass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  fail: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  overdue: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  effective: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  quarantine: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400',
  approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  received: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  rejected: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  closed: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  in_progress: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  containment: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  corrective_action: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400',
  verified: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  action_planned: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-400',
  implementing: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  verifying: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-400',
  out_of_stock: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  low_stock: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  in_stock: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  rework: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400',
  scrap: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  use_as_is: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  return_to_supplier: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  concession: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  retired: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  preventive: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  corrective: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400',
  emergency: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  predictive: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-400',
  partially_effective: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  ineffective: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  corrective_and_preventive: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400',
  mechanical: 'bg-slate-100 text-slate-800 dark:bg-slate-900/30 dark:text-slate-400',
  electrical: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400',
  hydraulic: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  pneumatic: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-400',
  electronic: 'bg-violet-100 text-violet-800 dark:bg-violet-900/30 dark:text-violet-400',
  consumable: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  incoming: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  in_process: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  final: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  periodic: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-400',
  customer_return: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400',
  processing: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  production: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  inspection: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-400',
  audit: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400',
  customer: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  supplier: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  process: 'bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-400',
  material: 'bg-slate-100 text-slate-800 dark:bg-slate-900/30 dark:text-slate-400',
  equipment: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-400',
  human: 'bg-pink-100 text-pink-800 dark:bg-pink-900/30 dark:text-pink-400',
  design: 'bg-violet-100 text-violet-800 dark:bg-violet-900/30 dark:text-violet-400',
  other: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  in: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  out: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  adjustment: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  transfer_in: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  transfer_out: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400',
  posted: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  reversed: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  cleared: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  bounced: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  paid: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  partially_paid: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  locked: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400',
  sent: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-400',
  partially_received: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  partial: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  submitted: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-400',
  skipped: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  conditional: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  expired: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  recalled: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  shipped: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-400',
  returned: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400',
  scrapped: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  lost: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  document: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  file: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  passed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  failed: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  // 3-way match progression: fully matched is a settled success, partial is
  // in-flight, and unmatched still needs work.
  matched: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  partially_matched: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  unmatched: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  // Stocktake lifecycle.
  counted: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  frozen: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-400',
  // Inventory reservation lifecycle.
  reserved: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-400',
  consumed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  released: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  // Procurement / sales progression.
  awarded: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  converted: 'bg-violet-100 text-violet-800 dark:bg-violet-900/30 dark:text-violet-400',
  partially_delivered: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  partially_completed: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  exhausted: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  reconciled: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  // HR employment status. `active` / `inactive` are shared with master data;
  // these two are employment-specific.
  on_leave: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  terminated: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
};

const statusLabelsAr: Record<string, string> = {
  active: 'نشط',
  inactive: 'غير نشط',
  deleted: 'محذوف',
  pending: 'قيد الانتظار',
  draft: 'مسودة',
  picking: 'قيد الالتقاط',
  packed: 'معبأة',
  superseded: 'ملغاة',
  completed: 'مكتمل',
  cancelled: 'ملغي',
  archived: 'مؤرشف',
  out_of_stock: 'نفذ من المخزون',
  low_stock: 'مخزون منخفض',
  in_stock: 'متوفر',
  approved: 'موافق عليه',
  received: 'تم الاستلام',
  rejected: 'مرفوض',
  quarantine: 'حجر صحي',
  in_progress: 'قيد التنفيذ',
  open: 'مفتوح',
  closed: 'مغلق',
  investigating: 'قيد التحقيق',
  containment: 'احتواء',
  corrective_action: 'إجراء تصحيحي',
  verified: 'تم التحقق',
  action_planned: 'مخطط له',
  implementing: 'قيد التنفيذ',
  verifying: 'قيد التحقق',
  effective: 'فعال',
  scheduled: 'مجدول',
  overdue: 'متأخر',
  critical: 'حرج',
  major: 'رئيسي',
  minor: 'طفيف',
  pass: 'ناجح',
  passed: 'ناجح',
  fail: 'راسب',
  failed: 'راسب',
  use_as_is: 'استخدام كما هو',
  rework: 'إعادة عمل',
  scrap: 'هالك',
  return_to_supplier: 'إرجاع للمورد',
  concession: 'تنازل',
  maintenance: 'صيانة',
  breakdown: 'عطل',
  retired: 'متقاعد',
  preventive: 'وقائي',
  corrective: 'تصحيحي',
  emergency: 'طوارئ',
  predictive: 'تنبؤي',
  low: 'منخفض',
  medium: 'متوسط',
  high: 'مرتفع',
  partially_effective: 'فعال جزئياً',
  ineffective: 'غير فعال',
  corrective_and_preventive: 'تصحيحي ووقائي',
  mechanical: 'ميكانيكي',
  electrical: 'كهربائي',
  hydraulic: 'هيدروليكي',
  pneumatic: 'هوائي',
  electronic: 'إلكتروني',
  consumable: 'مستهلك',
  incoming: 'وارد',
  in_process: 'قيد المعالجة',
  final: 'نهائي',
  periodic: 'دوري',
  customer_return: 'مرتجع عميل',
  processing: 'قيد المعالجة',
  production: 'إنتاج',
  inspection: 'فحص',
  audit: 'تدقيق',
  customer: 'عميل',
  supplier: 'مورد',
  process: 'عملية',
  material: 'مادة',
  equipment: 'معدات',
  human: 'بشري',
  design: 'تصميم',
  other: 'أخرى',
  in: 'وارد',
  out: 'صادر',
  adjustment: 'تعديل',
  transfer_in: 'تحويل وارد',
  transfer_out: 'تحويل صادر',
  posted: 'مرحل',
  reversed: 'معكوس',
  cleared: 'مصفى',
  bounced: 'مرتجع (شيك)',
  paid: 'مدفوع',
  partially_paid: 'مدفوع جزئياً',
  locked: 'مقفل',
  sent: 'مرسل',
  partially_received: 'استلام جزئي',
  partial: 'جزئي',
  submitted: 'مقدم',
  skipped: 'متخطى',
  conditional: 'مشروط',
  expired: 'منتهي',
  recalled: 'مسحوب',
  shipped: 'تم الشحن',
  returned: 'مرتجع',
  scrapped: 'خردة',
  lost: 'مفقود',
  document: 'مستند',
  file: 'ملف',
  tooling: 'عدد وأدوات',
  vehicle: 'مركبة',
  it: 'أجهزة وتقنية',
  facility: 'منشأة',
  asset: 'أصل',
  liability: 'التزام',
  equity: 'حقوق ملكية',
  revenue: 'إيراد',
  expense: 'مصروف',
  info: 'معلومة',
  warning: 'تحذير',
  success: 'نجاح',
  error: 'خطأ',
  // 3-way match progression.
  matched: 'مطابق',
  partially_matched: 'مطابق جزئياً',
  unmatched: 'غير مطابق',
  // Stocktake lifecycle.
  counted: 'تم الجرد',
  frozen: 'مجمّد',
  // Inventory reservation lifecycle.
  reserved: 'محجوز',
  consumed: 'مستهلك',
  released: 'محرر',
  // Procurement / sales progression.
  awarded: 'تم الترسية',
  converted: 'محوَّل',
  partially_delivered: 'تسليم جزئي',
  partially_completed: 'إنجاز جزئي',
  exhausted: 'مستنفد',
  reconciled: 'تمت التسوية',
  // HR employment status.
  on_leave: 'في إجازة',
  terminated: 'منتهي الخدمة',
};

interface StatusBadgeProps {
  status: string;
  className?: string;
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const variant = statusVariants[status.toLowerCase()] ?? statusVariants.inactive;
  const label = statusLabelsAr[status] ?? statusLabelsAr[status.toLowerCase()];

  // A status with no Arabic label used to render as the raw English token with
  // no signal that anything was wrong, so an unlabelled status shipped
  // unnoticed (14 of them did: `matched`, `consumed`, `frozen`, ...). It is now
  // marked so the gap is visible on screen, and logged in development so it is
  // caught before release rather than after.
  if (label === undefined && import.meta.env.DEV) {
    console.warn(
      `[StatusBadge] no Arabic label for status "${status}" — add it to statusLabelsAr in src/components/data-display/StatusBadge.tsx`,
    );
  }

  return (
    <span
      className={cn(
        // `whitespace-nowrap shrink-0`: this pill is the tallest fixed element in
        // most table rows. Without `whitespace-nowrap` a long Arabic status
        // ("تم الاستلام", "تسليم جزئي", "إرجاع للمورد") wrapped onto two lines and
        // the row grew to fit it, so one row was visibly taller than every other
        // row in the table; without `shrink-0` a narrow column squeezed it and
        // the wrapping happened anyway.
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap shrink-0',
        variant,
        className,
      )}
    >
      {label ?? (
        // Unlabelled fallback. The status token is a Latin identifier inside an
        // RTL table cell, so it goes in a `dir="ltr"` isolate — otherwise the
        // surrounding Arabic reorders around it and the token is unreadable.
        // The marker is an inline `<svg>` rather than the "⚠" text glyph: a text
        // glyph is announced by some screen readers as punctuation and inherits
        // the cell's font, so it rendered at an unpredictable size and position.
        <>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="me-1 inline-block align-[-1px]"
          >
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <bdi dir="ltr">{status}</bdi>
        </>
      )}
    </span>
  );
}
