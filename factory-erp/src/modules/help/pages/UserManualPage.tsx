import { useEffect, useState } from 'react';
import { useTranslation } from '../../../i18n';
import { PageHeader } from '../../../components/layout/PageHeader';
import ReactMarkdown from 'react-markdown';
import { cn } from '../../../lib/utils';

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

  // Extract headings from markdown for table of contents
  const extractHeadings = (text: string): Heading[] => {
    const lines = text.split('\n');
    const result: Heading[] = [];
    lines.forEach((line) => {
      const match = line.match(/^(#{1,3})\s+(.+)$/);
      if (match && match[1] && match[2]) {
        const level = match[1].length;
        const text = match[2].trim();
        const id = text
          .toLowerCase()
          .replace(/[^\w\s-]/g, '')
          .replace(/\s+/g, '-');
        result.push({ id, level, text });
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
        <div className="order-1 lg:order-2">
          <div className="prose max-w-none prose-headings:font-semibold prose-h1:text-3xl prose-h2:text-2xl prose-h3:text-xl prose-p:leading-relaxed prose-table:font-normal dark:prose-invert"
            style={{ direction: isRtl ? 'rtl' : 'ltr' }}>
            <ReactMarkdown
              components={{
                h1: ({ children, ...props }) => {
                  const text = nodeToString(children);
                  return (
                    <h1 {...props} id={text.toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-')} className="text-3xl font-bold mb-4 mt-8 pb-2 border-b">
                      {children}
                    </h1>
                  );
                },
                h2: ({ children, ...props }) => {
                  const text = nodeToString(children);
                  return (
                    <h2 {...props} id={text.toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-')} className="text-2xl font-semibold mb-3 mt-8 pb-1 border-b">
                      {children}
                    </h2>
                  );
                },
                h3: ({ children, ...props }) => {
                  const text = nodeToString(children);
                  return (
                    <h3 {...props} id={text.toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-')} className="text-xl font-semibold mb-2 mt-6">
                      {children}
                    </h3>
                  );
                },
                p: ({ children }) => <p className="mb-4 leading-relaxed text-base">{children}</p>,
                ul: ({ children }) => <ul className="list-disc list-inside mb-4 space-y-2">{children}</ul>,
                ol: ({ children }) => <ol className="list-decimal list-inside mb-4 space-y-2">{children}</ol>,
                li: ({ children }) => <li className="leading-relaxed">{children}</li>,
                table: ({ children }) => (
                  <div className="overflow-x-auto my-6">
                    <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 rounded-lg border border-gray-200 dark:border-gray-700">
                      {children}
                    </table>
                  </div>
                ),
                th: ({ children }) => (
                  <th className="px-4 py-3 bg-gray-100 dark:bg-gray-800 font-semibold text-right border-b border-gray-200 dark:border-gray-700">
                    {children}
                  </th>
                ),
                td: ({ children }) => (
                  <td className="px-4 py-3 border-t border-gray-200 dark:border-gray-700 text-right">{children}</td>
                ),
                tr: ({ children }) => (
                  <tr className="even:bg-white even:dark:bg-gray-950 odd:bg-gray-50 odd:dark:bg-gray-900">
                    {children}
                  </tr>
                ),
                blockquote: ({ children }) => (
                  <blockquote className="border-r-4 border-primary bg-primary/5 p-4 my-4 rounded-l-lg">
                    <p className="text-sm text-gray-700 dark:text-gray-300">{children}</p>
                  </blockquote>
                ),
                code: ({ children }) => (
                  <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-sm font-mono text-primary">{children}</code>
                ),
                pre: ({ children }) => (
                  <pre className="bg-gray-900 dark:bg-gray-950 p-4 rounded-lg overflow-x-auto my-4 border border-gray-700">
                    <code className="text-sm text-gray-100">{children}</code>
                  </pre>
                ),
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