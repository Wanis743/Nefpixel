import { Database, Terminal } from "lucide-react";

export default function SetupRequired() {
  return (
    <div className="sf-state-page">
      <div className="sf-state-card setup-card">
        <div className="logo" dir="ltr" aria-label="NEFPIXEL">
          <svg viewBox="0 0 46 36" aria-hidden="true">
            <path d="M0 34 10 2h9l10 16L34 2h11L35 34h-9L16 18l-5 16Z" />
            <path fill="white" d="M12 0h3l19 36h-3z" />
          </svg>
          NEFPIXEL
        </div>
        <span className="setup-icon" aria-hidden="true">
          <Database />
        </span>
        <h1>Connect the Supabase database</h1>
        <p>
          The storefront and operations system are ready. Add your hosted Supabase project
          credentials to <code>.env.local</code>, apply the migration and seed, then restart the dev
          server.
        </p>
        <pre>
          <code>{`VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_ANON_KEY`}</code>
        </pre>
        <div className="setup-steps">
          <div>
            <Terminal />
            <span>
              Apply <code>supabase/migrations/20261221000000_nefpixel_core.sql</code> and{" "}
              <code>supabase/seed.sql</code> in the Supabase SQL editor, or run{" "}
              <code>supabase db push</code>.
            </span>
          </div>
          <div>
            <Terminal />
            <span>
              Create a staff user and run <code>npm run setup:admin</code> with a service-role key, or
              use <code>npm run dev</code> to run the local PostgreSQL runtime.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
