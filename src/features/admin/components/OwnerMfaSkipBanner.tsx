import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { requireSupabase } from "../../../lib/supabase";
import { useAdminAuth } from "../AdminAuth";
import { t, adminLang } from "../i18n";

export default function OwnerMfaSkipBanner() {
  const { signOut } = useAdminAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ["admin", "owner-mfa-skip-status"],
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("get_owner_mfa_skip");
      if (error || !data) return null;
      const d = new Date(String(data));
      return Number.isFinite(d.getTime()) && d.getTime() > Date.now() ? d.toISOString() : null;
    },
    refetchInterval: 60_000,
  });

  if (!query.data) return null;

  const formatted = new Date(query.data).toLocaleTimeString(adminLang() === "ar" ? "ar-DZ" : adminLang() === "en" ? "en-GB" : "fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
  });

  async function endSkip() {
    if (busy) return;
    if (!window.confirm(t("End the temporary 2FA bypass now? You will be signed out and need 2FA for future logins."))) return;
    setBusy(true);
    try {
      await requireSupabase().rpc("set_owner_mfa_skip", { p_hours: 0 });
    } catch {
      /* sign out regardless so AAL1 session cannot continue */
    } finally {
      void qc.invalidateQueries({ queryKey: ["admin", "owner-mfa-skip-status"] });
      await signOut();
      navigate("/admin/login");
    }
  }

  return (
    <div
      className="row wrap adm-mfa-skip-banner"
      role="status"
      style={{
        justifyContent: "space-between",
        gap: 10,
        padding: "10px 14px",
        marginBottom: 16,
        borderRadius: 10,
        border: "1px solid rgba(217, 119, 6, 0.45)",
        background: "rgba(217, 119, 6, 0.12)",
      }}
    >
      <span className="row" style={{ gap: 8, fontSize: 13 }}>
        <ShieldAlert size={16} />
        <span>{t("Temporary 2FA skip is active on your owner session until {time}.", { time: formatted })}</span>
      </span>
      <button type="button" className="adm-btn ghost sm" disabled={busy} onClick={() => void endSkip()}>
        {busy ? "…" : t("End 2FA skip & sign out")}
      </button>
    </div>
  );
}
