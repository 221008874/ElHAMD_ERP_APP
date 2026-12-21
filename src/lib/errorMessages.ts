/**
 * Arabic rendering of internal error messages.
 *
 * ## Why this module exists
 *
 * The service layer throws in English: those strings are asserted on verbatim
 * in unit tests and read in `console` output, so they must not be translated at
 * the throw site. But 111 error toasts and 26 inline banners rendered
 * `e.message` verbatim, so an Arabic-only clerk read raw English — and, worse,
 * internal identifiers ("Invoice not found: JE-42"), Firestore codes
 * ("permission-denied") and exception names ("TypeError: …").
 *
 * The translation therefore lives HERE, at the single point where an internal
 * message becomes user-visible, and every surface (toast, inline banner,
 * error boundary) goes through `toUserMessage`.
 *
 * ## Why rules and not 458 literal entries
 *
 * The service layer's messages are extremely formulaic. Audited corpus: 458
 * distinct messages across 791 throw sites, of which the same handful of shapes
 * repeat:
 *
 *   "<Entity> not found"                                  ~180 sites
 *   "Only <status> <entity> can be <verb>"                ~60 sites
 *   "<Entity> is already <state>"                          ~15 sites
 *   "<field> is required" / "<field> must be positive"     ~60 sites
 *   "Cannot <verb> your own <entity>"                       ~10 sites
 *
 * So a small ordered rule set plus an entity dictionary covers the vast
 * majority of real traffic. Anything unmatched degrades to an honest Arabic
 * message and logs the English to the console for support — an unmapped error
 * is a gap in this file, never a leak into the UI.
 *
 * Messages that are ALREADY Arabic pass through untouched, so this composes
 * with the hand-written Arabic that `src/lib/postingGates.ts` and
 * `src/i18n/ar.ts` already supply.
 *
 * ## A note on Arabic grammar
 *
 * Entity nouns are stored with their definite article ("الفاتورة"), which is
 * correct as the object of an infinitive ("ترحيل الفاتورة"). Status phrases are
 * stored as adjectives ("مرحّلة"). Sentences are built to avoid gendered
 * relative pronouns entirely — "لا يمكن ترحيل الفاتورة إلا في حالة «مرحّلة»"
 * rather than a clitic that would have to agree with the noun's gender — so the
 * dictionary can stay a flat, single-form lookup.
 */

export const UNKNOWN_ERROR_AR = 'تعذّر إتمام العملية. حاول مرة أخرى.';
export const UNKNOWN_LOAD_ERROR_AR = 'تعذّر تحميل البيانات. حاول مرة أخرى.';

/** Matches any Arabic-script character, used to pass Arabic messages through. */
const ARABIC_RE = /[\u0600-\u06FF]/;

/** Strips an `Error (auth/invalid-credential).` wrapper down to its code. */
const AUTH_CODE_RE = /^Error\s*\((auth\/[a-z-]+)\)\.?$/i;

function isArabic(text: string): boolean {
  return ARABIC_RE.test(text);
}

/**
 * Domain nouns → Arabic, keyed by the lower-cased English entity name exactly
 * as it appears in a service message.
 */
const ENTITY_AR: Readonly<Record<string, string>> = {
  lot: 'التشغيلة',
  invoice: 'الفاتورة',
  'customer invoice': 'فاتورة العميل',
  'supplier invoice': 'فاتورة المورد',
  'linked invoice': 'الفاتورة المرتبطة',
  'associated invoice': 'الفاتورة المرتبطة',
  'production order': 'أمر الإنتاج',
  // A bare "order" in this codebase is always a production order (purchase and
  // sales orders are always named in full).
  order: 'أمر الإنتاج',
  'planned order': 'الأمر المخطط',
  'purchase order': 'أمر الشراء',
  'referenced purchase order': 'أمر الشراء المرتبط',
  'associated purchase order': 'أمر الشراء المرتبط',
  'sales order': 'أمر البيع',
  'referenced sales order': 'أمر البيع المرتبط',
  'linked sales order': 'أمر البيع المرتبط',
  payment: 'الدفعة',
  'payment account': 'حساب الدفع',
  requisition: 'طلب الشراء',
  stocktake: 'الجرد',
  'blanket order': 'الطلبية الشاملة',
  rfq: 'طلب عرض السعر',
  quote: 'عرض السعر',
  transfer: 'التحويل',
  bin: 'الحاوية',
  'destination bin': 'حاوية الوجهة',
  'source bin': 'حاوية المصدر',
  warehouse: 'المستودع',
  zone: 'المنطقة',
  'work order': 'أمر العمل',
  'maintenance plan': 'خطة الصيانة',
  'work center': 'مركز العمل',
  'pick list': 'قائمة التجهيز',
  'picking list': 'قائمة التجهيز',
  list: 'القائمة',
  'serial number': 'الرقم التسلسلي',
  'goods receipt': 'إيصال الاستلام',
  'associated goods receipt': 'إيصال الاستلام المرتبط',
  'purchase return': 'مرتجع الشراء',
  'sales return': 'مرتجع البيع',
  'customer return': 'مرتجع العميل',
  routing: 'خريطة التشغيل',
  'source routing': 'خريطة التشغيل المصدر',
  'production stage': 'مرحلة الإنتاج',
  quotation: 'عرض السعر',
  delivery: 'التسليم',
  'referenced delivery': 'التسليم المرتبط',
  'associated delivery': 'التسليم المرتبط',
  asset: 'الأصل',
  'spare part': 'قطعة الغيار',
  'credit note': 'إشعار الدائن',
  customer: 'العميل',
  supplier: 'المورد',
  counterparty: 'الطرف الآخر',
  'depreciation run': 'دورة الإهلاك',
  'depreciation journal entry': 'قيد الإهلاك',
  inspection: 'الفحص',
  ncr: 'تقرير عدم المطابقة',
  'linked ncr': 'تقرير عدم المطابقة المرتبط',
  'capa action': 'إجراء التصحيح',
  capa: 'إجراء التصحيح',
  revision: 'المراجعة',
  bom: 'قائمة تجميع المواد',
  'parent bom': 'قائمة تجميع المواد الأم',
  'associated bom': 'قائمة تجميع المواد المرتبطة',
  'price list entry': 'بند قائمة الأسعار',
  'inspection plan': 'خطة الفحص',
  'cycle count': 'الجرد الدوري',
  'component line': 'بند المكوّن',
  'fixed-asset account': 'حساب الأصول الثابتة',
  'stock level': 'رصيد المخزون',
  forecast: 'التوقع',
  document: 'المستند',
  role: 'الدور',
  user: 'المستخدم',
  account: 'الحساب',
  run: 'الدورة',
  entry: 'القيد',
  'journal entry': 'القيد المحاسبي',
  product: 'المنتج',
  receipt: 'الإيصال',
  line: 'السطر',
  item: 'الصنف',
};

