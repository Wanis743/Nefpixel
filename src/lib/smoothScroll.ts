import { useEffect } from "react";
import Lenis from "lenis";

let activeLenis: Lenis | null = null;

/** Current Lenis instance (null when reduced motion is requested or on the server). */
export function getLenis(): Lenis | null {
  return activeLenis;
}

/**
 * Enables inertial smooth scrolling for the whole document (storefront and admin).
 * Native scrolling is kept for nested containers (dialogs, sidebar, tables) and
 * the feature is disabled entirely when the visitor prefers reduced motion.
 */
export function useSmoothScroll(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const lenis = new Lenis({
      autoRaf: true,
      anchors: true,
      autoToggle: true,
      allowNestedScroll: true,
      respectReducedMotion: true,
      smoothWheel: true,
      smoothKeyboard: true,
      duration: 1.05,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      wheelMultiplier: 1,
      touchMultiplier: 1.4,
    });
    activeLenis = lenis;
    // Expose for debugging and let scroll listeners know the engine is active.
    document.documentElement.classList.add("has-smooth-scroll");

    return () => {
      lenis.destroy();
      if (activeLenis === lenis) activeLenis = null;
      document.documentElement.classList.remove("has-smooth-scroll");
    };
  }, []);
}
