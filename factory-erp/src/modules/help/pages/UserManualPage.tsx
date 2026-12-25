import React, { useEffect, useState, useCallback } from 'react';
import { useTranslation } from '../../../i18n';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '../../../lib/utils';
import {
  LoginDiagram,
  LayoutDiagram,
  TaskDiagram,
  TransferDiagram,
  RequisitionDiagram,
  OrderDiagram,
  ReceiptDiagram,
  BomDiagram,
  ProductionOrderDiagram,
  QualityDiagrams,
  MaintenanceDiagram,
  SalesDiagram,
  SimpleFlow,
} from '../components/ManualDiagrams';
import { toUserMessage } from '../../../lib/errorMessages';

const nodeToString = (node: React.ReactNode): string => {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeToString).join('');
  if (typeof node === 'object' && node !== null && 'props' in node) {
    const element = node as React.ReactElement<{ children?: React.ReactNode }>;
    return nodeToString(element.props.children);
  }
  return '';
};

const MANUAL_FILES = {
  ar: '/docs/USER_GUIDE_AR.md',
  en: '/docs/USER_GUIDE_EN.md',
};

interface Heading {
  id: string;
  level: number;
  text: string;
}

/* ---------------------------------------------------------------------------
 * Warm (Stitch) presentation primitives, local to this screen.
 *
 * The manual is a long-form reading surface: every icon is inline SVG (no icon
 * fonts), and the Markdown renderer keeps all of its existing behaviour while
 * the typography moves to the warm tokens.
 * ------------------------------------------------------------------------- */

const ICON_PATHS: Record<string, React.ReactNode> = {
  toc: (
    <>
      <path d="M8 6h13" /><path d="M8 12h13" /><path d="M8 18h13" />
      <path d="M3 6h.01" /><path d="M3 12h.01" /><path d="M3 18h.01" />
    </>
  ),
  content: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
    </>
  ),
  diagram: (
    <>
      <line x1="6" y1="3" x2="6" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </>
  ),
  interact: <path d="m3 3 7.07 16.97 2.51-7.39 7.39-2.51L3 3z" />,
  table: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18" /><path d="M3 15h18" /><path d="M9 3v18" />
    </>
  ),
  zoom: (
    <>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
      <path d="M11 8v6" /><path d="M8 11h6" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  keyboard: (
    <>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <path d="M6 10h.01" /><path d="M10 10h.01" /><path d="M14 10h.01" /><path d="M18 10h.01" />
      <path d="M7 14h10" />
    </>
  ),
  print: (
    <>
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </>
  ),
  warning: (
    <>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </>
  ),
  cloudOff: (
    <>
      <path d="m2 2 20 20" />
      <path d="M5.78 5.78A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.31-.2" />
      <path d="M17.5 19a4.5 4.5 0 0 0 1.44-8.77A6 6 0 0 0 8.5 6.5" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </>
  ),
  workflow: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="2" />
      <path d="M7 11v4a2 2 0 0 0 2 2h4" />
      <rect x="13" y="13" width="8" height="8" rx="2" />
    </>
  ),
  shield: (
    <>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  bulb: (
    <>
      <path d="M9 18h6" />
      <path d="M10 22h4" />
      <path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14" />
    </>
  ),
  refresh: (
    <>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </>
  ),
  book: (
    <>
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
    </>
  ),
};

function Icon({ name, className = 'h-4 w-4' }: { name: keyof typeof ICON_PATHS; className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {ICON_PATHS[name]}
    </svg>
  );
}