/**
 * Verbs → Arabic **infinitive** (اسم مصدر / مصدر), which is the form that fits
 * both "لا يمكن ترحيل الفاتورة" and "Only … can be posted".
 */
const ACTION_AR: Readonly<Record<string, string>> = {
  post: 'ترحيل',
  approve: 'اعتماد',
  award: 'ترسية',
  reject: 'رفض',
  convert: 'تحويل',
  complete: 'إكمال',
  cancel: 'إلغاء',
  reverse: 'عكس',
  start: 'بدء',
  ship: 'شحن',
  send: 'إرسال',
  submit: 'إرسال',
  pack: 'تغليف',
  pick: 'تجهيز',
  freeze: 'تجميد',
  count: 'عدّ',
  activate: 'تفعيل',
  expire: 'إنهاء',
  match: 'مطابقة',
  clear: 'تسوية',
  release: 'تحرير',
  restore: 'استعادة',
  edit: 'تعديل',
  generate: 'إنشاء',
  record: 'تسجيل',
  retire: 'إهلاك',
  capitalize: 'رسملة',
  dun: 'مطالبة',
  return: 'إرجاع',
  adjust: 'تسوية',
  receive: 'استلام',
  archive: 'أرشفة',
  confirm: 'تأكيد',
  confirmed: 'تأكيد',
  'short-closed': 'إغلاق',
  billed: 'إصدار فاتورة',
  invoice: 'إصدار فاتورة',

  // Past-participle aliases. The service layer is not consistent about which
  // form it uses in "Only … can be <verb>" ("can be posted" vs "can be
  // completed" vs "can be short-closed"), so both forms map to the same Arabic
  // infinitive. Without these, a participle-shaped message silently fell
  // through the whole rule set.
  posted: 'ترحيل',
  reversed: 'عكس',
  completed: 'إكمال',
  cancelled: 'إلغاء',
  converted: 'تحويل',
  approved: 'اعتماد',
  released: 'تحرير',
  picked: 'تجهيز',
  packed: 'تغليف',
  updated: 'تحديث',
  activated: 'تفعيل',
  sent: 'إرسال',
  awarded: 'ترسية',
  frozen: 'تجميد',
  counted: 'عدّ',
  rejected: 'رفض',
  submitted: 'إرسال',
  archived: 'أرشفة',
  started: 'بدء',
  edited: 'تعديل',
  generated: 'إنشاء',
  marked: 'تعليم',
  matched: 'مطابقة',
  cleared: 'تسوية',
  bounced: 'ارتداد',
  applied: 'تطبيق',
  received: 'استلام',
  shipped: 'شحن',
  expired: 'إنهاء',
  created: 'إنشاء',
  deleted: 'حذف',
  saved: 'حفظ',
  recorded: 'تسجيل',
  returned: 'إرجاع',
  issued: 'إصدار',
  quoted: 'تسعير',
};

/** Past-participle / status tokens → Arabic. Used by the "already" family. */
const STATE_AR: Readonly<Record<string, string>> = {
  posted: 'مرحّلة',
  reversed: 'معكوسة',
  completed: 'مكتملة',
  cancelled: 'ملغاة',
  converted: 'محوَّلة',
  approved: 'معتمدة',
  released: 'محرَّرة',
  picked: 'مجهَّزة',
  packed: 'مغلفة',
  updated: 'محدَّثة',
  activated: 'مفعَّلة',
  sent: 'مُرسلة',
  awarded: 'مُسندة',
  frozen: 'مجمَّدة',
  counted: 'معدودة',
  rejected: 'مرفوضة',
  submitted: 'مُرسلة',
  archived: 'مؤرشفة',
  started: 'مبتدأة',
  edited: 'معدَّلة',
  generated: 'مُنشأة',
  marked: 'معلَّمة',
  matched: 'مطابَقة',
  cleared: 'مسوّاة',
  bounced: 'مرتدّة',
  applied: 'مطبَّقة',
  received: 'مستلمة',
  shipped: 'مُشحنة',
  expired: 'منتهية',
  created: 'منشأة',
  deleted: 'محذوفة',
  saved: 'محفوظة',
  recorded: 'مسجَّلة',
  returned: 'مُرجَعة',
  issued: 'صادرة',
  quoted: 'مسعَّرة',
  retired: 'مُهمَلة',
  capitalized: 'مُرسمَلة',
  invoiced: 'مُصدَرة الفاتورة',
};

/**
 * Status tokens inside "Only <status …> <entity> can be <verb>". These are
 * adjectives describing the entity's current state.
 */
const STATUS_AR: Readonly<Record<string, string>> = {
  draft: 'مسودة',
  posted: 'مرحّلة',
  'partially posted': 'مرحّلة جزئياً',
  approved: 'معتمدة',
  sent: 'مُرسلة',
  received: 'مستلمة',
  'partially received': 'مستلمة جزئياً',
  delivered: 'مسلَّمة',
  'partially delivered': 'مسلَّمة جزئياً',
  // Was `معلَّقة`, which in Arabic business register means *on hold / suspended* —
  // so "Only pending orders can be approved" rendered as "…إلا في حالة «معلّقة»",
  // telling the operator to put the order into a state it can never be in. The
  // badge and the status filter both say «قيد الانتظار»; this now agrees, and the
  // phrase carries no gender so it fits every entity.
  pending: 'قيد الانتظار',
  cancelled: 'ملغاة',
  completed: 'مكتملة',
  'partially completed': 'مكتملة جزئياً',
  counted: 'معدودة',
  frozen: 'مجمَّدة',
  matched: 'مطابَقة',
  cleared: 'مسوّاة',
  reversed: 'معكوسة',
  'in-progress': 'قيد التنفيذ',
  'in progress': 'قيد التنفيذ',
  scheduled: 'مجدولة',
  processing: 'قيد المعالجة',
  submitted: 'مُرسلة',
  rejected: 'مرفوضة',
  active: 'نشطة',
  inactive: 'متوقفة',
  passing: 'ناجحة',
  awarded: 'مُسندة',
  shipped: 'مُشحنة',
  picking: 'قيد التجهيز',
  packed: 'مغلفة',
  open: 'مفتوحة',
  closed: 'مغلقة',
};

