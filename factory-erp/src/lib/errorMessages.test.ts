import { describe, test, expect } from 'vitest';
import { translateError, toUserMessage } from './errorMessages';

/**
 * Arabic here carries full tashkīl ("معلَّقة"), but a test that hard-codes
 * diacritics breaks on a vowel-marking change for no behavioural reason. Strip
 * them before comparing so the assertion tests the WORDS, not the spelling of
 * the vowel marks.
 */
function ar(value: string | null): string {
  return (value ?? '').replace(/[\u064B-\u0652]/g, '');
}

/** Diacritic-insensitive `expect(ar(translateError(x))).toContain(y)`. */
function expectArabic(en: string, ...fragments: string[]): void {
  const actual = ar(translateError(en));
  expect(translateError(en), `no translation for "${en}"`).toBeTruthy();
  for (const f of fragments) expect(actual).toContain(ar(f));
}

describe('translateError — infrastructure', () => {
  test.each([
    ["FirebaseError: permission-denied (Missing or insufficient permissions).", 'لا تملك صلاحية'],
    ['FirebaseError: [code=failed-precondition]', 'إعداد غير مكتمل'],
    ['Failed to fetch', 'تعذّر الاتصال'],
    ['Error (auth/invalid-credential).', 'بيانات الدخول غير صحيحة'],
    ['Error (auth/wrong-password).', 'كلمة المرور غير صحيحة'],
    ['Error (auth/too-many-requests).', 'محاولات كثيرة'],
    ['Error (auth/network-request-failed).', 'الإنترنت'],
    ['Error (auth/user-not-found).', 'لا يوجد حساب'],
    ['Error (auth/user-disabled).', 'هذا الحساب معطّل'],
    ['User has no role assignment', 'لم يتم تعيين دور'],
    ['Account is deactivated', 'تم تعطيل دورك'],
    ['User is not authenticated', 'انتهت جلستك'],
  ])('%s → Arabic', (en, arFragment) => {
    expectArabic(en, arFragment);
  });
});

describe('translateError — "<Entity> not found" family', () => {
  test.each([
    ['Lot not found', 'التشغيلة'],
    ['Invoice not found', 'الفاتورة'],
    ['Invoice not found: JE-42', 'الفاتورة'],
    ['Invoice not found after update', 'الفاتورة'],
    ['Production order not found', 'أمر الإنتاج'],
    ['Purchase order not found', 'أمر الشراء'],
    ['Referenced Purchase Order not found', 'أمر الشراء'],
    ['Associated purchase order not found', 'أمر الشراء'],
    ['Payment not found', 'الدفعة'],
    ['Payment not found after update', 'الدفعة'],
    ['Requisition not found', 'طلب الشراء'],
    ['Stocktake not found', 'الجرد'],
    ['Blanket order not found', 'الطلبية الشاملة'],
    ['RFQ not found', 'طلب عرض السعر'],
    ['Sales order not found', 'أمر البيع'],
    ['Referenced Sales Order not found', 'أمر البيع'],
    ['Transfer not found', 'التحويل'],
    ['Bin not found', 'الحاوية'],
    ['Destination bin not found', 'حاوية الوجهة'],
    ['Work order not found', 'أمر العمل'],
    ['Pick list not found', 'قائمة التجهيز'],
    ['Serial number not found', 'الرقم التسلسلي'],
    ['Goods receipt not found', 'إيصال الاستلام'],
    ['Associated goods receipt not found', 'إيصال الاستلام'],
    ['Routing not found', 'خريطة التشغيل'],
    ['Source routing not found', 'خريطة التشغيل'],
    ['Production stage not found', 'مرحلة الإنتاج'],
    ['Quotation not found', 'عرض السعر'],
    ['Delivery not found', 'التسليم'],
    ['Referenced Delivery not found', 'التسليم'],
    ['Associated delivery not found', 'التسليم'],
    ['Asset not found', 'الأصل'],
    ['Spare part not found', 'قطعة الغيار'],
    ['Credit note not found', 'إشعار الدائن'],
    ['Customer not found', 'العميل'],
    ['Supplier not found', 'المورد'],
    ['Counterparty not found', 'الطرف الآخر'],
    ['Depreciation run not found', 'دورة الإهلاك'],
    ['Depreciation journal entry not found', 'قيد الإهلاك'],
    ['Planned order not found', 'الأمر المخطط'],
    ['Inspection not found', 'الفحص'],
    ['NCR not found', 'تقرير عدم المطابقة'],
    ['Linked NCR not found', 'تقرير عدم المطابقة'],
    ['CAPA not found', 'إجراء التصحيح'],
    ['CAPA action not found', 'إجراء التصحيح'],
    ['Revision not found', 'المراجعة'],
    ['BOM not found', 'قائمة تجميع المواد'],
    ['Parent BOM not found', 'قائمة تجميع المواد'],
    ['Associated BOM not found', 'قائمة تجميع المواد'],
    ['Sales return not found', 'مرتجع البيع'],
    ['Purchase return not found', 'مرتجع الشراء'],
    ['Forecast not found', 'التوقع'],
    ['Document not found', 'المستند'],
    ['Work center not found', 'مركز العمل'],
    ['Warehouse not found', 'المستودع'],
    ['Zone not found', 'المنطقة'],
    ['Maintenance plan not found', 'خطة الصيانة'],
    ['Price list entry not found', 'بند قائمة الأسعار'],
    ['Payment account not found', 'حساب الدفع'],
    ['Stock level not found for hold', 'رصيد المخزون'],
    ['Source lot not found', 'التشغيلة'],
    ['Returned lot not found', 'التشغيلة'],
    ['Inspection lot was not found', 'التشغيلة'],
    ['Customer return lot was not found', 'التشغيلة'],
    ['Journal entry not found', 'القيد المحاسبي'],
    ['Document not found', 'المستند'],
  ])('%s → Arabic', (en, arFragment) => {
    expectArabic(en, arFragment);
  });
});

