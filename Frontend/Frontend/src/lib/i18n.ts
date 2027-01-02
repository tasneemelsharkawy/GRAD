import { useSyncExternalStore } from "react";

/*
 * Languages. English text is the key: tr("Save plan") returns the text itself in English and looks it up in
 * src/locales/ar.json in Arabic. Placeholders are {0}, {1}… with a list of values, or {name} with an object.
 * `npm run check:i18n` lists text that has no Arabic translation.
 *
 * App subscribes to the language, so a switch redraws the page in place: nothing is unmounted, and forms, filters
 * and the current page keep their state. Text in module-level constants must therefore be translated where it is shown.
 */
export type Lang = "en" | "ar";
type Value = string | number | null | undefined;
export type Params = Value[] | Record<string, Value>;
/** A text from the API: an English template and its values. */
export type ApiText = { text: string; params?: Record<string, string | number> };

const STORAGE_KEY = "mindwell-lang"; // also read by the small script in index.html
let lang: Lang = "en";
let arabic: Record<string, string> | null = null;
const listeners = new Set<() => void>();

export const getLang = () => lang;
export const useLang = () => useSyncExternalStore((callback) => { listeners.add(callback); return () => { listeners.delete(callback); }; }, getLang);

async function load(next: Lang) {
  if (next === "ar" && !arabic) {
    // The dictionary and the Arabic typeface are fetched only by people who read Arabic.
    const [dictionary] = await Promise.all([import("../locales/ar.json"), import("@fontsource-variable/cairo/wght.css")]);
    arabic = dictionary.default as Record<string, string>;
  }
  lang = next;
  document.documentElement.lang = next;
  document.documentElement.dir = next === "ar" ? "rtl" : "ltr";
}
/** Before the first render: the language chosen on an earlier visit. */
export async function startLanguage() {
  try { if (localStorage.getItem(STORAGE_KEY) === "ar") await load("ar"); } catch { await load("en"); }
}
export async function setLang(next: Lang) {
  if (next === lang) return;
  await load(next);
  try { localStorage.setItem(STORAGE_KEY, next); } catch { /* storage unavailable: the choice lasts for this visit */ }
  listeners.forEach((listener) => listener());
  requestAnimationFrame(() => window.dispatchEvent(new Event("resize"))); // the 3D lotus and the charts measure their place again
}

/** Keeps a name, number or "7 → 4" readable inside Arabic text, whichever direction it is written in. */
const isolate = (value: string | number) => `${/^[\d\s.,:+\-−→/%]+$/.test(String(value)) ? "\u2066" : "\u2068"}${value}\u2069`;
const fill = (template: string, params: Params | undefined) =>
  params ? template.replace(/\{(\w+)\}/g, (all, key: string) => { const value = (params as Record<string, Value>)[key]; return value == null ? "" : lang === "ar" ? isolate(value) : String(value); }) : template;

export function tr(text: string, params?: Params): string {
  return fill((lang === "ar" && arabic?.[text]) || text, params);
}
export const trText = (value: ApiText) => tr(value.text, value.params);

/** Before → after, always read from left to right. */
export const fromTo = (before: string | number, after: string | number) => (lang === "ar" ? `\u2066${isolate(before)} → ${isolate(after)}\u2069` : `${before} → ${after}`);

/* ---------- messages from the server ---------- */

// Messages with values in them. Each one is a key in the dictionary, like all other text.
const SERVER_TEMPLATES = [
  "Level {0} is not open for this patient yet. Meet the criteria or record a reason to override them.",
  "You can't {0} a session that is {1}.", "Add your {0} before submitting.", "{0} not found",
  "{0} must be a number.", "{0} must be between {1} and {2}.", "{0} must change in steps of {1}.", "{0} must be on or off.", "{0} must be one of: {1}.", "\"{0}\" is not a setting of this scene.",
].map((template) => ({ template, pattern: new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\d\}/g, "(.+?)")}$`) }));
const BY_STATUS: Record<number, string> = {
  400: "Some of the information isn't valid. Check the form and try again.", 401: "Sign in to continue", 403: "You do not have permission to access this resource",
  404: "This wasn't found, or you don't have access to it.", 409: "This can't be done right now. Reload the page and try again.", 429: "Too many attempts. Please wait a few minutes and try again.",
};
export function trServer(message: string, status = 0): string {
  if (lang === "en" || !arabic) return message;
  const exact = arabic[message] ?? arabic[message.replace(/\.$/, "")] ?? arabic[`${message}.`];
  if (exact) return exact;
  for (const { template, pattern } of SERVER_TEMPLATES) {
    const match = message.match(pattern);
    if (match) return tr(template, match.slice(1).map((value) => value.split(", ").map((part) => tr(part)).join("، ")));
  }
  return tr(BY_STATUS[status] ?? "Something went wrong. Please try again.");
}

/* ---------- dates and numbers ---------- */

/** Arabic month and day names with 0-9 digits, so numbers match those in the VR application and in reports. */
export const locale = () => (lang === "ar" ? "ar-EG-u-nu-latn" : typeof navigator !== "undefined" && navigator.language.startsWith("en") ? navigator.language : "en-GB");
export function formatSeconds(total: number) {
  const minutes = Math.floor(total / 60), seconds = Math.round(total % 60);
  return minutes > 0 ? tr("{0} min {1} s", [minutes, seconds]) : tr("{0} s", [seconds]);
}