/**
 * Field tokens for "`<field> is required`", so the message names the field
 * instead of saying "a value is required".
 */
const FIELD_AR: Readonly<Record<string, string>> = {
  source: 'المصدر',
  destination: 'الوجهة',
  warehouse: 'المستودع',
  product: 'المنتج',
  quantity: 'الكمية',
  counterparty: 'الطرف الآخر',
  title: 'العنوان',
  'scheduled date': 'تاريخ الجدولة',
  'scheduleddate': 'تاريخ الجدولة',
  reason: 'السبب',
  'return reason': 'سبب الإرجاع',
  'hold reason': 'سبب الحجز',
  'scrap reason': 'سبب الهالك',
  'failure reason': 'سبب الفشل',
  'downtime reason': 'سبب التوقف',
  'credit reason': 'سبب الخصم',
  'short-close reason': 'سبب الإغلاق الجزئي',
  'a reason': 'السبب',
  name: 'الاسم',
  'plan name': 'اسم الخطة',
  code: 'الكود',
  date: 'التاريخ',
  currency: 'العملة',
  account: 'الحساب',
  parameter: 'المعامل',
  check: 'الفحص',
};

/** Firebase Auth error codes → Arabic. */
const AUTH_AR: Readonly<Record<string, string>> = {
  'auth/invalid-credential': 'بيانات الدخول غير صحيحة. تأكد من البريد الإلكتروني وكلمة المرور.',
  'auth/wrong-password': 'كلمة المرور غير صحيحة.',
  'auth/invalid-email': 'صيغة البريد الإلكتروني غير صحيحة.',
  'auth/user-not-found': 'لا يوجد حساب بهذا البريد الإلكتروني.',
  'auth/user-disabled': 'هذا الحساب معطّل. راجع مدير النظام.',
  'auth/too-many-requests': 'محاولات كثيرة خلال وقت قصير. انتظر قليلاً ثم أعد المحاولة.',
  'auth/network-request-failed': 'تعذّر الاتصال بالإنترنت. تحقق من الاتصال ثم أعد المحاولة.',
  'auth/requires-recent-login': 'انتهت مدة الجلسة. سجّل الدخول من جديد ثم أعد المحاولة.',
  'auth/weak-password': 'كلمة المرور ضعيفة. يجب أن تتكون من 8 أحرف على الأقل.',
  'auth/email-already-in-use': 'هذا البريد الإلكتروني مستخدم بالفعل.',
  'auth/operation-not-allowed': 'طريقة الدخول هذه غير مفعّلة. راجع مدير النظام.',
  'auth/invalid-verification-code': 'رمز التحقق غير صحيح أو انتهت صلاحيته.',
  'auth/popup-closed-by-user': 'تم إغلاق نافذة تسجيل الدخول قبل الانتهاء.',
};

/** Infrastructure-level failures. Matches the original 9 entries, unchanged. */
const INFRA_RULES: ReadonlyArray<{ test: (m: string) => boolean; ar: string }> = [
  {
    test: (m) => m.includes('Role document') && m.includes('not found'),
    ar: 'الدور المرتبط بحسابك غير موجود. راجع مدير النظام.',
  },
  {
    test: (m) => m.includes('has no role assignment') || m.includes('User has no role'),
    ar: 'لم يتم تعيين دور لحسابك. راجع مدير النظام.',
  },
  {
    test: (m) => m.includes('is deactivated') || m.includes('User is deactivated'),
    ar: 'تم تعطيل دورك. راجع مدير النظام.',
  },
  {
    test: (m) => m.includes('User is not authenticated'),
    ar: 'انتهت جلستك. سجّل الدخول من جديد ثم أعد المحاولة.',
  },
  {
    test: (m) => m.includes('the acting user could not be resolved'),
    ar: 'تعذّر التحقق من هوية المستخدم المنفّذ. أعد تسجيل الدخول.',
  },
  {
    test: (m) => codeMatches(m, 'permission-denied') || m.includes('Missing or insufficient permissions'),
    ar: 'لا تملك صلاحية تنفيذ هذه العملية. راجع مدير النظام.',
  },
  // Role-assignment refusals from `api/_lib/roles.ts`. These reached the Users
  // role picker as raw English, because the page assigned the server's `err.error`
  // straight into a form error sitting next to Arabic copy. Authorization
  // failures are still SHOWN — translated, not hidden, and never converted into a
  // success. Each is a real refusal the operator must be able to act on, so the
  // Arabic names the remedy rather than restating "forbidden".
  {
    test: (m) => m.includes('Cannot assign an inactive role'),
    ar: 'لا يمكن إسناد هذا الدور لأنه غير مُفعّل. فعّل الدور أولاً من صفحة الأدوار.',
  },
  {
    test: (m) => m.includes('Insufficient permissions to assign this role'),
    ar: 'لا تملك الصلاحيات اللازمة لإسناد هذا الدور.',
  },
  {
    test: (m) => m.includes('You cannot assign a role to your own account'),
    ar: 'لا يمكنك إسناد دور إلى حسابك نفسه.',
  },
  {
    test: (m) => m.includes('Invalid role'),
    ar: 'الدور المحدد غير صالح.',
  },
  {
    // Firestore words this several ways, and neither the verb form nor the
    // article is fixed: the real payloads are "the query requires an index",
    // "7 queries require a composite index" and "no composite index matches
    // this query". An earlier `requires (?:a composite |a )?index` matched none
    // of those three, which is why a genuine missing-index failure fell through
    // to the generic failed-precondition message.
    test: (m) =>
      /not-indexed/i.test(m) ||
      /\brequir\w*\s+(?:an?|the)?\s*(?:composite\s+)?index/i.test(m) ||
      /missing (?:composite )?index/i.test(m) ||
      /no (?:composite )?index/i.test(m),
    ar: 'تعذّر تنفيذ الاستعلام: فهرس قاعدة البيانات المطلوب مفقود. راجع مدير النظام.',
  },
  {
    test: (m) => codeMatches(m, 'failed-precondition'),
    ar: 'تعذّر تنفيذ العملية بسبب إعداد غير مكتمل في النظام. راجع مدير النظام.',
  },
  {
    test: (m) =>
      m.includes('unavailable') ||
      m.includes('deadline-exceeded') ||
      m.includes('network-request-failed') ||
      m.includes('Failed to fetch'),
    ar: 'تعذّر الاتصال بخدمة البيانات. تحقق من الاتصال ثم أعد المحاولة.',
  },
  {
    test: (m) => m.includes('exceeds the maximum number of writes'),
    ar: 'تجاوزت العملية الحد المسموح به من عمليات الكتابة. قلّل عدد العناصر وأعد المحاولة.',
  },
  // ---- Firestore / HTTP status codes -------------------------------------
  //
  // The rules above match the SPELLING the modular SDK uses for its error codes
  // (`permission-denied`, `failed-precondition`). The same condition reaches the
  // UI spelled differently depending on which layer produced it: the REST /
  // callable surface uses SCREAMING_SNAKE (`PERMISSION_DENIED`), a proxy or test
  // double may use PascalCase, and an HTTP failure carries the bare status
  // number. `codeMatches` folds all of those onto one comparison, so a
  // permission refusal is translated instead of degrading to the generic
  // fallback — which is how a real refusal was reaching the screen as raw
  // `FAILED_PRECONDITION` / `PERMISSION_DENIED` in the first place.
  {
    test: (m) => /\bforbidden\b/i.test(m) || /\(\s*40[13]\s*\)/.test(m) || /\bstatus:?\s*40[13]\b/i.test(m),
    ar: 'رُفض الطلب: لا تملك صلاحية تنفيذ هذه العملية. راجع مدير النظام.',
  },
];

