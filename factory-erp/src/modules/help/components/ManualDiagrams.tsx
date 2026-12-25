import React from 'react';

function Step({ n, title, subtitle, tone = 'default' }: { n?: string; title: string; subtitle?: string; tone?: 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'muted' }) {
  const tones: Record<string, string> = {
    default: 'bg-light-surface-container-lowest dark:bg-dark-surface-container border-light-outline-variant dark:border-dark-outline-variant',
    primary: 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-primary shadow-md',
    success: 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-100',
    warning: 'bg-amber-50 border-amber-300 text-amber-900 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-100',
    danger: 'bg-red-50 border-red-300 text-red-900 dark:bg-red-950 dark:border-red-800 dark:text-red-100',
    muted: 'bg-light-surface-container dark:bg-dark-surface-container-high border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant',
  };
  return (
    // B44 — `max-w-full sm:max-w-[320px]`. The card was a fixed
    // `max-w-[320px]`, which is wider than the 272–304px of usable content a
    // 320px viewport has, so every diagram card overflowed its container.
    // `max-w-full` first (shrink to whatever the parent allows), then the
    // intended width from `sm` up.
    <div className={`relative flex w-full max-w-full items-center gap-3 rounded-warm-lg border px-4 py-3 shadow-sm sm:max-w-[320px] ${tones[tone]}`}>
      {n && (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-xs font-bold">
          {n}
        </span>
      )}
      <div className="min-w-0 flex-1 text-center leading-tight">
        <div className="text-sm font-semibold">{title}</div>
        {subtitle && <div className="text-xs opacity-80">{subtitle}</div>}
      </div>
    </div>
  );
}

function ArrowDown() {
  return <div className="text-light-primary dark:text-dark-primary text-lg leading-none">↓</div>;
}

function ArrowBranch() {
  return <div className="text-light-on-surface-variant dark:text-dark-on-surface-variant text-lg leading-none">↘</div>;
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    // `flex-wrap` + `text-start`: the pill was a single non-wrapping line, so a
    // longer note overflowed its parent row at narrow widths.
    <div className="flex flex-wrap items-center gap-2 rounded-full border bg-muted/50 px-3 py-2 text-start text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-light-primary dark:bg-dark-primary" />
      {children}
    </div>
  );
}

// ── Specific diagrams ──

export function LoginDiagram() {
  return (
    <div className="my-6 flex flex-wrap items-center justify-center gap-2 p-4 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
      <Step title="افتح الرابط" tone="default" />
      <span className="text-light-primary dark:text-dark-primary font-bold">→</span>
      <Step title="اكتب بريدك وكلمة المرور" tone="default" />
      <span className="text-light-primary dark:text-dark-primary font-bold">→</span>
      <Step title="تسجيل الدخول" tone="primary" />
      <span className="text-light-primary dark:text-dark-primary font-bold">→</span>
      <Step title="الصفحة الرئيسية" tone="success" />
    </div>
  );
}

export function LayoutDiagram() {
  return (
    <div className="my-6 grid grid-cols-1 md:grid-cols-3 gap-3">
      <div className="rounded-warm-lg border-2 border-violet-300 bg-violet-50 dark:bg-violet-950 p-4 text-center">
        <div className="font-bold text-violet-900 dark:text-violet-100">القائمة اليسرى</div>
        <div className="text-xs text-violet-700 dark:text-violet-300">كل الأقسام</div>
      </div>
      <div className="rounded-warm-lg border-2 border-amber-300 bg-amber-50 dark:bg-amber-950 p-4 text-center">
        <div className="font-bold text-amber-900 dark:text-amber-100">الشريط العلوي</div>
        <div className="text-xs text-amber-700 dark:text-amber-300">الجرس + المظهر</div>
      </div>
      <div className="rounded-warm-lg border-2 border-emerald-300 bg-emerald-50 dark:bg-emerald-950 p-4 text-center">
        <div className="font-bold text-emerald-900 dark:text-emerald-100">المنطقة الوسطى</div>
        <div className="text-xs text-emerald-700 dark:text-emerald-300">محتوى الصفحة</div>
      </div>
    </div>
  );
}

