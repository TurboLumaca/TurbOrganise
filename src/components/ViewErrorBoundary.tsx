"use client";

import { Component, type ReactNode } from "react";

/** Un errore in una vista non deve spegnere la barra e il resto dell'app. */
export default class ViewErrorBoundary extends Component<
  { children: ReactNode },
  { message: string | null }
> {
  state = { message: null as string | null };

  static getDerivedStateFromError(error: Error) {
    return { message: error.message || "Errore imprevisto" };
  }

  render() {
    if (!this.state.message) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center px-6">
        <div className="neu-panel max-w-sm px-8 py-7 text-center">
          <p className="text-base font-semibold text-app-text">Questa vista non si è aperta</p>
          <p className="mt-1.5 text-xs leading-relaxed text-app-text2">{this.state.message}</p>
          <div className="mt-5 flex justify-center gap-2">
            <button
              type="button"
              onClick={() => this.setState({ message: null })}
              className="neu-btn jv-btn-primary px-4 py-2 text-sm"
            >
              Riprova
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="neu-btn px-4 py-2 text-sm text-app-text2"
            >
              Ricarica
            </button>
          </div>
        </div>
      </div>
    );
  }
}