/**
 * True when `message` contains `code` under any spelling a caller might use:
 * `permission-denied`, `permission_denied`, `PERMISSION_DENIED`,
 * `PermissionDenied`. Casing and the `-`/`_`/camelCase boundary are folded away
 * before the comparison, so one rule covers every layer that can raise the
 * condition.
 */
function codeMatches(message: string, code: string): boolean {
  const fold = (s: string) => s.toLowerCase().replace(/[-_\s]+/g, '');
  const hay = fold(message);
  const needle = fold(code);
  // Require the code to stand alone rather than merely appear inside a longer
  // word, so `permission-denied` cannot match an unrelated `xpermissionydeniedz`.
  let at = hay.indexOf(needle);
  while (at !== -1) {
    const before = hay[at - 1];
    const after = hay[at + needle.length];
    const boundary = (c: string | undefined) => c === undefined || !/[a-z0-9]/.test(c);
    if (boundary(before) && boundary(after)) return true;
    at = hay.indexOf(needle, at + 1);
  }
  return false;
}

function lookup(map: Readonly<Record<string, string>>, key: string): string | null {
  return map[key.trim().toLowerCase()] ?? null;
}

/** "entries" → "entry", "invoices" → "invoice", "boxes" → "box". */
function singularize(word: string): string {
  return word.replace(/ies\b/, 'y').replace(/ves\b/, 'f').replace(/(ses|xes|zes|ches|shes)\b/, '$1').replace(/s$/, '');
}

/** Looks up an entity, trying the plural form before giving up. */
function lookupEntity(key: string): string | null {
  const k = key.trim().toLowerCase();
  return lookup(ENTITY_AR, k) ?? lookup(ENTITY_AR, singularize(k));
}

/**
 * Resolves the domain noun in "<Entity> not found", coping with the qualifiers
 * services prepend ("Referenced", "Associated", "Source", …), the plural they
 * use, and the trailing clause they append ("… not found after update",
 * "Stock level not found for hold").
 *
 * Order matters: the full phrase is tried FIRST so a compound entity that is in
 * the dictionary on its own ("Destination bin", "Payment account") keeps its
 * specific Arabic, and only then are qualifiers peeled off.
 */
function resolveEntity(rawEntity: string): string | null {
  let e = rawEntity.trim().toLowerCase();

  // Trailing qualifier: "not found after update", "not found for lot release".
  e = e.replace(/\s+(after\s+update|for\s+[\w\s-]+)$/, '');
  // Trailing copula / verb the services slip in: "lot was", "entry is".
  e = e.replace(/\s+(is|was|were|are|has|have|been)\b.*$/, '');
  e = e.replace(/^(this|the|an|a)\s+/, '').trim();

  // 1. Exact compound match, before any qualifier is stripped.
  const exact = lookupEntity(e);
  if (exact) return exact;

  // 2. Peel leading qualifiers, repeatedly ("customer return inspection lot").
  for (;;) {
    const next = e.replace(
      /^(referenced|associated|linked|source|destination|parent|returned|inspection|customer return|supplier|receipt|payment)\s+/,
      '',
    );
    if (next === e) break;
    e = next;
    const direct = lookupEntity(e);
    if (direct) return direct;
  }

  return null;
}

/**
 * Resolves the right-hand side of "… can only be X against a posted goods
 * receipt" — an "<status> <entity>" phrase rather than a bare entity.
 */
function resolveAgainstPhrase(raw: string): string | null {
  const cleaned = raw.trim().replace(/^an?\s+|^the\s+/, '').replace(/\.$/, '');
  const words = cleaned.toLowerCase().split(/\s+/).filter(Boolean);

  // Longest suffix that is a known entity, with the remainder as a status.
  for (let take = words.length; take >= 1; take--) {
    const entity = lookupEntity(words.slice(words.length - take).join(' '));
    if (!entity) continue;
    const prefix = words.slice(0, words.length - take).join(' ');
    const status = STATUS_AR[prefix];
    if (status) return `${status} ${entity}`;
    if (!prefix) return entity;
  }
  return null;
}

/**
 * Consumes a run of leading status words, longest-first, and returns their
 * Arabic plus whatever words are left over. "completed passing" → ['مكتملة',
 * 'ناجحة'] with nothing left. Returns null if the FIRST word is not a status,
 * because a chunk whose leading token is unrecognised must not be silently
 * downgraded to a one-status rule.
 */
function drainStatusWords(words: string[]): { statuses: string[]; rest: string[] } | null {
  const statuses: string[] = [];
  let i = 0;
  while (i < words.length) {
    let hit = -1;
    // Longest match wins so "partially delivered" beats "partially".
    for (let take = words.length - i; take >= 1; take--) {
      if (STATUS_AR[words.slice(i, i + take).join(' ')]) {
        hit = take;
        break;
      }
    }
    if (hit === -1) break;
    statuses.push(STATUS_AR[words.slice(i, i + hit).join(' ')]!);
    i += hit;
  }
  if (statuses.length === 0) return null;
  return { statuses, rest: words.slice(i) };
}