describe('translateError — "Only <status> … can be <verb>" family', () => {
  test.each([
    ['Only draft invoices can be posted', 'الفاتورة', 'مسودة'],
    ['Only draft payments can be posted', 'الدفعة', 'مسودة'],
    ['Only posted payments can be reversed', 'الدفعة', 'مرحّلة'],
    ['Only posted payments can be cleared', 'الدفعة', 'مرحّلة'],
    ['Only draft entries can be posted', 'القيد', 'مسودة'],
    ['Only posted entries can be reversed', 'القيد', 'مرحّلة'],
    ['Only draft credit notes can be posted', 'إشعار الدائن', 'مسودة'],
    ['Only draft payments can be cancelled', 'الدفعة', 'مسودة'],
    ['Only draft stocktakes can be frozen', 'الجرد', 'مسودة'],
    ['Only counted stocktakes can be approved', 'الجرد', 'معدودة'],
    ['Only sent RFQs can be awarded', 'طلب عرض السعر', 'مُرسلة'],
    ['Only sent or partially received purchase orders can be short-closed', 'أمر الشراء', 'مستلمة جزئياً'],
    ['Only approved or partially delivered sales orders can be short-closed', 'أمر البيع', 'مسلّمة جزئياً'],
    ['Only processing or partially completed orders can be completed', 'أمر الإنتاج', 'قيد المعالجة'],
    ['Only processing or partially completed orders can be short-closed', 'أمر الإنتاج'],
    ['Only pending deliveries can be shipped', 'التسليم', 'قيد الانتظار'],
    ['Only pending or shipped deliveries can be completed', 'التسليم', 'قيد الانتظار'],
    ['Only approved transfers can be completed', 'التحويل', 'معتمدة'],
    ['Only draft transfers can be approved', 'التحويل', 'مسودة'],
    ['Only draft BOMs can be activated', 'قائمة تجميع المواد', 'مسودة'],
    ['Only pending orders can be approved', 'أمر الإنتاج', 'قيد الانتظار'],
    ['Only approved orders can be started', 'أمر الإنتاج', 'معتمدة'],
    ['Only draft requisitions can be submitted', 'طلب الشراء', 'مسودة'],
    ['Only submitted requisitions can be approved', 'طلب الشراء', 'مُرسلة'],
    ['Only in-progress work orders can be completed', 'أمر العمل', 'قيد التنفيذ'],
    ['Only scheduled work orders can be started', 'أمر العمل', 'مجدولة'],
    ['Only draft purchase orders can be approved', 'أمر الشراء', 'مسودة'],
    ['Only approved purchase orders can be sent', 'أمر الشراء', 'معتمدة'],
    ['Only draft goods receipts can be posted', 'إيصال الاستلام', 'مسودة'],
    ['Only draft sales returns can be posted', 'مرتجع البيع', 'مسودة'],
    ['Only draft invoice can be posted', 'الفاتورة'],
    ['Only completed passing inspections can release stock', 'الفحص', 'ناجحة'],
    ['Only pending sales orders can be confirmed', 'أمر البيع', 'قيد الانتظار'],
    ['Only draft or picking lists can be packed', 'قائمة التجهيز', 'مسودة'],
    ['Only pending or approved planned orders can be converted', 'الأمر المخطط', 'قيد الانتظار'],
  ])('%s → Arabic', (en, ...fragments) => {
    expectArabic(en, ...fragments);
  });
});

