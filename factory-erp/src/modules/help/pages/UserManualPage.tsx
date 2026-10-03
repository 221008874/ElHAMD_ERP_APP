import React, { useEffect, useState, useCallback } from 'react';
import { useTranslation } from '../../../i18n';
import { PageHeader } from '../../../components/layout/PageHeader';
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
    <div className="my-6 relative group">
      {/* `end-0`, not `right-0`. This page flips to dir="ltr" for English
          (see the container further down), and a physical `right-0` anchored the
          caption to the right in BOTH modes, so it detached from the diagram in
          RTL — where the caption belongs on the left. */}
      <div className="pointer-events-none absolute -top-8 end-0 z-10 whitespace-nowrap rounded bg-primary/90 px-2 py-0.5 text-[10px] text-primary-foreground opacity-0 transition-opacity group-hover:opacity-100">
        {title}
      </div>
      <div className="rounded-xl border bg-card p-2 shadow-sm">
        {children}
      </div>
      <div className="mt-1 text-center text-[10px] text-muted-foreground">
        🔷 {title} · {isRtl ? 'اسحب للتنقل' : 'Drag to pan'} · {isRtl ? 'عجلة للزوم' : 'Wheel to zoom'}
      </div>
    </div>
  );

  // Legend items for the help banner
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

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl py-12" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <PageHeader title={t('userManual.title')} description={t('userManual.description')} />
        <div className="flex h-64 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-5xl py-12" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <PageHeader title={t('userManual.title')} description={t('userManual.description')} />
        <div className="rounded-xl border border-destructive bg-destructive/10 p-6 text-center">
          <p className="text-destructive font-medium">تعذر تحميل دليل المستخدم</p>
          <p className="mt-2 text-sm text-muted-foreground">{error}</p>
          <button
            onClick={() => window.location.reload()}
            className="mt-4 inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  // Legend items for the help banner
  const legendItems = [
    { icon: '📑', label: isRtl ? 'فهرس' : 'TOC', desc: isRtl ? 'قائمة العناوين — اضغط أي عنوان للانتقال إليه' : 'Table of contents — click any title to jump there' },
    { icon: '📄', label: isRtl ? 'المحتوى' : 'Content', desc: isRtl ? 'النص والجداول والرسوم — قابل للقراءة والتمرير' : 'Text, tables, diagrams — readable and scrollable' },
    { icon: '🔷', label: isRtl ? 'الرسوم' : 'Diagrams', desc: isRtl ? 'مخططات ملونة توضح خطوات كل عملية — اضغط للتكبير' : 'Colored flowcharts for each process — click to enlarge' },
    { icon: '🔍', label: isRtl ? 'البحث' : 'Search', desc: isRtl ? 'اكتب في شريط البحث أعلى الشاشة لتصفية العناوين' : 'Type in the top search bar to filter headings' },
    { icon: '🖱️', label: isRtl ? 'التفاعل' : 'Interact', desc: isRtl ? 'اضغط على العناوين / الرسوم / الجداول للتنقل والتكبير' : 'Click headings / diagrams / tables to navigate and zoom' },
  ];

  return (
    <div className="mx-auto max-w-7xl py-6 px-4" dir={isRtl ? 'rtl' : 'ltr'}>
      <PageHeader title={t('userManual.title')} description={t('userManual.description')} />

      {/* Help Banner / Legend */}
      <div className="mb-6 rounded-xl border bg-primary/5 bg-card p-4 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <span className="text-lg">💡</span>
          <h2 className="font-semibold text-sm text-primary">
            {isRtl ? 'كيف تستخدم هذا الدليل' : 'How to use this manual'}
          </h2>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {legendItems.map((item, i) => (
            <div key={i} className="flex items-start gap-3 p-3 rounded-lg bg-background border border-border/50 hover:bg-muted/30 transition-colors">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-lg">{item.icon}</span>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-xs text-foreground">{item.label}</div>
                <div className="text-[11px] text-muted-foreground leading-relaxed mt-0.5">{item.desc}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
{/* Table of Contents Sidebar */}
        <aside className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto order-2 lg:order-1">
          <div className="rounded-xl border bg-card p-4 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-sm flex items-center gap-2">
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 002-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                </svg>
                {isRtl ? 'فهرس الدليل' : 'Table of Contents'}
              </h2>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                {isRtl ? 'اضغط للانتقال' : 'Click to jump'}
              </span>
            </div>
            <nav className="space-y-1" aria-label="فهرس الدليل">
              {headings.map((h) => (
                <button
                  key={h.id}
                  onClick={() => scrollTo(h.id)}
                  className={cn(
                    'w-full text-start px-2 py-1.5 rounded-md text-sm transition-colors',
                    h.level === 1 ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
                    // Logical `ps-*` to match the `text-start` above: in this RTL
                    // sidebar the nesting indent must grow from the right margin
                    // where the text begins, not the physical left edge.
                    h.level === 2 && 'ps-6',
                    h.level === 3 && 'ps-10 text-xs',
                    activeHeading === h.id && 'bg-primary/10 text-primary font-medium'
                  )}
                >
                  {h.text}
                </button>
              ))}
              {headings.length === 0 && (
                <p className="px-2 py-2 text-sm text-muted-foreground">لا توجد عناوين</p>
              )}
            </nav>
          </div>
        </aside>

        {/* Main Content */}
        <div className="order-1 lg:order-2 min-w-0">
          {/* Content Area Legend */}
          <div className="mb-4 rounded-xl border bg-card p-3 shadow-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-primary/10 text-primary">
                📄 <span className="font-medium">{isRtl ? 'المحتوى' : 'Content'}</span>
              </span>
              <span className="text-muted-foreground px-1">|</span>
              <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-primary/10 text-primary">
                🔷 <span className="font-medium">{isRtl ? 'الرسوم' : 'Diagrams'}</span>
              </span>
              <span className="text-muted-foreground px-1">|</span>
              <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-primary/10 text-primary">
                📊 <span className="font-medium">{isRtl ? 'الجداول' : 'Tables'}</span>
              </span>
              <span className="text-muted-foreground px-1">|</span>
              <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-primary/10 text-primary">
                🔍 <span className="font-medium">{isRtl ? 'اضغط للتكبير' : 'Click to zoom'}</span>
              </span>
              <span className="text-muted-foreground px-1">|</span>
              <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-primary/10 text-primary">
                📋 <span className="font-medium">{isRtl ? 'قابلة للنسخ' : 'Copyable'}</span>
              </span>
            </div>
          </div>

          <div className="prose max-w-none prose-headings:font-semibold prose-h1:text-3xl prose-h2:text-2xl prose-h3:text-xl prose-p:leading-[1.9] prose-p:text-[15px] prose-table:font-normal dark:prose-invert"
            style={{ direction: isRtl ? 'rtl' : 'ltr' }}>
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
                h1: ({ children, ...props }) => {
                  const text = nodeToString(children);
                  return (
                    <h1 {...props} id={slugify(text, 'h1')} className="text-3xl font-bold mb-4 mt-8 pb-3 border-b border-border scroll-mt-20">
                      {children}
                    </h1>
                  );
                },
                h2: ({ children, ...props }) => {
                  const text = nodeToString(children);
                  return (
                    <h2 {...props} id={slugify(text, 'h2')} className="text-2xl font-semibold mb-3 mt-8 pb-2 border-b border-border scroll-mt-20">
                      {children}
                    </h2>
                  );
                },
                h3: ({ children, ...props }) => {
                  const text = nodeToString(children);
                  return (
                    <h3 {...props} id={slugify(text, 'h3')} className="text-xl font-semibold mb-2 mt-6 scroll-mt-20">
                      {children}
                    </h3>
                  );
                },
                p: ({ children }) => <p className="mb-4 leading-[1.9] text-[15px] text-foreground/90">{children}</p>,
                ul: ({ children }) => <ul className="list-disc list-inside mb-4 space-y-2 marker:text-primary">{children}</ul>,
                ol: ({ children }) => <ol className="list-decimal list-inside mb-4 space-y-2 marker:text-primary marker:font-medium">{children}</ol>,
                li: ({ children }) => <li className="leading-[1.9] ps-1">{children}</li>,
                table: ({ children }) => (
                  <div className="my-6 w-full overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
                    <table className="w-full text-sm border-collapse">
                      {children}
                    </table>
                  </div>
                ),
                thead: ({ children }) => <thead className="bg-muted/60">{children}</thead>,
                tbody: ({ children }) => <tbody className="divide-y divide-border">{children}</tbody>,
                th: ({ children }) => (
                  <th className="px-4 py-3 text-start font-semibold text-foreground bg-muted/60 border-b border-border whitespace-nowrap text-[13px] tracking-wide">
                    {children}
                  </th>
                ),
                td: ({ children }) => (
                  <td className="px-4 py-3 align-top text-start leading-relaxed text-foreground/90 border-t border-border/50">{children}</td>
                ),
                tr: ({ children }) => (
                  <tr className="hover:bg-muted/40 transition-colors even:bg-card odd:bg-muted/20">
                    {children}
                  </tr>
                ),
                blockquote: ({ children }) => (
                  <blockquote className="my-4 rounded-lg border border-primary/20 bg-primary/5 p-4 border-s-4 border-s-primary">
                    <div className="text-sm leading-relaxed text-foreground/80">{children}</div>
                  </blockquote>
                ),
                code: ({ className, children, ...props }: React.HTMLAttributes<HTMLElement> & { children?: React.ReactNode }) => {
                  const isInline = !className;
                  if (isInline) {
                    return (
                      <code className="bg-muted px-1.5 py-0.5 rounded text-sm font-mono text-primary border" {...props}>
                        {children}
                      </code>
                    );
                  }
                  return (
                    <code className="text-sm text-gray-100" {...props} {...(className ? { className } : {})}>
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
                      <div className="my-6 rounded-xl border bg-muted p-4 text-sm font-mono whitespace-pre-wrap">
                        {txt}
                      </div>
                    );
                  }
                  return (
                    <pre className="bg-gray-900 dark:bg-gray-950 p-4 rounded-lg overflow-x-auto my-4 border border-gray-700">
                      {children}
                    </pre>
                  );
                },
                hr: () => <hr className="my-8 border-gray-200 dark:border-gray-700" />,
                strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                em: ({ children }) => <em className="italic">{children}</em>,
                a: ({ href, children }) => (
                  <a href={href} className="text-primary underline hover:text-primary/80" target="_blank" rel="noopener noreferrer">
                    {children}
                  </a>
                ),
              }}>
              {markdown}
            </ReactMarkdown>
          </div>
        </div>
      </div>

      {/* Keyboard Shortcuts Legend */}
      <div className="mt-8 rounded-xl border bg-muted/30 p-4">
        <div className="flex items-center gap-2 mb-3">
          <span className="text-lg">⌨️</span>
          <h2 className="font-semibold text-sm">{isRtl ? 'اختصارات لوحة المفاتيح' : 'Keyboard Shortcuts'}</h2>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div className="flex items-center gap-2 p-2 rounded bg-background border">
            <kbd className="px-2 py-1 bg-muted rounded text-[10px] font-mono">F</kbd>
            <span className="text-muted-foreground">{isRtl ? 'بحث' : 'Search'}</span>
          </div>
          <div className="flex items-center gap-2 p-2 rounded bg-background border">
            <kbd className="px-2 py-1 bg-muted rounded text-[10px] font-mono">← →</kbd>
            <span className="text-muted-foreground">{isRtl ? 'تنقل بين العناوين' : 'Navigate headings'}</span>
          </div>
          <div className="flex items-center gap-2 p-2 rounded bg-background border">
            <kbd className="px-2 py-1 bg-muted rounded text-[10px] font-mono">Enter</kbd>
            <span className="text-muted-foreground">{isRtl ? 'افتح العنوان' : 'Open heading'}</span>
          </div>
          <div className="flex items-center gap-2 p-2 rounded bg-background border">
            <kbd className="px-2 py-1 bg-muted rounded text-[10px] font-mono">P</kbd>
            <span className="text-muted-foreground">{isRtl ? 'طباعة' : 'Print'}</span>
          </div>
        </div>
      </div>

      {/* Print button */}
      <div className="mt-6 flex justify-center">
        <button
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border bg-primary text-primary-foreground hover:bg-primary/90 transition-colors text-sm"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2h2m-2-4h.01M17 16h2a1 1 0 011 1v4a1 1 0 01-1 1h-2a1 1 0 01-1-1v-4a1 1 0 011-1h2m0-4h.01M7 11h.01" />
          </svg>
          <span>{isRtl ? 'طباعة الدليل' : 'Print Manual'}</span>
        </button>
      </div>

      {/* Print styles */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @media print {
              .lg\\:sticky { display: none !important; }
              .prose { max-width: none !important; }
              .prose h1, .prose h2, .prose h3 { page-break-after: avoid; }
              .prose table { page-break-inside: avoid; }
              .rounded-xl.border.bg-muted\\/30, .rounded-xl.border.bg-primary\\/5, .rounded-xl.border.bg-card.p-3, .mt-8.rounded-xl.border.bg-muted\\/30 { display: none !important; }
            }
          `,
        }}
      />
    </div>
  );
}