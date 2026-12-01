import React from 'react';

interface ErrorBoundaryProps {
  /** Shown when the child tree crashes. */
  fallback?: React.ReactNode;
  /** When this changes, a previous error is cleared (e.g. doc switch). */
  resetKey?: string | null;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Catches render crashes in the lazy PDF viewer (EmbedPDF engine/worker
 * failures) so one bad document can't blank the whole app.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ErrorBoundary caught:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  handleReset = (): void => {
    this.setState({ error: null });
  };

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        this.props.fallback ?? (
          <div
            className="error-boundary-fallback"
            role="alert"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '12px',
              padding: '32px 20px',
              height: '100%',
              textAlign: 'center',
              color: 'var(--text-secondary)',
            }}
          >
            <span>Something went wrong loading this view.</span>
            <button
              type="button"
              className="modal-btn secondary"
              onClick={this.handleReset}
            >
              Try again
            </button>
          </div>
        )
      );
    }
    return this.props.children;
  }
}
