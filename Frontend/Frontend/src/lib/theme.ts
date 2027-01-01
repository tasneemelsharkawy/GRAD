import { useSyncExternalStore } from "react";

/** Colour themes. Dark is the original MindScene design and the default; light is the matching daytime version. */
export type Theme = "dark" | "light";
const STORAGE_KEY = "mindwell-theme";
const THEME_COLOR: Record<Theme, string> = { dark: "#0b0730", light: "#f7f5fa" };

type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void) => unknown };

export const getTheme = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
  window.dispatchEvent(new Event("mw:theme"));
}

export function setTheme(theme: Theme) {
  if (getTheme() === theme) return;
  try { localStorage.setItem(STORAGE_KEY, theme); } catch { /* storage unavailable: the choice lasts for this visit */ }
  const root = document.documentElement;
  const doc = document as ViewTransitionDocument;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return apply(theme);
  // Best case: the browser cross-fades a snapshot of the whole page (Chrome, Edge, Safari 18+).
  if (doc.startViewTransition) {
    root.classList.add("theme-crossfade");
    const transition = doc.startViewTransition(() => apply(theme)) as { finished?: Promise<unknown> };
    void transition.finished?.finally(() => root.classList.remove("theme-crossfade"));
    return;
  }
  // Fallback (e.g. Firefox): fade every colour for a moment, then remove the transition so normal interactions stay snappy.
  root.classList.add("theme-transition");
  apply(theme);
  window.setTimeout(() => root.classList.remove("theme-transition"), 600);
}

const subscribe = (callback: () => void) => {
  window.addEventListener("mw:theme", callback);
  return () => window.removeEventListener("mw:theme", callback);
};

export const useTheme = () => useSyncExternalStore(subscribe, getTheme, () => "dark" as Theme);
