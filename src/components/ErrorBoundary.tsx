import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { errorMessage } from '../lib/errors';

interface Props {
  children: ReactNode;
}

interface State {
  error: unknown;
  hasError: boolean;
}

/**
 * Catches render-time exceptions anywhere below it and shows a recovery
 * screen instead of a blank window. Playback keeps running natively, so
 * "Try again" (re-mount) is usually enough; "Reload" restarts the UI.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, hasError: false };

  static getDerivedStateFromError(error: unknown): State {
    return { error, hasError: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[neutrino] UI crashed:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div
        role="alert"
        className="flex h-screen flex-col items-center justify-center gap-4 bg-background p-10 text-center text-foreground"
      >
        <div className="text-base font-medium">Something went wrong</div>
        <p className="max-w-md text-sm text-muted-foreground">
          Neutrino hit an unexpected error while drawing the window. Your library and settings are
          safe.
        </p>
        <pre className="max-w-xl overflow-auto rounded-md border bg-card px-3 py-2 text-left text-xs text-destructive-foreground">
          {errorMessage(this.state.error)}
        </pre>
        <div className="flex gap-2">
          <button
            className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"
            onClick={() => this.setState({ error: null, hasError: false })}
          >
            Try again
          </button>
          <button
            className="h-8 rounded-md border border-input px-3 text-xs font-medium"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}
