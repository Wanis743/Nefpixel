import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

type Tone = "success" | "error" | "info";
interface ToastItem {
  id: number;
  message: string;
  tone: Tone;
}

// Screen-reader labels follow the active document language, which both the
// storefront and the operations workspace keep in sync on <html lang>.
const ARIA_COPY: Record<string, { region: string; dismiss: string }> = {
  en: { region: "Notifications", dismiss: "Dismiss notification" },
  fr: { region: "Notifications", dismiss: "Fermer la notification" },
  ar: { region: "الإشعارات", dismiss: "إغلاق الإشعار" },
};
function ariaCopy() {
  const lang = typeof document !== "undefined" ? document.documentElement.lang : "en";
  return ARIA_COPY[lang] ?? ARIA_COPY.en;
}

const ToastContext = createContext<{ push: (message: string, tone?: Tone) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const remove = useCallback((id: number) => {
    setItems((list) => list.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (message: string, tone: Tone = "success") => {
      const id = nextId.current++;
      setItems((list) => [...list.slice(-3), { id, message, tone }]);
      window.setTimeout(() => remove(id), 4200);
    },
    [remove],
  );

  const value = useMemo(() => ({ push }), [push]);
  const aria = ariaCopy();

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" role="region" aria-live="polite" aria-label={aria.region}>
        {items.map((item) => {
          const Icon = item.tone === "success" ? CheckCircle2 : item.tone === "error" ? AlertCircle : Info;
          return (
            <div key={item.id} className={`toast toast-${item.tone}`} role="status">
              <Icon />
              <span>{item.message}</span>
              <button type="button" aria-label={aria.dismiss} onClick={() => remove(item.id)}>
                <X />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider");
  return context;
}
