import { useEffect, useState } from 'react';
import { useTranslation } from '../../../i18n';
import { PageHeader } from '../../../components/layout/PageHeader';
import ReactMarkdown from 'react-markdown';

const MANUAL_FILES = {
  ar: '/docs/USER_GUIDE_AR.md',
  en: '/docs/USER_GUIDE_EN.md',
};

export default function UserManualPage() {
  const { t, lang } = useTranslation();
  const [markdown, setMarkdown] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
        setLoading(false);
      })
      .catch((err) => {
        setError(err.message);
        setLoading(false);
      });
  }, [lang]);

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl py-12">
        <PageHeader title={t('userManual.title')} description={t('userManual.description')} />
        <div className="flex h-64 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-5xl py-12">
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

  return (
    <div className="mx-auto max-w-5xl py-6">
      <PageHeader title={t('userManual.title')} description={t('userManual.description')} />
      <div className="prose prose-ar max-w-none prose-headings:font-semibold prose-h1:text-3xl prose-h2:text-2xl prose-h3:text-xl prose-p:leading-relaxed prose-table:font-normal dark:prose-invert">
        <ReactMarkdown components={{
          h1: ({ children }) => <h1 className="text-3xl font-bold mb-4 mt-8">{children}</h1>,
          h2: ({ children }) => <h2 className="text-2xl font-semibold mb-3 mt-6 border-b pb-1">{children}</h2>,
          h3: ({ children }) => <h3 className="text-xl font-semibold mb-2 mt-4">{children}</h3>,
          p: ({ children }) => <p className="mb-4 leading-relaxed">{children}</p>,
          ul: ({ children }) => <ul className="list-disc list-inside mb-4 space-y-1">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal list-inside mb-4 space-y-1">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          table: ({ children }) => <div className="overflow-x-auto my-4"><table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">{children}</table></div>,
          th: ({ children }) => <th className="px-3 py-2 bg-gray-100 dark:bg-gray-800 font-semibold text-right">{children}</th>,
          td: ({ children }) => <td className="px-3 py-2 border-t border-gray-200 dark:border-gray-700 text-right">{children}</td>,
          tr: ({ children }) => <tr>{children}</tr>,
          blockquote: ({ children }) => <blockquote className="border-r-4 border-primary bg-primary/5 p-3 my-4 text-sm text-gray-700 dark:text-gray-300">{children}</blockquote>,
          code: ({ children }) => <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-sm font-mono">{children}</code>,
          pre: ({ children }) => <pre className="bg-gray-900 dark:bg-gray-950 p-4 rounded-lg overflow-x-auto my-4"><code className="text-sm text-gray-100">{children}</code></pre>,
          hr: () => <hr className="my-6 border-gray-200 dark:border-gray-700" />,
          strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
          em: ({ children }) => <em className="italic">{children}</em>,
        }}>
          {markdown}
        </ReactMarkdown>
      </div>
    </div>
  );
}