import { Component, type ErrorInfo, type ReactNode } from 'react';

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
    console.error('[ErrorBoundary] Uncaught render error:', error);
    console.error('[ErrorBoundary] Component stack:', errorInfo.componentStack);
  }

  handleReset = (): void => {
    this.setState({ hasError: false, error: null });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        // `p-4 sm:p-8` (audit D18): a flat `p-8` left 192px of usable width at a
        // 320px viewport. The dashboard link (audit D18b) matters because this
        // boundary can sit above the whole shell, and without a way out the user
        // is stranded with no navigation at all.
        <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4 sm:p-8">
          <div className="w-full max-w-md space-y-6 text-center">
            <div className="mx-auto w-fit rounded-full bg-destructive/10 p-4">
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
                className="text-destructive"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>

            <div className="space-y-2">
              <h1 className="text-xl font-semibold">حدث خطأ ما</h1>
              <p className="text-sm text-muted-foreground">
                حدث خطأ غير متوقع. يرجى المحاولة مرة أخرى أو الاتصال بالدعم.
              </p>
            </div>

            {/* The message is a raw Latin technical string inside a dir=rtl
                block; `unicode-bidi: isolate` stops the bidi algorithm from
                reordering it (audit C17). */}
            <div className="rounded-md bg-muted p-4 text-start" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
              <p className="break-all font-mono text-xs text-muted-foreground">
                {this.state.error?.message ?? 'خطأ غير معروف'}
              </p>
            </div>

            <div className="flex flex-wrap justify-center gap-3">
              <button
                onClick={this.handleReset}
                className="inline-flex items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                حاول مرة أخرى
              </button>
              <a
                href="/"
                className="inline-flex items-center justify-center whitespace-nowrap rounded-md border bg-background px-4 py-2 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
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
