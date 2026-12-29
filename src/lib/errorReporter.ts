// Lightweight DB-backed client error reporting (no external tracking vendor required).
// Sends redacted, deduplicated error reports to /api/client-error, which forwards to the
// rate-limited report_client_error Postgres RPC.

const recentSent = new Map<string, number>();

function sanitizeLocal(text: string): string {
  return String(text || "")
    .replace(/(password|token|authorization)[=:\s]+[^\s&]+/gi, "$1=[redacted]")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[jwt-redacted]")
    .slice(0, 300);
}

export function reportClientError(error: unknown, kind: "error" | "unhandledrejection" | "react_boundary" = "error"): void {
  if (typeof window === "undefined") return;
  try {
    const err = error instanceof Error ? error : null;
    const message = sanitizeLocal(err ? err.message : String(error || "Unknown error"));
    if (!message) return;
    const route = window.location.pathname.slice(0, 120);
    const key = `${kind}:${message.slice(0, 80)}:${route}`;
    const now = Date.now();
    const last = recentSent.get(key) || 0;
    if (now - last < 30_000) return;
    recentSent.set(key, now);

    const body = JSON.stringify({
      message,
      stack: String(err?.stack || "").slice(0, 1400),
      route,
      kind,
      release: String(import.meta.env?.VITE_BUILD_SHA || "").slice(0, 40),
    });

    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const ok = navigator.sendBeacon("/api/client-error", new Blob([body], { type: "application/json" }));
      if (ok) return;
    }
    void fetch("/api/client-error", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* never throw inside error handler */
  }
}

let installed = false;
export function installGlobalErrorHandlers(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    if (event.error) reportClientError(event.error, "error");
  });
  window.addEventListener("unhandledrejection", (event) => {
    reportClientError(event.reason, "unhandledrejection");
  });
}
