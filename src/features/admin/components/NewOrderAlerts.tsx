import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { fetchRecentOrderTick } from "../../../lib/adminApi";
import { formatMoney } from "../../../lib/format";
import { useToast } from "../../../components/Toast";
import { useAdminAuth } from "../AdminAuth";
import { adminLang, t } from "../i18n";

function playChime(): void {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(784, ctx.currentTime);
    osc.frequency.setValueAtTime(1046.5, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.38);
    window.setTimeout(() => void ctx.close(), 600);
  } catch {
    /* audio may be blocked before first interaction */
  }
}

/** Polls lightly for newly placed orders while the admin workspace is open and shows a live toast + sound. */
export function NewOrderAlerts() {
  const { profile } = useAdminAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const seenIdsRef = useRef<Set<string>>(new Set());
  const primedRef = useRef(false);

  useEffect(() => {
    if (!profile?.isActive) return;
    let cancelled = false;
    let timer = 0;

    async function poll() {
      if (cancelled || document.hidden) return;
      try {
        const recent = await fetchRecentOrderTick();
        if (cancelled || !recent.length) return;
        if (!primedRef.current) {
          primedRef.current = true;
          for (const r of recent) seenIdsRef.current.add(r.id);
          return;
        }
        const fresh = recent.filter((r) => !seenIdsRef.current.has(r.id));
        if (fresh.length) {
          for (const r of fresh) seenIdsRef.current.add(r.id);
          // Keep set bounded
          if (seenIdsRef.current.size > 500) {
            seenIdsRef.current = new Set(recent.map((r) => r.id));
          }
          playChime();
          const first = fresh[0];
          toast.push(
            fresh.length === 1
              ? t("New order {number} — {total}", { number: first.orderNumber, total: formatMoney(first.total, adminLang()) })
              : t("{n} new orders arrived", { n: fresh.length }),
          );
          void queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
          void queryClient.invalidateQueries({ queryKey: ["admin", "dashboard"] });
        }
      } catch {
        // Silent poll errors; retry on next tick.
      }
    }

    void poll();
    timer = window.setInterval(() => void poll(), 25_000);
    const onVis = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [profile?.id, profile?.isActive, queryClient, toast]);

  return null;
}
