import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASE_SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "X-Permitted-Cross-Domain-Policies": "none",
};

// Vite's dev server needs inline scripts (React Refresh) and a websocket.
const DEV_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss: http: https:",
].join("; ");

function buildConnectSources(supabaseUrl: string, includeLocal = false): string {
  const sources = new Set(["'self'", "https://*.supabase.co", "wss://*.supabase.co"]);
  if (includeLocal) {
    // Local preview / local runtime compatibility (vite preview is never a production host).
    sources.add("http://127.0.0.1:*");
    sources.add("http://localhost:*");
  }
  try {
    if (supabaseUrl) {
      const parsed = new URL(supabaseUrl);
      sources.add(parsed.origin);
      sources.add(`${parsed.protocol === "https:" ? "wss" : "ws"}://${parsed.host}`);
    }
  } catch {
    /* ignore malformed URL; app shows setup screen */
  }
  return Array.from(sources).join(" ");
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const supabaseUrl = (process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL || "").trim();
  // Preview DB isolation: never build a Vercel Preview against the production Supabase project
  // unless the operator explicitly opts out via VITE_ALLOW_PROD_DB_ON_PREVIEW=true.
  const vercelEnv = (process.env.VERCEL_ENV || env.VERCEL_ENV || "").trim();
  const allowProdOnPreview =
    (process.env.VITE_ALLOW_PROD_DB_ON_PREVIEW || env.VITE_ALLOW_PROD_DB_ON_PREVIEW || "").trim() === "true";
  if (vercelEnv === "preview" && supabaseUrl && !allowProdOnPreview) {
    const host = supabaseUrl.replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
    if (host === "zclwdwelaoyzkmdrsygk.supabase.co") {
      throw new Error(
        "Refusing to build a Vercel Preview deployment against the production Supabase database. " +
          "Configure Preview VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY to point to a staging project " +
          "(node scripts/setup-staging-env.mjs), or set VITE_ALLOW_PROD_DB_ON_PREVIEW=true to override.",
      );
    }
  }
  const previewCsp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http://127.0.0.1:* http://localhost:*",
    "font-src 'self' data:",
    `connect-src ${buildConnectSources(supabaseUrl, true)}`,
    "manifest-src 'self'",
    "worker-src 'self'",
  ].join("; ");

  const productionMetaCsp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    "script-src 'self' https://connect.facebook.net https://www.googletagmanager.com https://analytics.tiktok.com https://sc-static.net",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${buildConnectSources(supabaseUrl)} https://www.facebook.com https://www.facebook.net https://www.google-analytics.com https://analytics.google.com https://www.googletagmanager.com https://analytics.tiktok.com https://tr.snapchat.com`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "upgrade-insecure-requests",
  ].join("; ");

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        // Fallback CSP for static hosts that cannot send custom response headers.
        // Skipped in dev and local builds where Vite's inline refresh script is used.
        name: "nefpixel-production-csp-meta",
        apply: "build",
        transformIndexHtml(html) {
          if (mode !== "production") return html;
          return html.replace(
            "</head>",
            `    <meta http-equiv="Content-Security-Policy" content="${productionMetaCsp}" />\n  </head>`,
          );
        },
      },
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
      },
    },
    server: {
      host: "0.0.0.0",
      allowedHosts: true,
      headers: {
        ...BASE_SECURITY_HEADERS,
        "Content-Security-Policy": DEV_CSP,
      },
    },
    preview: {
      host: "0.0.0.0",
      allowedHosts: true,
      headers: {
        ...BASE_SECURITY_HEADERS,
        "Content-Security-Policy": previewCsp,
      },
    },
    build: {
      sourcemap: false,
    },
  };
});
