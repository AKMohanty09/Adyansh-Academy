import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorRef: string;
}

/**
 * Top-level client Error Boundary so unexpected runtime exceptions show a clean,
 * user-friendly recovery screen instead of a blank page.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, errorRef: '' };

  static getDerivedStateFromError(): ErrorBoundaryState {
    const ref = `ERR-${Date.now().toString(36).toUpperCase().slice(-6)}`;
    return { hasError: true, errorRef: ref };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[UI ErrorBoundary]', {
      ref: this.state.errorRef,
      message: error.message,
      componentStack: info.componentStack?.slice(0, 400),
    });
  }

  handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[#F4F7FA] dark:bg-[#05151F] text-slate-900 dark:text-slate-100">
          <div className="w-full max-w-md rounded-[20px] border border-slate-200 dark:border-[#243643] bg-white dark:bg-[#12212C] p-7 text-center space-y-5 shadow-xl">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 mx-auto flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-xl font-bold tracking-tight">Something went wrong</h1>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                An unexpected error interrupted this screen. Reloading the page usually fixes it immediately.
              </p>
              {this.state.errorRef && (
                <p className="text-[11.5px] font-medium text-slate-400 pt-1 tabular-nums">
                  Reference: {this.state.errorRef}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full h-11 rounded-[12px] bg-[#F5A623] hover:bg-[#e59819] text-[#291800] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reload Application</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
