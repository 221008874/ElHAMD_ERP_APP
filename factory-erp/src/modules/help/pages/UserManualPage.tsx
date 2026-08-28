import React, { useEffect, useState } from 'react';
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

  // Slug helper that keeps Arabic/Unicode letters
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
  const extractHeadings = (text: string): Heading[] => {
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
  };

  useEffect(() => {
    const currentLang = lang === 'ar' ? 'ar' : 'en';
    const url = MANUAL_FILES[currentLang as keyof typeof MANUAL_FILES] || MANUAL_FILES.en;

    setLoading(true);
    setError(null);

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
        setError(err.message);
        setLoading(false);
      });
  }, [lang]);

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

  const isRtl = lang === 'ar';

  return (
    <div className="mx-auto max-w-7xl py-6 px-4" dir={isRtl ? 'rtl' : 'ltr'}>
      <PageHeader title={t('userManual.title')} description={t('userManual.description')} />

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        {/* Table of Contents Sidebar */}
        <aside className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto order-2 lg:order-1">
          <div className="rounded-xl border bg-card p-4 shadow-sm">
            <h3 className="font-semibold text-sm mb-3 flex items-center gap-2">
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
              </svg>
              محتويات الدليل
            </h3>
            <nav className="space-y-1" aria-label="فهرس الدليل">
              {headings.map((h) => (
                <button
                  key={h.id}
                  onClick={() => scrollTo(h.id)}
                  className={cn(
                    'w-full text-start px-2 py-1.5 rounded-md text-sm transition-colors',
                    h.level === 1 ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
                    h.level === 2 && 'pl-6',
                    h.level === 3 && 'pl-10 text-xs',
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
                    if (cls.includes(key)) return <>{diagramMap[key]}</>;
                  }
                  // also support generic flowchart via SimpleFlow if content is comma-separated steps
                  if (cls.includes('language-diagram-flow')) {
                    const raw = first?.props?.children;
                    const txt = typeof raw === 'string' ? raw : nodeToString(raw as React.ReactNode);
                    const steps = txt.split(/->|→|,/).map((s) => s.trim()).filter(Boolean);
                    return <SimpleFlow steps={steps} />;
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

      {/* Print styles */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @media print {
              .lg\\:sticky { display: none !important; }
              .prose { max-width: none !important; }
              .prose h1, .prose h2, .prose h3 { page-break-after: avoid; }
              .prose table { page-break-inside: avoid; }
            }
          `,
        }}
      />
    </div>
  );
}