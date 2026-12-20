import { Component, type ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'

/** If a page crashes while rendering, show a way out instead of a blank screen. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="retry" role="alert">
        <TriangleAlert aria-hidden="true" />
        <div>
          <strong>Something went wrong on this page</strong>
          <p className="muted small">Your data is safe. Reload to try again.</p>
        </div>
        <button type="button" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    )
  }
}
