/**
 * Storefront loading skeleton. Mirrors the real header, hero, category tiles
 * and product grid so the page does not jump when data arrives.
 */
export default function StorefrontSkeleton() {
  return (
    <div className="storefront sf-skeleton" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading the store…</span>
      <div className="sk-announce sk-block" aria-hidden="true" />
      <header aria-hidden="true">
        <div className="shell sk-topbar">
          <div className="sk-block sk-logo" />
          <div className="sk-block sk-search" />
          <div className="sk-actions">
            <div className="sk-block sk-pill" />
            <div className="sk-block sk-pill short" />
          </div>
          <div className="sk-icons">
            <div className="sk-block sk-circle" />
            <div className="sk-block sk-circle" />
            <div className="sk-block sk-circle" />
          </div>
        </div>
        <div className="shell sk-nav">
          {Array.from({ length: 7 }, (_, index) => (
            <div key={index} className={"sk-block sk-nav-item" + (index === 0 ? " wide" : "")} />
          ))}
        </div>
      </header>
      <main className="shell sk-main" aria-hidden="true">
        <section className="sk-hero sk-block">
          <div className="sk-hero-copy">
            <div className="sk-block sk-line w30" />
            <div className="sk-block sk-line xl w70" />
            <div className="sk-block sk-line w55" />
            <div className="sk-block sk-line lg w35" />
            <div className="sk-block sk-cta" />
          </div>
        </section>

        <section className="sk-section">
          <div className="sk-heading">
            <div className="sk-block sk-line title w25" />
            <div className="sk-block sk-line w10" />
          </div>
          <div className="sk-tiles">
            {Array.from({ length: 7 }, (_, index) => (
              <div key={index} className="sk-tile">
                <div className="sk-block sk-tile-icon" />
                <div className="sk-block sk-line w60" />
              </div>
            ))}
          </div>
        </section>

        <section className="sk-section">
          <div className="sk-heading">
            <div className="sk-block sk-line title w20" />
            <div className="sk-block sk-chip" />
          </div>
          <div className="sk-tabs">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className={"sk-block sk-chip" + (index === 0 ? " active" : "")} />
            ))}
          </div>
          <div className="sk-cards">
            {Array.from({ length: 8 }, (_, index) => (
              <div key={index} className="sk-card">
                <div className="sk-block sk-card-img" />
                <div className="sk-card-meta">
                  <div className="sk-block sk-line w35 sm" />
                  <div className="sk-block sk-line w25 sm" />
                </div>
                <div className="sk-block sk-line w85" />
                <div className="sk-block sk-line w55" />
                <div className="sk-card-foot">
                  <div className="sk-block sk-line lg w45" />
                  <div className="sk-block sk-circle dark" />
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
