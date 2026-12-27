/**
 * The Arabic name of every status the app can display.
 *
 * Its own module (not inside `StatusBadge.tsx`) for two reasons:
 *
 *  1. `react-refresh/only-export-components` — a component file that also
 *     exports a plain function breaks Fast Refresh in dev.
 *  2. PROSE needs these labels too. The report footnotes used to spell statuses
 *     out inline in English ("القيود المرحّلة (posted) فقط"), which put an English
 *     token in the middle of an Arabic sentence AND let the wording drift from
 *     the badge. Anything that names a status in Arabic must call
 *     `statusLabelAr`, so the badge and the sentence cannot disagree.
 */
export const statusLabelsAr: Readonly<Record<string, string>> = {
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
  // تشغيلة (production lot) lifecycle — same machine-load vocabulary as the
  // ProductionLotsPage labels.
  planned: 'مخطط',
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
  matched: 'مطابق',
  partially_matched: 'مطابق جزئياً',
  unmatched: 'غير مطابق',
  counted: 'تم الجرد',
  frozen: 'مجمّد',
  reserved: 'محجوز',
  consumed: 'مستهلك',
  released: 'محرر',
  awarded: 'تم الترسية',
  converted: 'محوَّل',
  partially_delivered: 'تسليم جزئي',
  partially_completed: 'إنجاز جزئي',
  exhausted: 'مستنفد',
  reconciled: 'تمت التسوية',
  on_leave: 'في إجازة',
  terminated: 'منتهي الخدمة',
  // Attendance. `leave` and `holiday` are payroll-relevant but NOT "absent"
  // (see types/firebase/attendance.ts), so they get their own labels rather
  // than being folded into غياب — collapsing them would misreport the day.
  present: 'حاضر',
  absent: 'غائب',
  leave: 'إجازة',
  holiday: 'عطلة',
  urgent: 'عاجل',
  // ── Production cost reconciliation statuses (F1–F5) ─────────────────────
  discrepant: 'غير مطابق',
  no_expected_cost: 'لا تكلفة متوقعة',
  live_bom_fallback: 'نسخة BOM مباشرة',
  // ── MRP (تخطيط المتطلبات) ────────────────────────────────────────────
  // These four were absent, so `StatusBadge` fell through to its raw-token
  // branch and rendered the English enum inside a ⚠ next to the page's OWN
  // Arabic gloss — `⚠ fulfilled (مُلبّى)` — on the MRP dashboard.
  running: 'قيد التشغيل',
  ordered: 'تم إصدار الطلب',
  // `مُلبّى` means *dressed/garbed*; for a requirement met by stock the correct
  // term is `مُغطّى`.
  fulfilled: 'مُغطّى',
  ignored: 'مُتجاهَل',
  converted_to_pr: 'محوَّل إلى طلب شراء',
  converted_to_production: 'محوَّل إلى أمر إنتاج',
  // ── CRM (العملاء المحتملون) ───────────────────────────────────────────
  // The lead funnel. Without these the badge fell through to the raw English
  // enum on the CRM screen, which the label-coverage guard refuses.
  new: 'جديد',
  contacted: 'تم التواصل',
  qualified: 'مؤهل',
  proposal: 'عرض سعر',
  won: 'فاز',
};

/**
 * The Arabic name of a status, or the raw token when there is none.
 *
 * Returning the raw token is deliberate: an unmapped status must stay visibly
 * wrong rather than silently become a blank, and `StatusBadge` marks that case
 * so the gap shows up on screen (and in dev) instead of shipping.
 */
export function statusLabelAr(status: string): string {
  return statusLabelsAr[status] ?? statusLabelsAr[status.toLowerCase()] ?? status;
}
