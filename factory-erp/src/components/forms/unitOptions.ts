// Shared unit-of-measure options (Arabic labels double as stored values,
// matching the dominant existing convention in Firestore data).
export const unitOptions = [
  { value: 'قطعة', label: 'قطعة' },
  { value: 'كجم', label: 'كجم' },
  { value: 'جرام', label: 'جرام' },
  { value: 'طن', label: 'طن' },
  { value: 'متر', label: 'متر' },
  { value: 'لتر', label: 'لتر' },
  { value: 'علبة', label: 'علبة' },
  { value: 'كرتونة', label: 'كرتونة' },
  { value: 'حزمة', label: 'حزمة' },
  { value: 'أخرى', label: 'أخرى' },
];

// Factory departments for requisition/department fields.
export const departmentOptions = [
  { value: 'الإنتاج', label: 'الإنتاج' },
  { value: 'المشتريات', label: 'المشتريات' },
  { value: 'المخازن', label: 'المخازن' },
  { value: 'المبيعات', label: 'المبيعات' },
  { value: 'الجودة', label: 'الجودة' },
  { value: 'الصيانة', label: 'الصيانة' },
  { value: 'الموارد البشرية', label: 'الموارد البشرية' },
  { value: 'الإدارة', label: 'الإدارة' },
  { value: 'أخرى', label: 'أخرى' },
];

// Common supplier/customer payment terms.
export const paymentTermsOptions = [
  { value: 'نقدي', label: 'نقدي' },
  { value: 'Net 15', label: 'Net 15' },
  { value: 'Net 30', label: 'Net 30' },
  { value: 'Net 60', label: 'Net 60' },
  { value: 'Net 90', label: 'Net 90' },
  { value: 'أخرى', label: 'أخرى' },
];
