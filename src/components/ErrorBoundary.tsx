import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportClientError } from "../lib/errorReporter";

interface State {
  hasError: boolean;
  message: string;
}

export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: unknown): State {
    return { hasError: true, message: error instanceof Error ? error.message : "Unexpected application error" };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("NEFPIXEL UI error", error, info);
    reportClientError(error, "react_boundary");
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="sf-state-page">
          <div className="sf-state-card">
            <h1>Something went wrong</h1>
            <p>
              {import.meta.env.DEV
                ? this.state.message
                : "An unexpected error occurred. Reload the page or come back in a moment."}
            </p>
            <button type="button" className="cta" onClick={() => window.location.reload()}>
              Reload the page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