describe('translateError — "already" family', () => {
  test.each([
    ['Purchase order is already short-closed', 'أمر الشراء'],
    ['Production order is already short-closed', 'أمر الإنتاج'],
    ['Sales order is already short-closed', 'أمر البيع'],
    ['Invoice is already cancelled', 'الفاتورة', 'ملغاة'],
    ['Credit note is already cancelled', 'إشعار الدائن'],
    ['Goods receipt is already cancelled', 'إيصال الاستلام'],
    ['Purchase return is already cancelled', 'مرتجع الشراء'],
    ['Sales return is already cancelled', 'مرتجع البيع'],
    ['Stocktake is already cancelled', 'الجرد'],
    ['Requisition is already cancelled', 'طلب الشراء'],
    ['BOM is already archived', 'قائمة تجميع المواد', 'مؤرشفة'],
    ['Routing is already active', 'خريطة التشغيل', 'نشطة'],
    ['Entry already reversed', 'القيد', 'معكوس'],
    ['Depreciation run already has a journal entry', 'دورة الإهلاك', 'القيد'],
    ['Delivery already invoiced', 'التسليم', 'الفاتورة'],
    ['Asset has already been retired', 'الأصل'],
    ['Asset has already been capitalized', 'الأصل'],
  ])('%s → Arabic', (en, ...fragments) => {
    expectArabic(en, ...fragments);
  });
});

describe('translateError — self-approval blocks', () => {
  test.each([
    'Cannot approve your own production order',
    'Cannot approve your own purchase order',
    'Cannot approve your own requisition',
    'Cannot approve your own transfer',
    'Cannot approve your own stocktake',
    'Cannot approve your own blanket order',
    'Cannot approve your own RFQ',
    'Cannot award your own RFQ',
    'Cannot complete a work order you created',
    'Cannot approve a planned order generated by your own MRP run',
  ])('%s → Arabic', (en) => {
    expectArabic(en, 'نفسك');
  });
});

describe('translateError — accounting + validation', () => {
  test.each([
    [
      'Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.',
      'الترحيل التلقائي معطّل',
    ],
    ['Auto-posting is disabled.', 'الترحيل التلقائي معطّل'],
    [
      'Failed to post the accounting journal entry for this invoice.',
      'تعذّر ترحيل القيد المحاسبي',
    ],
    [
      'Failed to post the accounting journal entry for this goods receipt.',
      'تعذّر ترحيل القيد المحاسبي',
    ],
    ['Failed to create accounting journal entry', 'تعذّر إنشاء القيد المحاسبي'],
    ['Payment account must be configured', 'الحساب النقدي'],
    [
      'Exchange gain/loss account is not configured in Accounting Settings.',
      'فروق أسعار الصرف',
    ],
    ['No open fiscal period for reversal', 'فترة محاسبية مفتوحة'],
    ['Source warehouse is required', 'مستودع المصدر'],
    ['Destination warehouse is required', 'مستودع الوجهة'],
    ['Counterparty is required', 'الطرف الآخر'],
    ['A return reason is required', 'سبب الإرجاع'],
    ['A hold reason is required', 'سبب الحجز'],
    ['Transfer must contain at least one item', 'الصنف', 'على الأقل'],
    ['Goods receipt must contain at least one line', 'السطر', 'على الأقل'],
    ['Insufficient stock', null],
    ['Putaway quantity must be positive', 'أكبر من صفر'],
    ['Transfer item quantity must be a positive finite number', 'أكبر من صفر'],
    ['Minimum stock level must be a non-negative number', 'أكبر من صفر'],
    ['This invoice has already been posted; it cannot be matched', null],
    [
      'Credit limit exceeded for customer: exposure 5000 + 200 exceeds limit 5000 (AR open 3000, orders open 2200)',
      'حد الائتمان',
    ],
    ['Credit limit exceeded', 'حد الائتمان'],
  ])('%s', (en, fragment) => {
    expectArabic(en, ...(fragment ? [fragment] : []));
  });
});