export function TaskDiagram() {
  return (
    <div className="my-6 flex flex-wrap items-center justify-center gap-2 p-4 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
      <Step title="اضغط إضافة..." subtitle="أو زر +" tone="default" />
      <span className="text-light-primary dark:text-dark-primary font-bold">→</span>
      <Step title="املأ الحقول *" tone="warning" />
      <span className="text-light-primary dark:text-dark-primary font-bold">→</span>
      <Step title="حفظ" tone="primary" />
      <span className="text-light-primary dark:text-dark-primary font-bold">→</span>
      <Step title="يظهر في الجدول" tone="success" />
    </div>
  );
}

export function TransferDiagram() {
  return (
    <div className="my-6 flex flex-col items-center gap-1 p-6 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container shadow-sm">
      <Step n="1" title="تنشئ تحويل" subtitle="مسودة" tone="default" />
      <ArrowDown />
      <Step n="2" title="زميل يوافق" subtitle="موافق عليه" tone="warning" />
      <ArrowDown />
      {/* B44 — `max-w-full sm:max-w-[520px]` / `sm:max-w-[320px]` so the row
          shrinks inside a 272px content column instead of forcing a horizontal
          page scroll. */}
      <div className="flex w-full max-w-full flex-wrap items-center justify-center gap-3 sm:max-w-[520px]">
        <Step n="3" title="تنفذ النقل" subtitle="مكتمل" tone="success" />
        <Note>ينقص من مصدر ويزيد في وجهة</Note>
      </div>
      <div className="flex w-full max-w-full justify-end pe-8 sm:max-w-[320px]">
        <div className="flex flex-col items-center">
          <ArrowBranch />
          <Step title="ملغى" subtitle="قبل الاكتمال فقط" tone="danger" />
        </div>
      </div>
      <div className="mt-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">لا يمكنك الموافقة على تحويلك بنفسك</div>
    </div>
  );
}

export function RequisitionDiagram() {
  return (
    <div className="my-6 flex flex-col items-center gap-2 p-4 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Step title="مسودة" tone="default" />
        <span className="text-light-primary dark:text-dark-primary">→</span>
        <Step title="مرسل" tone="warning" />
        <span className="text-light-primary dark:text-dark-primary">→</span>
        <Step title="موافق عليه" tone="success" />
        <span className="text-light-primary dark:text-dark-primary">→</span>
        <div className="px-3 py-2 rounded-full bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-xs font-bold">يتحول لأمر شراء</div>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
        {/* `dark:` pair — a raw `bg-red-500` dot is a near-white speck on a
            near-black page; the rest of this file is dark-aware. */}
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-red-500 dark:bg-red-400" /> مرفوض</span>
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-red-500 dark:bg-red-400" /> ملغى</span>
      </div>
    </div>
  );
}

export function OrderDiagram() {
  return (
    <div className="my-6 flex flex-wrap items-center justify-center gap-2 p-4 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
      <Step title="مسودة" />
      <span className="text-light-primary dark:text-dark-primary">→</span>
      <Step title="موافق عليه" tone="warning" />
      <span className="text-light-primary dark:text-dark-primary">→</span>
      <Step title="مرسل" />
      <span className="text-light-primary dark:text-dark-primary">→</span>
      <Step title="مستلم كليًا / جزئيًا" tone="success" />
    </div>
  );
}

export function ReceiptDiagram() {
  return (
    <div className="my-6 flex items-center justify-center gap-3 p-4 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
      <Step title="مسودة" />
      <span className="text-light-primary dark:text-dark-primary">→</span>
      <Step title="مرحّل" subtitle="وارد" tone="success" />
      <span className="mx-2 text-light-on-surface-variant dark:text-dark-on-surface-variant">|</span>
      <Step title="ملغى" tone="danger" />
    </div>
  );
}

export function ProductionOrderDiagram() {
  return (
    <div className="my-6 flex flex-col items-center gap-1 p-4 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
      <Step n="1" title="إنشاء" subtitle="معلق" />
      <ArrowDown />
      <Step n="2" title="موافقة زميل" subtitle="موافق عليه" tone="warning" />
      <ArrowDown />
      <Step n="3" title="بدء" subtitle="قيد التنفيذ" />
      <ArrowDown />
      <Step n="4" title="إكمال" subtitle="مكتمل" tone="success" />
      <div className="mt-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">يستهلك المواد وينتج المنتج</div>
      <div className="flex gap-2 mt-2">
        <Step title="ملغى" tone="danger" />
      </div>
    </div>
  );
}