/** "Only <status phrase> <entity> can be <verb>." */
function translateOnlyCan(raw: string): string | null {
  const m = /^only\s+(.+?)\s+(?:can|could)\s+(?:be\s+)?([a-z-]+)/i.exec(raw);
  if (!m) return null;
  const [, statusPhrase = '', action = ''] = m;

  // "only sent or partially received purchase orders" → ["sent",
  // "partially received purchase orders"]. Each chunk contributes a status; the
  // entity comes from the trailing noun phrase of whichever chunk carries one.
  const chunks = statusPhrase
    .toLowerCase()
    .split(/\s+or\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (chunks.length === 0) return null;

  let entity: string | null = null;
  const statuses: string[] = [];

  for (const chunk of chunks) {
    const words = chunk.split(/\s+/).filter(Boolean);

    // Longest trailing span that is a known entity — longest-first, so
    // "purchase orders" wins over the ambiguous bare "orders".
    let matched = false;
    for (let take = words.length; take >= 1; take--) {
      const candidate = lookupEntity(words.slice(words.length - take).join(' '));
      if (!candidate) continue;

      const prefix = words.slice(0, words.length - take);
      let prefixStatuses: string[] = [];
      if (prefix.length > 0) {
        const drained = drainStatusWords(prefix);
        // An unrecognised status word must not be silently dropped: that would
        // turn a two-state rule into a wrong one-state rule.
        if (!drained || drained.rest.length > 0) continue;
        prefixStatuses = drained.statuses;
      }
      entity = entity ?? candidate;
      statuses.push(...prefixStatuses);
      matched = true;
      break;
    }

    if (!matched) {
      // The chunk may be a bare status ("sent", "draft") with no entity at all.
      const whole = STATUS_AR[chunk];
      if (!whole) return null;
      statuses.push(whole);
    }
  }

  if (!entity) return null;
  const verb = ACTION_AR[action.toLowerCase()];
  if (!verb) return null;

  const states =
    statuses.length === 1
      ? statuses[0]!
      : `${statuses.slice(0, -1).join('، ')} أو ${statuses[statuses.length - 1]}`;
  // "لا يمكن ترحيل الفاتورة إلا في حالة «مسودة»." — no gendered clitic.
  return `لا يمكن ${verb} ${entity} إلا في حالة «${states}».`;
}

/**
 * Self-action blocks: "Cannot approve your own production order",
 * "Cannot complete a work order you created".
 */
function translateOwnAction(raw: string): string | null {
  const withOwn = /^cannot\s+([a-z-]+)\s+(?:a\s+|an\s+|the\s+)?(.+?)\s+(?:that\s+)?you\s+created$/i.exec(raw);
  if (withOwn) {
    const verb = ACTION_AR[withOwn[1]!.toLowerCase()];
    const entity = resolveEntity(withOwn[2]!);
    if (verb && entity) {
      return `لا يمكنك ${verb} ${entity} الذي أنشأته بنفسك. اطلب من مستخدم آخر تنفيذ ذلك.`;
    }
  }

  const direct = /^cannot\s+([a-z-]+)\s+your\s+own\s+(.+)$/i.exec(raw);
  if (direct) {
    const verb = ACTION_AR[direct[1]!.toLowerCase()];
    const entity = resolveEntity(direct[2]!);
    if (verb && entity) {
      return `لا يمكنك ${verb} ${entity} الذي أنشأته بنفسك. اطلب من مستخدم آخر تنفيذ ذلك.`;
    }
  }

  // "Cannot approve a planned order generated by your own MRP run" — the
  // entity sits before the "your own" clause.
  if (/^cannot\s+[a-z-]+.*\byour own\b/i.test(raw)) {
    const verb = ACTION_AR[/^cannot\s+([a-z-]+)/i.exec(raw)?.[1]?.toLowerCase() ?? ''];
    if (verb) {
      const tail = /\b(?:a|an|the)\s+([a-z\s-]+?)\s+generated by\b/i.exec(raw)?.[1];
      const entity = tail ? resolveEntity(tail) : null;
      return entity
        ? `لا يمكنك ${verb} ${entity} الذي أنشأته بنفسك. اطلب من مستخدم آخر تنفيذ ذلك.`
        : `لا يمكنك ${verb} السجل الذي أنشأته بنفسك. اطلب من مستخدم آخر تنفيذ ذلك.`;
    }
  }

  return null;
}

/**
 * "<Entity> is already <state>." / "<Entity> already has a <thing>." /
 * "Asset has already been retired."
 */
function translateAlready(raw: string): string | null {
  const has = /^(.+?)\s+(?:is\s+|are\s+|has\s+)?already\s+has\s+(?:an?|the)\s+(.+)$/i.exec(raw);
  if (has) {
    const entity = resolveEntity(has[1]!);
    const thing = resolveEntity(has[2]!.replace(/\.$/, ''));
    if (entity && thing) return `${entity} مرتبط بـ${thing} بالفعل.`;
  }

  // "Asset has already been retired" — the form used for fixed assets.
  const hasBeen = /^(.+?)\s+(?:is|are|has|have|was|were)\s+already\s+been\s+([a-z-]+)/i.exec(raw);
  if (hasBeen) {
    const entity = resolveEntity(hasBeen[1]!);
    const state = STATE_AR[hasBeen[2]!.toLowerCase()];
    if (entity && state) return `${entity} ${state} بالفعل.`;
  }

  // "<Entity> is already <state>" — checked BEFORE the copula-less form so the
  // status adjective is used rather than the action infinitive.
  const is = /^(.+?)\s+(?:is|are)\s+already\s+([a-z-]+)/i.exec(raw);
  if (is) {
    const entity = resolveEntity(is[1]!);
    const state = STATE_AR[is[2]!.toLowerCase()] ?? STATUS_AR[is[2]!.toLowerCase()];
    if (entity && state) return `${entity} ${state} بالفعل.`;
    if (entity) return `${entity} متعامل معه بالفعل.`;
  }

  // "<Entity> already <participle>" with no copula: "Delivery already
  // invoiced", "Quotation already converted to a sales order".
  const bare = /^(.+?)\s+already\s+([a-z-]+)/i.exec(raw);
  if (bare) {
    const entity = resolveEntity(bare[1]!);
    const state = STATE_AR[bare[2]!.toLowerCase()];
    if (entity && state) return `${entity} ${state} بالفعل.`;
  }

  return /^entry\s+already\s+reversed$/i.test(raw) ? 'القيد المحاسبي معكوس بالفعل.' : null;
}

/**
 * "<field> is required." / "A <field> reason is required."
 *
 * Resolves compositionally: "source warehouse" = FIELD_AR.source combined with
 * the Arabic for "warehouse", so the message names the field.
 */
function translateRequired(raw: string): string | null {
  const m = /^a\s+(.+?)\s+is\s+required$/i.exec(raw) ?? /^(.+?)\s+is\s+required$/i.exec(raw);
  if (!m) return null;
  const field = m[1]!.trim().toLowerCase();

  const direct = lookup(FIELD_AR, field) ?? lookup(ENTITY_AR, field);
  if (direct) return `يجب تحديد ${direct}.`;

  const words = field.split(/\s+/).filter(Boolean);
  for (let split = words.length - 1; split >= 1; split--) {
    const modifier = words.slice(0, split).join(' ');
    const head = words.slice(split).join(' ');
    const modAr = lookup(FIELD_AR, modifier) ?? lookup(FIELD_AR, singularize(modifier));
    const headAr =
      lookup(FIELD_AR, head) ?? lookup(FIELD_AR, singularize(head)) ?? lookupEntity(head);
    if (modAr && headAr) {
      // Arabic is head-first, so the modifier lands after the noun.
      return `يجب تحديد ${headAr} ${modAr}.`;
    }
  }
  return null;
}

/** Insufficient-stock family — the most common validation block. */
function translateInsufficient(raw: string): string | null {
  if (!/^insufficient\b/i.test(raw)) return null;
  const entity = resolveEntity(raw.replace(/^insufficient\s+/i, '').replace(/\s*$/, ''));
  if (entity) return `الكمية المتاحة غير كافية للـ${entity}. راجع الرصيد المتاح.`;
  return 'الكمية المتاحة غير كافية. راجع الرصيد المتاح.';
}

/** Bare "Cannot <verb> …" once the verb is known but the object is not. */
function translateCannot(raw: string): string | null {
  const m = /^cannot\s+([a-z-]+)/i.exec(raw);
  if (!m) return null;
  const verb = ACTION_AR[m[1]!.toLowerCase()];
  if (!verb) return null;
  // `السجل` is not decoration: the verbs in `ACTION_AR` are masdars (إلغاء،
  // اعتماد، ترحيل، …), which are TRANSITIVE in Arabic. Emitting the bare masdar
  // produced "لا يمكن إلغاء في الحالة الحالية" — a verb with no object, i.e. a
  // broken sentence. Naming the object makes it grammatical for every entry.
  return `لا يمكن ${verb} السجل في الحالة الحالية. راجع حالة السجل ثم أعد المحاولة.`;
}

/**
 * Ordered rule set. Order matters: the most specific shape wins, because
 * "Only draft invoices can be posted" also matches a looser "cannot" rule.
 */
const BUSINESS_RULES: ReadonlyArray<(raw: string) => string | null> = [
  // ---- Irreversible-ownership refusals ------------------------------------
  // These two are the only guards in the app that a mistake cannot be undone
  // from: demote the last owner and nobody can administer users again. They
  // reached the Users page as raw English next to Arabic copy, so the operator
  // saw a refusal they could not act on. Named here, with the remedy.
  (raw) =>
    /remove the last active owner account/i.test(raw)
      ? 'لا يمكن تنفيذ هذا التغيير: سيصبح آخر حساب مالك بلا مالك آخر. رقِّ حساباً آخر إلى مالك أولاً.'
      : null,
  (raw) =>
    /remove the last active account able to manage roles/i.test(raw)
      ? 'لا يمكن تنفيذ هذا التغيير: سيصبح آخر حساب يملك صلاحية إدارة الأدوار. أسند صلاحية "إدارة الأدوار" إلى حساب نشط آخر أولاً.'
      : null,
  (raw) =>
    /restore.*role no longer exists|cannot restore: the assigned role/i.test(raw)
      ? 'لا يمكن استعادة الحساب: الدور المرتبط به غير موجود أو معطّل. أسند دوراً صالحاً أولاً.'
      : null,
  // Accounting: the most repeated bespoke family (11 sites).
  (raw) =>
    /^credit limit exceeded/i.test(raw)
      ? 'تجاوز هذا العميل حد الائتمان المسموح به. راجع حد الائتمان في ملف العميل أو سجّل دفعة لتخفيض المديونية قبل الترحيل.'
      : null,
  (raw) =>
    /^auto-posting is disabled/i.test(raw)
      ? 'الترحيل التلقائي معطّل. فعّله من إعدادات المحاسبة، أو رحّل القيد المحاسبي يدوياً.'
      : null,
  (raw) =>
    /^failed to post the accounting journal entry/i.test(raw)
      ? 'تعذّر ترحيل القيد المحاسبي. تأكد من تفعيل الترحيل التلقائي ومن اختيار الحسابات المطلوبة في إعدادات المحاسبة.'
      : null,
  (raw) =>
    /^failed to create accounting journal entry$/i.test(raw)
      ? 'تعذّر إنشاء القيد المحاسبي. تأكد من إعداد الحسابات في إعدادات المحاسبة.'
      : null,
  (raw) =>
    /account .*must be configured|cash or bank account must be configured/i.test(raw)
      ? 'الحساب النقدي أو البنكي غير محدد في إعدادات المحاسبة. راجع مدير النظام.'
      : null,
  (raw) =>
    /^exchange gain\/loss account is not configured/i.test(raw)
      ? 'حساب فروق أسعار الصرف غير محدد في إعدادات المحاسبة. راجع مدير النظام.'
      : null,
  (raw) =>
    /no open fiscal period|no open period/i.test(raw)
      ? 'لا توجد فترة محاسبية مفتوحة لهذا التاريخ. افتح فترة محاسبية أو اختر تاريخاً ضمن فترة مفتوحة.'
      : null,
  (raw) =>
    /^depreciation journal entry must balance$/i.test(raw)
      ? 'قيد الإهلاك غير متوازن. راجع المبالغ المدينة والدائنة.'
      : null,

  // Authentication / profile — these are rendered on the login screen and the
  // profile form, so they are among the most-read messages in the app.
  (raw) =>
    /^please enter a valid email address/i.test(raw)
      ? 'يرجى إدخال بريد إلكتروني صحيح.'
      : null,
  (raw) =>
    /^current password is incorrect/i.test(raw)
      ? 'كلمة المرور الحالية غير صحيحة.'
      : null,
  (raw) =>
    /^new password is too weak\.? minimum 8 characters required\.?$/i.test(raw)
      ? 'كلمة المرور الجديدة ضعيفة. يجب أن تتكون من 8 أحرف على الأقل.'
      : null,
  (raw) =>
    /^you must be logged in to change your password/i.test(raw)
      ? 'يجب تسجيل الدخول لتغيير كلمة المرور.'
      : null,
  (raw) =>
    /^please log out and log in again before changing your password/i.test(raw)
      ? 'سجّل الخروج ثم أعد الدخول قبل تغيير كلمة المرور.'
      : null,
  (raw) =>
    /^you must be logged in to update your profile/i.test(raw)
      ? 'يجب تسجيل الدخول لتحديث بياناتك.'
      : null,
  (raw) =>
    /^unable to send password reset email/i.test(raw)
      ? 'تعذّر إرسال بريد إعادة تعيين كلمة المرور. حاول مرة أخرى.'
      : null,
  (raw) =>
    /^unable to change password/i.test(raw)
      ? 'تعذّر تغيير كلمة المرور. حاول مرة أخرى.'
      : null,
  (raw) =>
    /^too many (requests|attempts)/i.test(raw)
      ? 'محاولات كثيرة خلال وقت قصير. انتظر قليلاً ثم أعد المحاولة.'
      : null,

  // "<X> can only be <verb> against <Y>" — the cross-document guard family
  // that keeps a delivery from being invoiced against the wrong order.
  (raw) => {
    const m = /^(.+?)\s+can only be\s+([a-z-]+)\s+against\s+(.+)$/i.exec(raw);
    if (!m) return null;
    const subject = resolveEntity(m[1]!);
    const verb = ACTION_AR[m[2]!.toLowerCase()];
    const against = resolveAgainstPhrase(m[3]!);
    if (!subject || !verb || !against) return null;
    return `لا يمكن ${verb} ${subject} إلا مقابل ${against}.`;
  },

  // Date-ordering guards: "effectiveTo must be after effectiveFrom".
  (raw) =>
    /must be after|must be today or later|end must be after its start/i.test(raw)
      ? 'تاريخ النهاية يجب أن يكون بعد تاريخ البداية.'
      : null,

  // "<Subject> must have <thing>" / "must contain at least one <thing>".
  (raw) => {
    const m = /^(?:an?\s+)?(.+?)\s+must have (?:at least )?(?:an?|the)\s+(.+)$/i.exec(raw);
    if (!m) return null;
    const subject = resolveEntity(m[1]!) ?? lookup(FIELD_AR, m[1]!.trim().toLowerCase());
    const thing = lookupEntity(m[2]!.replace(/\.$/, ''));
    if (subject && thing) return `يجب أن يحتوي ${subject} على ${thing} واحد على الأقل.`;
    return null;
  },

  // "There is nothing to save/record" — a no-op the user mistook for a failure.
  (raw) =>
    /^no .+ changes to save$/i.test(raw)
      ? 'لا توجد تغييرات لحفظها. عدّل السجل أولاً.'
      : null,

  // "<Subject> has no <thing>" / "is no longer <state>".
  (raw) => {
    const m = /^(.+?)\s+has no\s+(.+?)\.?$/i.exec(raw);
    if (!m) return null;
    const subject = resolveEntity(m[1]!);
    const thing = lookupEntity(m[2]!) ?? lookup(ENTITY_AR, m[2]!.replace(/s$/, ''));
    if (subject && thing) return `${subject} لا يحتوي على ${thing}.`;
    return null;
  },

  // Accounting / AR specific guards a clerk hits directly.
  (raw) =>
    /^invoice has no outstanding balance$/i.test(raw)
      ? 'لا يوجد رصيد مستحق على هذه الفاتورة.'
      : null,
  (raw) =>
    /^invoice is not overdue yet$/i.test(raw)
      ? 'لم يتم تجاوز تاريخ استحقاق هذه الفاتورة بعد.'
      : null,
  (raw) =>
    /^depreciation run has no lines to post$/i.test(raw)
      ? 'دورة الإهلاك لا توجد بها بنود للترحيل.'
      : null,

  // Duplicate-code rejection, from `src/lib/codeGenerator.ts`:
  // `Supplier code "SUP-001" is already in use`. The id must not be echoed back
  // into the form field, and the message must not be English.
  (raw) => {
    const m = /^(?:an?\s+)?.+?\s+code\s+"[^"]*"\s+is already in use$/i.test(raw);
    if (!m) return null;
    return 'الكود مستخدم بالفعل في سجلات أخرى. اختر كوداً مختلفاً.';
  },

  // Self-action blocks.
  translateOwnAction,

  // Optimistic-concurrency: "… changed … retry".
  (raw) =>
    /changed (?:while|before|after)|changed after validation|changed before the/i.test(raw)
      ? 'تم تعديل هذا السجل من مستخدم آخر أثناء عمليتك. أعد تحميل البيانات ثم أعد المحاولة.'
      : null,

  translateInsufficient,

  // Shape families.
  translateOnlyCan,
  translateAlready,
  translateRequired,

  // "<X> not found" — the largest family by far.
  (raw) => {
    const idx = raw.toLowerCase().indexOf('not found');
    if (idx === -1) return null;
    // "is not available" / "is not linked" are different meanings and must not
    // be folded into "not found".
    if (/is\s+not\s+(available|linked|quality released|posted|approved|counted)\b/i.test(raw)) {
      return null;
    }
    const entity = resolveEntity(raw.slice(0, idx));
    if (!entity) return null;
    return `تعذّر العثور على ${entity}. تأكد من صحة البيانات ثم أعد المحاولة.`;
  },

  // Quantity / numeric validation.
  (raw) => {
    if (!/must be\s+(?:a\s+)?(?:positive|non-negative)/i.test(raw)) return null;
    return 'القيمة المدخلة غير صالحة. يجب أن تكون الكمية أكبر من صفر.';
  },
  (raw) =>
    /must be a valid|is not a valid date|invalid [a-z]/i.test(raw)
      ? 'القيمة المدخلة غير صالحة. راجع الحقل وأعد المحاولة.'
      : null,

  // "<X> must contain at least one <thing>".
  (raw) => {
    const m = /^(.+?)\s+must contain at least one\s+(.+)$/i.exec(raw);
    if (!m) return null;
    const thing = lookupEntity(m[2]!);
    if (!thing) return null;
    return `يجب أن يحتوي السجل على ${thing} واحد على الأقل.`;
  },

  // A cancel that consumed material. The service names the correct remedy
  // ("Use short-close to abandon the unproduced remainder") and the in-dialog
  // warning names it too — and this generic fallback used to throw both away,
  // leaving the operator with a sentence that named neither the reason nor the
  // fix. Kept ahead of `translateCannot` for exactly that reason.
  (raw) => {
    if (!/^cannot\s+cancel\b/i.test(raw)) return null;
    if (!/use\s+short-?close/i.test(raw)) return null;
    const order = /production order ([A-Za-z0-9-]+)/i.exec(raw)?.[1];
    return `لا يمكن إلغاء أمر الإنتاج${order ? ` ${order}` : ''} لأنه استهلك مواد واستلم منتجات. الإلغاء سيترك المواد المصروفة والمنتجات المستلمة بلا تبرير. استخدم «الإغلاق المبكر» للتخلّي عن الكمية غير المنتجة.`;
  },

  // A cancel blocked because shop-floor time was recorded against the order.
  (raw) => {
    if (!/^cannot\s+cancel\b/i.test(raw)) return null;
    if (!/work has been recorded/i.test(raw)) return null;
    return 'لا يمكن إلغاء أمر الإنتاج لأنه مسجَّل عليه وقت عمل فعلي. الإلغاء سيُسقط ذلك الوقت من التكلفة دون قيد ولا عكس. أكمل الأمر، أو اعكس وقت المرحلة أولاً.';
  },

  // A stage edit that tries to carry a lifecycle transition.
  (raw) => {
    if (!/^updateStage cannot change a stage's status/i.test(raw)) return null;
    const move = /status\s+([a-z_]+)\s*→\s*([a-z_]+)/i.exec(raw);
    return move
      ? `لا يمكن تغيير حالة المرحلة مباشرة (${move[1]} ← ${move[2]}). استخدم بدء المرحلة أو إكمالها أو فشلها أو تخطيها — فهي التي تفرض قواعد دورة الحياة.`
      : 'لا يمكن تغيير حالة المرحلة مباشرة. استخدم بدء المرحلة أو إكمالها أو فشلها أو تخطيها.';
  },

  // "Cannot <verb> …" with a known verb but an unknown object.
  translateCannot,

  // Firebase transport wrappers.
  (raw) =>
    /^\[?FirebaseError\]?|Firebase: /.test(raw)
      ? 'تعذّر الاتصال بخدمة البيانات. تحقق من الاتصال ثم أعد المحاولة.'
      : null,
];

/**
 * Returns the Arabic rendering of a known internal error message, or `null` if
 * this module does not recognise it.
 *
 * Arabic input passes through unchanged, so callers can safely pass messages
 * that are already localised.
 */
export function translateError(message: string | null | undefined): string | null {
  if (!message) return null;
  const trimmed = message.trim();
  if (!trimmed) return null;

  // Already Arabic — including a partly-localised message such as
  // "تعذّر ترحيل الاستلام GR-000007"; the text is already readable, so leave
  // it alone rather than mangling it. The ORIGINAL trimmed text is returned,
  // not the period-stripped one below: a hand-written Arabic message keeps the
  // sentence-final punctuation its author wrote, and callers compare store
  // error strings against the exact constant they threw with.
  if (isArabic(trimmed)) return trimmed;

  // A trailing period must not defeat an anchored `$` pattern; services are
  // inconsistent about including it. Only English needs this normalisation.
  const raw = trimmed.replace(/\.$/, '');
  if (!raw) return null;

  // `Error (auth/invalid-credential).` → auth dictionary.
  const auth = AUTH_CODE_RE.exec(raw);
  if (auth) {
    const code = auth[1]!.toLowerCase();
    return AUTH_AR[code] ?? 'تعذّر تسجيل الدخول. تأكد من بيانات الدخول ثم أعد المحاولة.';
  }
  const bareAuth = AUTH_AR[raw.toLowerCase()];
  if (bareAuth) return bareAuth;

  for (const rule of INFRA_RULES) {
    if (rule.test(raw)) return rule.ar;
  }
  for (const rule of BUSINESS_RULES) {
    const ar = rule(raw);
    if (ar) return ar;
  }
  return null;
}

/** Extracts a message from anything a `catch` block might bind. */
function messageOf(error: unknown): string | null {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) {
    const m = (error as { message?: unknown }).message;
    if (typeof m === 'string' && m) return m;
  }
  return null;
}

