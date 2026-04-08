import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  showDetails: boolean;
}

export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, showDetails: false };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary] Uncaught error:', error, info.componentStack);
  }

  handleToggleDetails = (): void => {
    this.setState((s) => ({ showDetails: !s.showDetails }));
  };

  handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { error, showDetails } = this.state;

    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh',
          background: '#0f172a',
          fontFamily: 'system-ui, sans-serif',
          padding: '24px',
        }}
      >
        <div
          style={{
            background: '#1e293b',
            border: '1px solid #334155',
            borderRadius: '12px',
            padding: '40px',
            maxWidth: '520px',
            width: '100%',
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: '2.5rem', marginBottom: '16px' }}>⚠️</div>
          <h1
            style={{
              margin: '0 0 8px',
              fontSize: '1.25rem',
              fontWeight: 700,
              color: '#f1f5f9',
            }}
          >
            Something went wrong
          </h1>
          <p
            style={{
              margin: '0 0 24px',
              fontSize: '0.9rem',
              color: '#94a3b8',
              lineHeight: 1.6,
            }}
          >
            An unexpected error occurred. You can try reloading the page or contact support if the
            problem persists.
          </p>

          <button
            onClick={this.handleReload}
            style={{
              display: 'inline-block',
              padding: '10px 24px',
              background: '#3b82f6',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              fontSize: '0.9rem',
              fontWeight: 600,
              cursor: 'pointer',
              marginBottom: '20px',
            }}
          >
            Reload Page
          </button>

          <div>
            <button
              onClick={this.handleToggleDetails}
              style={{
                background: 'none',
                border: 'none',
                color: '#64748b',
                fontSize: '0.8rem',
                cursor: 'pointer',
                textDecoration: 'underline',
                padding: 0,
              }}
            >
              {showDetails ? 'Hide' : 'Show'} error details
            </button>

            {showDetails && error && (
              <pre
                style={{
                  marginTop: '16px',
                  padding: '16px',
                  background: '#0f172a',
                  border: '1px solid #334155',
                  borderRadius: '6px',
                  fontSize: '0.75rem',
                  color: '#f87171',
                  textAlign: 'left',
                  overflowX: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {error.toString()}
                {error.stack ? `\n\n${error.stack}` : ''}
              </pre>
            )}
          </div>
        </div>
      </div>
    );
  }
}