export function BomDiagram() {
  return (
    <div className="my-6 flex items-center justify-center gap-2 p-4 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
      <Step title="مسودة" />
      <span className="text-light-primary dark:text-dark-primary">→</span>
      <Step title="نشط" tone="success" />
      <span className="text-light-primary dark:text-dark-primary">→</span>
      <Step title="مؤرشف" tone="muted" />
    </div>
  );
}

export function QualityDiagrams() {
  return (
    <div className="my-6 grid gap-3">
      <div className="flex flex-wrap items-center justify-center gap-2 p-3 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
        <span className="text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">الفحص:</span>
        <Step title="مجدول" />
        <span className="text-light-primary dark:text-dark-primary">→</span>
        <Step title="قيد التنفيذ" tone="warning" />
        <span className="text-light-primary dark:text-dark-primary">→</span>
        <Step title="مكتمل" tone="success" />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 p-3 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
        <span className="text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">NCR:</span>
        <Step title="مفتوح" />
        <span className="text-light-primary dark:text-dark-primary">→</span>
        <Step title="تحقيق" tone="warning" />
        <span className="text-light-primary dark:text-dark-primary">→</span>
        <Step title="مغلق" tone="success" />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 p-3 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
        <span className="text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">CAPA:</span>
        <Step title="مفتوح" />
        <span className="text-light-primary dark:text-dark-primary">→</span>
        <Step title="تحقق" tone="warning" />
        <span className="text-light-primary dark:text-dark-primary">→</span>
        <Step title="فعال" tone="success" />
      </div>
    </div>
  );
}

export function MaintenanceDiagram() {
  return (
    <div className="my-6 flex flex-col items-center gap-1 p-4 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
      <Step title="مجدولة" />
      <ArrowDown />
      <Step title="قيد التنفيذ" tone="warning" />
      <ArrowDown />
      <div className="flex items-center gap-2">
        <Step title="مكتملة" subtitle="+ القطع" tone="success" />
        <Note>يخصم تلقائيًا</Note>
      </div>
    </div>
  );
}

export function SalesDiagram() {
  return (
    <div className="my-6 flex flex-col items-center gap-2 p-4 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container">
        <div className="flex flex-wrap items-center justify-center gap-2">
          {/* These were `title="عرض سعر<br/>مسودة"`. An attribute is not parsed
              as HTML, so the browser tooltip rendered the literal text
              `<br/>` between the two words. `Step` already has a `subtitle`
              line for the second row, which is what the markup was reaching
              for. */}
          <Step title="عرض سعر" subtitle="مسودة" />
          <span className="text-light-primary dark:text-dark-primary">→</span>
          <div className="px-2 py-1 rounded bg-light-primary dark:bg-dark-primary text-white text-xs">تحويل</div>
          <span className="text-light-primary dark:text-dark-primary">→</span>
          <Step title="أمر بيع" subtitle="معلق" />
          <span className="text-light-primary dark:text-dark-primary">→</span>
          <Step title="موافق عليه" subtitle="حجز" tone="warning" />
          <span className="text-light-primary dark:text-dark-primary">→</span>
          <Step title="مكتمل" tone="success" />
        </div>
    </div>
  );
}

export function SimpleFlow({ steps }: { steps: string[] }) {
  return (
    <div className="my-4 flex flex-wrap items-center justify-center gap-2 p-3 rounded-warm-lg border bg-muted/20">
      {steps.map((s, i) => (
        <React.Fragment key={i}>
          <span className="px-3 py-1.5 rounded-full bg-light-surface-container-lowest dark:bg-dark-surface-container border text-sm font-medium shadow-sm">{s}</span>
          {i < steps.length - 1 && <span className="text-light-primary dark:text-dark-primary font-bold">→</span>}
        </React.Fragment>
      ))}
    </div>
  );
}