/**
 * The UNTRANSLATED message of a caught error, or `null`.
 *
 * Almost every caller wants `toUserMessage`. This exists for the rare caller
 * that must CLASSIFY an error rather than display it — `RouteError` matches the
 * raw loader text to decide whether a failed lazy chunk is worth one automatic
 * reload, and translating first would destroy the very pattern it matches on.
 * Never render the result of this function; render `toUserMessage(error)`.
 */
export function rawErrorMessage(error: unknown): string | null {
  return messageOf(error);
}

/**
 * Every message in an error's `cause` chain, outermost first.
 *
 * `throw new Error('save failed', { cause: new Error('Invoice not found') })` is
 * idiomatic modern JS, and the wrapper is the least informative part of it —
 * reading only the outer message showed the generic fallback for failures whose
 * cause we DO understand. Depth-capped so a cyclic chain cannot hang the render.
 */
function messageChain(error: unknown, depth = 0): string[] {
  if (depth > 4) return [];
  const direct = messageOf(error);
  const out: string[] = [];
  if (direct) out.push(direct);

  const cause =
    error && typeof error === 'object' && 'cause' in error
      ? (error as { cause?: unknown }).cause
      : undefined;
  if (cause !== undefined && cause !== null) {
    for (const nested of messageChain(cause, depth + 1)) out.push(nested);
  }
  return out;
}

/**
 * The single entry point for turning a caught error into Arabic UI text.
 *
 * An unrecognised error is NOT hidden: the caller gets an honest, actionable
 * Arabic message and the original English is logged to the console so support
 * can quote it. What it no longer gets is raw English, or an internal
 * identifier, rendered inside the Arabic UI.
 */
export function toUserMessage(
  error: unknown,
  options: { fallback?: string; context?: string } = {},
): string {
  const fallback = options.fallback ?? UNKNOWN_ERROR_AR;
  const chain = messageChain(error);

  if (chain.length === 0) {
    if (error !== undefined && error !== null) {
      console.error('[error] non-Error rejection', error);
    }
    return fallback;
  }

  // First recognised message wins: the wrapper is usually the least informative
  // part, so an outer hit is preferred and the cause is only consulted when the
  // outer message is unrecognised.
  for (const raw of chain) {
    const ar = translateError(raw);
    if (ar) return ar;
  }

  // Unmapped: log the whole chain for support, show Arabic to the user. Never
  // surface `[object Object]` or an internal id.
  console.error(
    `[error] unmapped${options.context ? ` (${options.context})` : ''}:`,
    chain.join(' <- '),
  );
  return fallback;
}