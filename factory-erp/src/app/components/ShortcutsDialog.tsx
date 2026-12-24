import { FormDialog } from '../../components/feedback/FormDialog';

interface Shortcut {
  keys: string[];
  label: string;
}

const SHORTCUTS: Shortcut[] = [
  { keys: ['Ctrl', 'K'], label: 'فتح لوحة الأوامر (بحث سريع في كل الصفحات)' },
  { keys: ['?'], label: 'عرض قائمة الاختصارات' },
  { keys: ['↑', '↓'], label: 'التنقل بين نتائج لوحة الأوامر' },
  { keys: ['Enter'], label: 'فتح النتيجة المحددة' },
  { keys: ['Esc'], label: 'إغلاق لوحة الأوامر أو النافذة' },
  { keys: ['Tab'], label: 'الانتقال إلى العنصر التالي في النموذج' },
  { keys: ['Shift', 'Tab'], label: 'الرجوع إلى العنصر السابق' },
];

/**
 * Keyboard-shortcut reference. A read-only panel: no fields, no save action,
 * so it reuses the shared dialog for focus trapping, Escape handling and the
 * modal stack rather than re-implementing them.
 */
export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title="اختصارات لوحة المفاتيح" size="sm">
      <dl className="flex flex-col gap-2">
        {SHORTCUTS.map((shortcut) => (
          <div
            key={shortcut.label}
            className="flex flex-wrap items-center justify-between gap-2 rounded-warm border border-light-outline-variant px-3 py-2 dark:border-dark-outline-variant"
          >
            <dt className="min-w-0 font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
              {shortcut.label}
            </dt>
            <dd className="flex shrink-0 items-center gap-1">
              {shortcut.keys.map((key) => (
                <kbd
                  key={key}
                  className="rounded border border-light-outline-variant bg-light-surface-container px-1.5 py-0.5 font-warm-mono text-[11px] text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant"
                >
                  {key}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        تعمل اختصارات التنقل عندما لا يكون مؤشر الكتابة داخل حقل إدخال.
      </p>
    </FormDialog>
  );
}
