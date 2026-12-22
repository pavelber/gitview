// Keeps an error while drawing one panel inside that panel: without it React removes the whole window.
import React from "react";

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error("Unknown error") };
  }
  render() {
    if (!this.state.error) return this.props.children;
    const e = this.state.error as { message?: string };
    return (
      <div className="sys-page" role="alert">
        <div className="sys-card">
          <h2>This panel cannot be shown</h2>
          <pre className="sys-pre">{String(e.message || e)}</pre>
          <button className="btn" style={{ marginTop: 10 }} onClick={() => this.setState({ error: null })}>
            Try Again
          </button>
        </div>
      </div>
    );
  }
}
