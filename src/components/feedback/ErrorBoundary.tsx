/**
 * Root ErrorBoundary Component
 * Isolates uncaught React render/lifecycle failures and offers workspace memory reset.
 */

import React from 'react';
import { AlertTriangle, RotateCcw, RefreshCw } from 'lucide-react';
import { useSieveStore } from '../../state/useSieveStore.ts';
import { defaultDb } from '../../storage/db.ts';
import { logger, sanitizeLogData } from '../../utils/logger.ts';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  onReset?: () => Promise<void> | void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false, errorMessage: null };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const raw = error?.message || 'Unexpected rendering failure in Sieve workbench.';
    return { hasError: true, errorMessage: String(sanitizeLogData(raw)) };
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    logger.error('Root ErrorBoundary intercepted render error:', error, info.componentStack);
  }

  private handleReset = async (): Promise<void> => {
    try {
      useSieveStore.getState().reset();
      await this.props.onReset?.();
      await Promise.allSettled([defaultDb.exclusions.clear(), defaultDb.hashChunks.clear()]);
    } catch (err) {
      logger.warn('ErrorBoundary workspace reset warning:', err);
    } finally {
      this.setState({ hasError: false, errorMessage: null });
    }
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div
        role="alert"
        data-testid="error-boundary-fallback"
        className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6 font-sans"
      >
        <div className="w-full max-w-lg rounded-xl bg-zinc-900/80 border border-rose-800/60 p-6 shadow-2xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-rose-950/60 border border-rose-800/60 text-rose-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-zinc-100">Workbench Recovery Required</h1>
              <p className="text-xs text-zinc-400 font-mono">Client sandbox isolated a rendering exception</p>
            </div>
          </div>
          <div className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-rose-300 break-words">
            {this.state.errorMessage || 'An unexpected UI error occurred.'}
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              data-testid="error-boundary-reset"
              onClick={this.handleReset}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-rose-500 active:scale-95 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset Workspace &amp; Clear Memory</span>
            </button>
            <button
              type="button"
              data-testid="error-boundary-reload"
              onClick={() => window.location?.reload?.()}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 border border-zinc-700 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reload Application</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
