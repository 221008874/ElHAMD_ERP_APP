import { Component, type ErrorInfo, type ReactNode } from 'react';
import { toUserMessage } from '../../lib/errorMessages';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    // The console is the only place the original English survives, which is
    // what makes this actionable for support; the screen below stays Arabic.
    console.error('[ErrorBoundary] Uncaught render error:', error);
    console.error('[ErrorBoundary] Component stack:', errorInfo.componentStack);
  }

  handleReset = (): void => {
    this.setState({ hasError: false, error: null });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      // A render crash carries no domain context — no entity, no status, no
      // guard — so there is nothing to translate beyond "what happened, what
      // now". Naming a cause we cannot know would be a lie, and the raw
      // `FirebaseError: …` / `TypeError: …` string is both unreadable to an
      // Arabic-only user and a possible internal-identifier leak.
      const explanation = toUserMessage(this.state.error, {
        fallback: 'تعذّر عرض هذه الشاشة بسبب خطأ في النظام. لم يتم حفظ أي بيانات.',
        context: 'ErrorBoundary',
      });

      return (
        // `p-4 sm:p-8` (audit D18): a flat `p-8` left 192px of usable width at a
        // 320px viewport. The dashboard link (audit D18b) matters because this
        // boundary can sit above the whole shell, and without a way out the user
        // is stranded with no navigation at all.
        <div className="flex min-h-screen flex-col items-center justify-center bg-light-surface-container-lowest dark:bg-dark-surface-container p-4 sm:p-8">
          <div className="w-full max-w-md space-y-6 text-center">
            <div className="mx-auto w-fit rounded-full bg-light-error-container dark:bg-dark-error-container p-4">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="48"
                height="48"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-light-error dark:text-dark-error"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>

            <div className="space-y-2">
              <h1 className="text-xl font-semibold">تعذّر عرض هذه الشاشة</h1>
              <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{explanation}</p>
            </div>

            <div className="rounded-warm bg-light-surface-container dark:bg-dark-surface-container-high p-4 text-start">
              <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                إذا تكرر هذا الخطأ، تواصل مع مدير النظام واذكر اسم الشاشة التي ظهرت فيها المشكلة.
              </p>
            </div>

            <div className="flex flex-wrap justify-center gap-3">
              <button
                onClick={this.handleReset}
                className="inline-flex items-center justify-center whitespace-nowrap rounded-warm bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-medium text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-container dark:hover:bg-dark-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                حاول مرة أخرى
              </button>
              <a
                href="/"
                className="inline-flex items-center justify-center whitespace-nowrap rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-4 py-2 text-sm font-medium hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                العودة للوحة التحكم
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