describe('translateError — pass-through and non-leaks', () => {
  test('already-Arabic messages pass through unchanged', () => {
    const ar = 'الفترة المحاسبية غير موجودة';
    expect(translateError(ar)).toBe(ar);
  });

  test('a partly-Arabic message is left intact, not mangled', () => {
    const msg = 'فشل ترحيل الاستلام GR-000007';
    expect(translateError(msg)).toBe(msg);
  });

  test('returns null for an unrecognised English message (no invention)', () => {
    expect(translateError('Some entirely unknown failure mode')).toBeNull();
  });

  test('never returns English for a service message', () => {
    const samples = [
      'Lot not found',
      'Only draft invoices can be posted',
      'Cannot approve your own production order',
      'Auto-posting is disabled.',
      'Insufficient stock',
      'Payment account not found',
    ];
    for (const s of samples) {
      const ar = translateError(s);
      if (ar) expect(ar).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

describe('toUserMessage', () => {
  test('translates an Error instance', () => {
    expect(toUserMessage(new Error('Invoice not found'))).toContain('الفاتورة');
  });

  test('translates a raw string', () => {
    expect(toUserMessage('Payment not found')).toContain('الدفعة');
  });

  test('falls back to honest Arabic for an unmapped error', () => {
    const msg = toUserMessage(new Error('zzz-unmapped-internal-thing'));
    expect(msg).toMatch(/[\u0600-\u06FF]/);
    expect(msg).not.toContain('zzz-unmapped');
  });

  test('honours an explicit fallback', () => {
    expect(toUserMessage(new Error('zzz'), { fallback: 'فشل الحفظ' })).toBe('فشل الحفظ');
  });

  test('never leaks [object Object] for a non-Error rejection', () => {
    const msg = toUserMessage({ weird: true });
    expect(msg).not.toContain('object Object');
    expect(msg).toMatch(/[\u0600-\u06FF]/);
  });

  test('reads a string `message` property off a plain object', () => {
    expect(toUserMessage({ message: 'Asset not found' })).toContain('الأصل');
  });

  test('handles null/undefined without throwing', () => {
    expect(toUserMessage(null)).toMatch(/[\u0600-\u06FF]/);
    expect(toUserMessage(undefined)).toMatch(/[\u0600-\u06FF]/);
  });
});

/**
 * The refusal codes below reach the UI spelled four different ways depending on
 * which layer raised them, and each of them used to fall through to the generic
 * Arabic fallback — which is how `PERMISSION_DENIED` and `FAILED_PRECONDITION`
 * were reaching an Arabic-only screen as raw Firestore identifiers.
 */
describe('translateError — refusal codes, independent of spelling', () => {
  test.each([
    'permission-denied',
    'permission_denied',
    'PERMISSION_DENIED',
    'PermissionDenied',
    'FirebaseError: [code=permission-denied]',
    'Missing or insufficient permissions',
  ])('%s → the permission refusal', (en) => {
    expectArabic(en, 'لا تملك صلاحية');
  });

  test('does not match the code inside a longer unrelated word', () => {
    // A boundary check, not a substring search: `xpermissionydeniedz` is not a
    // permission failure and must not be reported as one.
    expect(translateError('the term xpermissionydeniedz was rejected')).toBeNull();
  });

  test.each([
    'FAILED_PRECONDITION: the query requires an index',
    'FAILED_PRECONDITION: 7 queries require a composite index',
    'The query requires an index',
    'This query requires the composite index you are missing',
    'missing composite index',
    'no index matches this query',
    'not-indexed',
  ])('%s → names the missing index', (en) => {
    expectArabic(en, 'فهرس');
  });

  /**
   * The index rule is ordered BEFORE the bare failed-precondition rule on
   * purpose: a missing composite index is both the most common
   * FAILED_PRECONDITION here and the most actionable, so the message must name
   * the index rather than the generic "incomplete configuration".
   */
  test('an index failure names the index, not the generic precondition', () => {
    const out = ar(translateError('FAILED_PRECONDITION: the query requires an index'));
    expect(out).toContain(ar('فهرس'));
    expect(out).not.toContain(ar('إعداد غير مكتمل'));
  });

  test.each([
    'Export audit refused (403)',
    'Forbidden',
    'request failed with status 401',
  ])('%s → the refusal, with the remedy', (en) => {
    expectArabic(en, 'رُفض الطلب');
  });

  test.each([
    'This change would remove the last active owner account, which cannot be recovered from the application.',
    'This change would remove the last active account able to manage roles.',
  ])('%s → the irreversible-ownership refusal', (en) => {
    expectArabic(en, 'لا يمكن تنفيذ هذا التغيير');
  });
});

describe('translateError — already-Arabic passthrough is verbatim', () => {
  /**
   * The Arabic branch used to return the PERIOD-STRIPPED text, so a
   * hand-written Arabic message silently lost its sentence-final punctuation —
   * and callers that compare a store's `error` against the exact constant they
   * threw (`INACTIVE_ACCOUNT_ERROR`) stopped matching.
   */
  test('keeps the trailing period of an Arabic message', () => {
    const msg = 'الحساب غير نشط. أعد تسجيل الدخول.';
    expect(translateError(msg)).toBe(msg);
  });

  test('still trims surrounding whitespace', () => {
    expect(translateError('  الحساب غير نشط.  ')).toBe('الحساب غير نشط.');
  });
});