export default function UserManualPage() {
  const { t, lang } = useTranslation();
  const [markdown, setMarkdown] = useState<string>('');
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeHeading, setActiveHeading] = useState<string>('');

  const isRtl = lang === 'ar';

  // Diagram wrapper component (inside component so it can use isRtl)
  const DiagramWrapper = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div className="group relative my-6">
      {/* `end-0`, not `right-0`. This page flips to dir="ltr" for English
          (see the container further down), and a physical `right-0` anchored the
          caption to the right in BOTH modes, so it detached from the diagram in
          RTL — where the caption belongs on the left. */}
      <div className="pointer-events-none absolute -top-8 end-0 z-10 whitespace-nowrap rounded-warm bg-light-primary/90 px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-primary opacity-0 transition-opacity group-hover:opacity-100 dark:bg-dark-primary/90 dark:text-dark-on-primary">
        {title}
      </div>
      <div className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-2 dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        {children}
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-1 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        <Icon name="diagram" className="h-3.5 w-3.5" />
        <span>{title}</span>
        <span aria-hidden="true">·</span>
        <span>{isRtl ? 'اسحب للتنقل' : 'Drag to pan'}</span>
        <span aria-hidden="true">·</span>
        <span>{isRtl ? 'عجلة للزوم' : 'Wheel to zoom'}</span>
      </div>
    </div>
  );

  const slugify = (s: string, fallback: string) => {
    const base = s
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-');
    return base || fallback;
  };

  // Extract headings from markdown for table of contents
  const extractHeadings = useCallback((text: string): Heading[] => {
    const lines = text.split('\n');
    const result: Heading[] = [];
    lines.forEach((line, idx) => {
      const match = line.match(/^(#{1,3})\s+(.+)$/);
      if (match && match[1] && match[2]) {
        const level = match[1].length;
        const headingText = match[2].trim();
        const id = slugify(headingText, `h-${idx}`);
        result.push({ id, level, text: headingText });
      }
    });
    return result;
  }, []);

  useEffect(() => {
    const currentLang = lang === 'ar' ? 'ar' : 'en';
    const url = MANUAL_FILES[currentLang as keyof typeof MANUAL_FILES] || MANUAL_FILES.en;

    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load manual: ${res.status}`);
        return res.text();
      })
      .then((text) => {
        setMarkdown(text);
        setHeadings(extractHeadings(text));
        setLoading(false);
      })
      .catch((err) => {
        setError(toUserMessage(err, { fallback: 'تعذّر تحميل دليل الاستخدام.' }));
        setLoading(false);
      });
  }, [lang, extractHeadings]);

  // Scroll spy for active heading
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveHeading(entry.target.id);
          }
        });
      },
      { rootMargin: '-100px 0px -66%' }
    );

    headings.forEach((h) => {
      const el = document.getElementById(h.id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [headings]);

  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setActiveHeading(id);
    }
  };

  // Legend items for the help banner
  const legendItems = [
    { icon: 'toc' as const, label: isRtl ? 'فهرس' : 'TOC', desc: isRtl ? 'قائمة العناوين — اضغط أي عنوان للانتقال إليه' : 'Table of contents — click any title to jump there' },
    { icon: 'content' as const, label: isRtl ? 'المحتوى' : 'Content', desc: isRtl ? 'النص والجداول والرسوم — قابل للقراءة والتمرير' : 'Text, tables, diagrams — readable and scrollable' },
    { icon: 'diagram' as const, label: isRtl ? 'الرسوم' : 'Diagrams', desc: isRtl ? 'مخططات ملونة توضح خطوات كل عملية — اضغط للتكبير' : 'Colored flowcharts for each process — click to enlarge' },
    { icon: 'search' as const, label: isRtl ? 'البحث' : 'Search', desc: isRtl ? 'اكتب في شريط البحث أعلى الشاشة لتصفية العناوين' : 'Type in the top search bar to filter headings' },
    { icon: 'interact' as const, label: isRtl ? 'التفاعل' : 'Interact', desc: isRtl ? 'اضغط على العناوين / الرسوم / الجداول للتنقل والتكبير' : 'Click headings / diagrams / tables to navigate and zoom' },
  ];

  const contentLegend = [
    { icon: 'content' as const, label: isRtl ? 'المحتوى' : 'Content' },
    { icon: 'diagram' as const, label: isRtl ? 'الرسوم' : 'Diagrams' },
    { icon: 'table' as const, label: isRtl ? 'الجداول' : 'Tables' },
    { icon: 'zoom' as const, label: isRtl ? 'اضغط للتكبير' : 'Click to zoom' },
    { icon: 'copy' as const, label: isRtl ? 'قابلة للنسخ' : 'Copyable' },
  ];

  const shortcuts = [
    { keys: 'F', label: isRtl ? 'بحث' : 'Search' },
    { keys: '← →', label: isRtl ? 'تنقل بين العناوين' : 'Navigate headings' },
    { keys: 'Enter', label: isRtl ? 'افتح العنوان' : 'Open heading' },
    { keys: 'P', label: isRtl ? 'طباعة' : 'Print' },
  ];

  return (
    <div
      className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface"
      dir={isRtl ? 'rtl' : 'ltr'}
    >
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            {t('userManual.title')}
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t('userManual.description')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary print:hidden dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
        >
          <Icon name="print" className="h-5 w-5" />
          <span>{isRtl ? 'طباعة الدليل' : 'Print Manual'}</span>
        </button>
      </header>

      {loading ? (
        /* Loading state: warm skeleton of the banner + two-column body. */
        <section aria-busy="true" aria-live="polite" className="flex flex-col gap-gutter-lg">
          <span className="sr-only">{isRtl ? 'جارٍ تحميل الدليل…' : 'Loading manual…'}</span>
          <div className="h-28 animate-pulse rounded-warm-md bg-light-surface-container dark:bg-dark-surface-container" />
          <div className="grid grid-cols-1 items-start gap-gutter-lg lg:grid-cols-[260px_minmax(0,1fr)]">
            <div className="h-64 animate-pulse rounded-warm-md bg-light-surface-container dark:bg-dark-surface-container" />
            <div className="h-96 animate-pulse rounded-warm-md bg-light-surface-container dark:bg-dark-surface-container" />
          </div>
        </section>
      ) : error ? (
        /* Error state with retry */
        <section
          role="alert"
          className="flex flex-col items-center gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-xl text-center text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          <Icon name="cloudOff" className="h-9 w-9" />
          <h2 className="font-warm-headline text-warm-title-lg">تعذر تحميل محتوى دليل الاستخدام</h2>
          <p className="font-warm-body text-warm-body-md">{error}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-1 inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-light-on-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error"
          >
            <Icon name="refresh" className="h-4 w-4" />
            <span>إعادة المحاولة</span>
          </button>
        </section>
      ) : (
        <>
          {/* Help banner / legend */}
          <section
            aria-label={isRtl ? 'مفاتيح القراءة السريعة' : 'Reading legend'}
            className="flex flex-col gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-lg print:hidden dark:border-dark-outline-variant dark:bg-dark-surface-container"
          >
            <div className="flex items-center gap-2">
              <Icon name="help" className="h-5 w-5 text-light-primary dark:text-dark-primary" />
              <h2 className="font-warm-headline text-warm-title-md">
                {isRtl ? 'كيف تستخدم هذا الدليل' : 'How to use this manual'}
              </h2>
            </div>
            <div className="grid grid-cols-1 gap-gutter-sm sm:grid-cols-2 lg:grid-cols-5">
              {legendItems.map((item) => (
                <div
                  key={item.label}
                  className="flex items-start gap-2 rounded-warm border border-light-outline-variant bg-light-surface-container-lowest p-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
                >
                  <Icon name={item.icon} className="mt-0.5 h-5 w-5 shrink-0 text-light-primary dark:text-dark-primary" />
                  <div className="min-w-0">
                    <div className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">{item.label}</div>
                    <div className="mt-0.5 font-warm-body text-warm-body-sm leading-relaxed text-light-on-surface-variant dark:text-dark-on-surface-variant">{item.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <div className="grid grid-cols-1 items-start gap-gutter-lg lg:grid-cols-[260px_minmax(0,1fr)]">
            {/* Sticky table of contents (levels 1-3), scroll-spy driven */}
            <aside
              aria-label={isRtl ? 'فهرس المحتويات' : 'Table of contents'}
              className="order-2 flex flex-col gap-1 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md lg:sticky lg:top-20 lg:order-1 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto print:hidden dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
            >
              <div className="mb-1 flex items-center gap-2 border-b border-light-outline-variant pb-2 dark:border-dark-outline-variant">
                <Icon name="toc" className="h-4 w-4 text-light-primary dark:text-dark-primary" />
                <h2 className="font-warm-headline text-warm-title-sm">
                  {isRtl ? 'فهرس الدليل' : 'Table of Contents'}
                </h2>
              </div>
              <nav aria-label={isRtl ? 'فهرس الدليل' : 'Manual contents'} className="flex flex-col gap-0.5">
                {headings.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => scrollTo(h.id)}
                    aria-current={activeHeading === h.id ? 'true' : undefined}
                    className={cn(
                      'w-full rounded-warm px-2 py-1.5 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
                      h.level === 1
                        ? 'font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface'
                        : 'font-warm-body text-warm-body-sm text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface',
                      // Logical `ps-*` to match `text-start`: in this RTL sidebar
                      // the nesting indent grows from the right margin where the
                      // text begins, not from the physical left edge.
                      h.level === 2 && 'ps-6',
                      h.level === 3 && 'ps-10 text-xs',
                      activeHeading === h.id && 'bg-light-primary/10 font-warm-label text-light-primary dark:bg-dark-primary/10 dark:text-dark-primary',
                    )}
                  >
                    {h.text}
                  </button>
                ))}
                {headings.length === 0 && (
                  <p className="px-2 py-2 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    لا توجد عناوين
                  </p>
                )}
              </nav>
            </aside>

            {/* Markdown article */}
            <article className="order-1 min-w-0 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg manual-article lg:order-2 dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              {/* Content legend */}
              <div className="mb-gutter-lg flex flex-wrap items-center gap-2 print:hidden">
                {contentLegend.map((chip) => (
                  <span
                    key={chip.label}
                    className="inline-flex items-center gap-1 rounded-full bg-light-primary/10 px-2 py-1 font-warm-label text-warm-label-sm text-light-primary dark:bg-dark-primary/10 dark:text-dark-primary"
                  >
                    <Icon name={chip.icon} className="h-3.5 w-3.5" />
                    <span>{chip.label}</span>
                  </span>
                ))}
              </div>

              <div
                className="font-warm-body text-light-on-surface dark:text-dark-on-surface"
                style={{ direction: isRtl ? 'rtl' : 'ltr' }}
              >
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
                  h1: ({ children, ...props }) => {
                    const text = nodeToString(children);
                    return (
                      <h1 {...props} id={slugify(text, 'h1')} className="mb-4 mt-8 scroll-mt-20 border-b border-light-outline-variant pb-3 font-warm-headline text-warm-headline-lg dark:border-dark-outline-variant">
                        {children}
                      </h1>
                    );
                  },
                  h2: ({ children, ...props }) => {
                    const text = nodeToString(children);
                    return (
                      <h2 {...props} id={slugify(text, 'h2')} className="mb-3 mt-8 scroll-mt-20 border-b border-light-outline-variant pb-2 font-warm-headline text-warm-headline-sm dark:border-dark-outline-variant">
                        {children}
                      </h2>
                    );
                  },
                  h3: ({ children, ...props }) => {
                    const text = nodeToString(children);
                    return (
                      <h3 {...props} id={slugify(text, 'h3')} className="mb-2 mt-6 scroll-mt-20 font-warm-headline text-warm-title-lg">
                        {children}
                      </h3>
                    );
                  },
                  p: ({ children }) => (
                    <p className="mb-4 font-warm-body text-warm-body-lg leading-[1.9] text-light-on-surface dark:text-dark-on-surface">{children}</p>
                  ),
                  ul: ({ children }) => (
                    <ul className="mb-4 list-disc space-y-2 ps-6 marker:text-light-primary dark:marker:text-dark-primary">{children}</ul>
                  ),
                  ol: ({ children }) => (
                    <ol className="mb-4 list-decimal space-y-2 ps-6 marker:font-medium marker:text-light-primary dark:marker:text-dark-primary">{children}</ol>
                  ),
                  li: ({ children }) => <li className="leading-[1.9]">{children}</li>,
                  table: ({ children }) => (
                    <div className="my-6 w-full overflow-x-auto rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest">
                      <table className="w-full border-collapse text-start font-warm-body text-warm-body-sm">
                        {children}
                      </table>
                    </div>
                  ),
                  thead: ({ children }) => (
                    <thead className="bg-light-surface-container dark:bg-dark-surface-container">{children}</thead>
                  ),
                  tbody: ({ children }) => (
                    <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">{children}</tbody>
                  ),
                  th: ({ children }) => (
                    <th className="whitespace-nowrap border-b border-light-outline-variant bg-light-surface-container px-4 py-3 text-start font-warm-label text-warm-label-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
                      {children}
                    </th>
                  ),
                  td: ({ children }) => (
                    <td className="border-t border-light-outline-variant/50 px-4 py-3 text-start align-middle leading-relaxed text-light-on-surface dark:border-dark-outline-variant/50 dark:text-dark-on-surface">{children}</td>
                  ),
                  tr: ({ children }) => (
                    <tr className="transition-colors odd:bg-light-surface-container-low/40 even:bg-light-surface-container-lowest hover:bg-light-surface-container/60 dark:odd:bg-dark-surface-container-low/40 dark:even:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container/60">
                      {children}
                    </tr>
                  ),
                  blockquote: ({ children }) => (
                    <blockquote className="my-4 rounded-warm-md border border-light-secondary/30 border-s-4 border-s-light-secondary bg-light-secondary-container/30 p-gutter-md dark:border-dark-secondary/30 dark:border-s-dark-secondary dark:bg-dark-secondary-container/30">
                      <div className="font-warm-body text-warm-body-md leading-relaxed text-light-on-surface dark:text-dark-on-surface">{children}</div>
                    </blockquote>
                  ),
                  code: ({ className, children, ...props }: React.HTMLAttributes<HTMLElement> & { children?: React.ReactNode }) => {
                    const isInline = !className;
                    if (isInline) {
                      return (
                        <code className="rounded-warm-sm border border-light-outline-variant bg-light-surface-container px-1.5 py-0.5 font-warm-mono text-warm-mono-md text-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-primary" {...props}>
                          {children}
                        </code>
                      );
                    }
                    return (
                      <code className="font-warm-mono text-warm-mono-md" {...props} {...(className ? { className } : {})}>
                        {children}
                      </code>
                    );
                  },
                  pre: ({ children }) => {
                    const childArray = React.Children.toArray(children);
                    const first = childArray[0] as unknown as { props?: { className?: string; children?: React.ReactNode } };
                    const cls = first?.props?.className || '';
                    const diagramMap: Record<string, React.ReactNode> = {
                      'language-diagram-login': <LoginDiagram />,
                      'language-diagram-layout': <LayoutDiagram />,
                      'language-diagram-task': <TaskDiagram />,
                      'language-diagram-transfer': <TransferDiagram />,
                      'language-diagram-requisition': <RequisitionDiagram />,
                      'language-diagram-order': <OrderDiagram />,
                      'language-diagram-receipt': <ReceiptDiagram />,
                      'language-diagram-bom': <BomDiagram />,
                      'language-diagram-production': <ProductionOrderDiagram />,
                      'language-diagram-quality': <QualityDiagrams />,
                      'language-diagram-maintenance': <MaintenanceDiagram />,
                      'language-diagram-sales': <SalesDiagram />,
                    };
                    for (const key in diagramMap) {
                      if (cls.includes(key)) {
                        return (
                          <DiagramWrapper title={key.replace('language-diagram-', '')}>
                            {diagramMap[key]}
                          </DiagramWrapper>
                        );
                      }
                    }
                    // also support generic flowchart via SimpleFlow if content is comma-separated steps
                    if (cls.includes('language-diagram-flow')) {
                      const raw = first?.props?.children;
                      const txt = typeof raw === 'string' ? raw : nodeToString(raw as React.ReactNode);
                      const steps = txt.split(/->|→|,/).map((s) => s.trim()).filter(Boolean);
                      return (
                        <DiagramWrapper title={isRtl ? 'خطوات' : 'Flow'}>
                          <SimpleFlow steps={steps} />
                        </DiagramWrapper>
                      );
                    }
                    // legacy: if someone still uses mermaid, show as code (no mermaid lib)
                    if (cls.includes('language-mermaid')) {
                      const raw = first?.props?.children;
                      const txt = typeof raw === 'string' ? raw : nodeToString(raw as React.ReactNode);
                      return (
                        <div className="my-6 whitespace-pre-wrap rounded-warm-md border border-light-outline-variant bg-light-surface-container p-4 font-warm-mono text-warm-mono-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
                          {txt}
                        </div>
                      );
                    }
                    return (
                      <pre className="my-4 overflow-x-auto rounded-warm-md border border-light-outline-variant bg-light-surface-container p-4 font-warm-mono text-warm-mono-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
                        {children}
                      </pre>
                    );
                  },
                  hr: () => <hr className="my-8 border-light-outline-variant dark:border-dark-outline-variant" />,
                  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                  em: ({ children }) => <em className="italic">{children}</em>,
                  a: ({ href, children }) => (
                    <a href={href} className="text-light-primary underline hover:text-light-primary-container dark:text-dark-primary dark:hover:text-dark-primary-container" target="_blank" rel="noopener noreferrer">
                      {children}
                    </a>
                  ),
                }}>
                  {markdown}
                </ReactMarkdown>
              </div>
            </article>
          </div>

          {/* Keyboard shortcuts card */}
          <section
            aria-label={isRtl ? 'اختصارات لوحة المفاتيح' : 'Keyboard shortcuts'}
            className="flex flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md print:hidden dark:border-dark-outline-variant dark:bg-dark-surface-container"
          >
            <div className="flex items-center gap-2">
              <Icon name="keyboard" className="h-5 w-5 text-light-primary dark:text-dark-primary" />
              <h2 className="font-warm-headline text-warm-title-lg">
                {isRtl ? 'اختصارات لوحة المفاتيح' : 'Keyboard Shortcuts'}
              </h2>
            </div>
            <div className="grid grid-cols-1 gap-gutter-sm sm:grid-cols-2 lg:grid-cols-4">
              {shortcuts.map((s) => (
                <div
                  key={s.keys}
                  className="flex items-center justify-between gap-2 rounded-warm bg-light-surface-container-lowest p-3 dark:bg-dark-surface-container-lowest"
                >
                  <span className="font-warm-body text-warm-body-sm">{s.label}</span>
                  <kbd dir="ltr" className="rounded-warm-sm border border-light-outline-variant px-2 py-0.5 font-warm-mono text-warm-mono-sm dark:border-dark-outline-variant">
                    {s.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* Print rules: the screen chrome is hidden with `print:hidden` above;
          this only keeps headings with their content and tables unsplit. */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @media print {
              .manual-article { border: 0 !important; padding: 0 !important; background: none !important; }
              .manual-article table { page-break-inside: avoid; }
              .manual-article h1, .manual-article h2, .manual-article h3 { page-break-after: avoid; }
            }
          `,
        }}
      />
    </div>
  );
}
