import { type ReactNode } from 'react';
import { cn } from '../../lib/utils';

const iconPaths: Record<string, string> = {
  'layout-dashboard': 'M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2zM9 22V12h6v10',
  'user-plus': 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM19 8v6M22 11h-6',
  'shield-check': 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zm-3-10l2 2 4-4',
  'mouse-pointer': 'M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3zM13 13l6 6',
  'git-branch': 'M6 3v12M6 19a2 2 0 100-4 2 2 0 000 4zM18 9a2 2 0 100-4 2 2 0 000 4zM6 3a2 2 0 100-4 2 2 0 000 4zM6 3v0M6 15v0c0-3 4-4 6-5M18 9v6c0 3-3 3-6 3',
  'log-in': 'M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3',
  users: 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z',
  folder: 'M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2z',
  archive: 'M21 8v10a2 2 0 01-2 2H5a2 2 0 01-2-2V8m18 0l-2-4H7L5 8m16 0H3M10 12h4',
  'shopping-cart': 'M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 100 4 2 2 0 000-4z',
  factory: 'M2 22V4l6 4v4l6-4v4l6-4v12H2zM6 14h4v4H6z',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  wrench: 'M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z',
  receipt: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01',
  'file-text': 'M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8',
  'bar-chart-3': 'M18 20V10M12 20V4M6 20v-6',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zm0 0l.01 0M3.75 12.75l1.5-.25a8.7 8.7 0 00.36-1.5l-1.2-1a.75.75 0 01-.18-1.01l.77-1.33a.75.75 0 011.02-.28l1.2.6c.47-.28.97-.5 1.5-.65l.3-1.5a.75.75 0 01.74-.58h1.54a.75.75 0 01.74.58l.3 1.5c.53.15 1.03.37 1.5.65l1.2-.6a.75.75 0 011.02.28l.77 1.33a.75.75 0 01-.18 1.01l-1.2.99c.14.5.27 1 .36 1.5l1.5.25a.75.75 0 01.58.74v1.54a.75.75 0 01-.58.74l-1.5.25a8.7 8.7 0 01-.36 1.5l1.2 1a.75.75 0 01.18 1.01l-.77 1.33a.75.75 0 01-1.02.28l-1.2-.6c-.47.28-.97.5-1.5.65l-.3 1.5a.75.75 0 01-.74.58H8.83a.75.75 0 01-.74-.58l-.3-1.5a8.7 8.7 0 01-1.5-.65l-1.2.6a.75.75 0 01-1.02-.28l-.77-1.33a.75.75 0 01.18-1.01l1.2-.99c-.14-.5-.27-1-.36-1.5l-1.5-.25a.75.75 0 01-.58-.74v-1.54a.75.75 0 01.58-.74z',
  'help-circle': 'M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9 5.25h.008v.008H12v-.008z',
};

export function ModuleIcon({ name, className }: { name: string; className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d={iconPaths[name] ?? iconPaths['help-circle']} />
    </svg>
  );
}

type ChipTone = 'default' | 'success' | 'warning' | 'danger' | 'info';

const chipTones: Record<ChipTone, string> = {
  default: 'bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700',
  success: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800',
  warning: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800',
  danger: 'bg-red-100 text-red-800 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-800',
  info: 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-900/30 dark:text-sky-400 dark:border-sky-800',
};

export interface FlowStep {
  label: string;
  tone?: ChipTone;
}

export function Flow({ steps, cancelled }: { steps: FlowStep[]; cancelled?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-y-2 text-sm">
      {steps.map((step, i) => (
        <div key={i} className="flex items-center gap-1.5">
          {i > 0 && (
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true">
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          )}
          <span className={cn('rounded-warm border px-2.5 py-1 text-xs font-medium', chipTones[step.tone ?? 'default'])}>
            {step.label}
          </span>
        </div>
      ))}
      {cancelled && (
        <div className="flex items-center gap-1.5">
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true">
            <path d="M5 12h14M12 5l7 7-7 7" />
          </svg>
          <span className={cn('rounded-warm border border-dashed px-2.5 py-1 text-xs font-medium', chipTones.danger)}>
            إلغاء
          </span>
        </div>
      )}
    </div>
  );
}

const calloutTones = {
  info: 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200',
  warning: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200',
  danger: 'border-red-200 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200',
};

export function Callout({
  tone = 'info',
  title,
  children,
}: {
  tone?: keyof typeof calloutTones;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('rounded-warm-lg border border-s-4 p-3 text-sm', calloutTones[tone])}>
      <div className="space-y-1">
        {title && <p className="font-semibold">{title}</p>}
        <div className="leading-relaxed">{children}</div>
      </div>
    </div>
  );
}

export function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="space-y-2.5">
      {items.map((item, i) => (
        <li key={i} className="flex items-start gap-3">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-light-primary dark:bg-dark-primary text-xs font-bold text-light-on-primary dark:text-dark-on-primary">
            {i + 1}
          </span>
          <div className="min-w-0 flex-1 text-sm leading-relaxed">{item}</div>
        </li>
      ))}
    </ol>
  );
}

export function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-2">
      {items.map((item, i) => (
        <li key={i} className="flex items-start gap-2.5 text-sm leading-relaxed">
          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-light-primary dark:bg-dark-primary" aria-hidden="true" />
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

export function Facts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((f) => (
        <div key={f.label} className="rounded-warm-lg border bg-muted/40 px-3 py-2">
          <dt className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{f.label}</dt>
          <dd className="mt-0.5 text-sm font-medium">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PermChip({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-light-surface-container dark:bg-dark-surface-container-high px-1.5 py-0.5 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{children}</code>
  );
}

export function PermTable({
  rows,
}: {
  rows: { domain: string; read: string; write: string; extra?: string }[];
}) {
  return (
    <div className="overflow-x-auto rounded-warm-lg border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <th className="px-3 py-2 text-start font-medium">المجال</th>
            <th className="px-3 py-2 text-start font-medium">قراءة</th>
            <th className="px-3 py-2 text-start font-medium">كتابة</th>
            <th className="px-3 py-2 text-start font-medium">إضافات</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.domain} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium whitespace-nowrap">{r.domain}</td>
              <td className="px-3 py-2">
                <PermChip>{r.read}</PermChip>
              </td>
              <td className="px-3 py-2">
                <PermChip>{r.write}</PermChip>
              </td>
              <td className="px-3 py-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{r.extra ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ManualSection({
  id,
  icon,
  title,
  subtitle,
  children,
  open,
  onToggle,
}: {
  id: string;
  icon: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <section id={id} className="scroll-mt-24 rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container shadow-sm">
      <button
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-4 text-start sm:px-5"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-warm-lg bg-light-primary/10 dark:bg-dark-primary/10 text-light-primary dark:text-dark-primary">
          <ModuleIcon name={icon} />
        </span>
        <span className="flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          {subtitle && <span className="mt-0.5 block text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{subtitle}</span>}
        </span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={cn('shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant transition-transform', open && 'rotate-180')}
          aria-hidden="true"
        >
          <path d="M9 18l6-6-6-6" />
        </svg>
      </button>
      {open && (
        <div className="space-y-4 border-t px-4 py-4 sm:px-5">{children}</div>
      )}
    </section>
  );
}
