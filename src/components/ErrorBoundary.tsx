import { Component, type ErrorInfo, type ReactNode } from 'react';

/** Shows a way out when rendering fails, instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Cinema Gate failed to render:', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" className="min-h-screen flex flex-col items-center justify-center px-4 text-center">
        <h1 className="font-display text-3xl font-semibold text-white">Something went wrong</h1>
        <p className="mt-3 text-sm text-[#A1A1AA]">This page couldn’t be displayed. Reload it, or go back to browsing.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[44px] px-5 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] transition-colors cursor-pointer"
          >
            Reload
          </button>
          <a
            href="/"
            className="min-h-[44px] px-5 inline-flex items-center text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] transition-colors"
          >
            Browse Movies
          </a>
        </div>
      </main>
    );
  }
}
