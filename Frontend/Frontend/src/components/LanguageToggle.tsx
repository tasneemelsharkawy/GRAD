import { useState } from "react";
import { setLang, useLang } from "../lib/i18n";
import type { Lang } from "../lib/i18n";
import { GlobeIcon } from "./TherapistIcons";

const NAMES: Record<Lang, string> = { en: "English", ar: "العربية" };

/** Switches between English and Arabic. It shows the language you would switch to, written in that language. */
export default function LanguageToggle() {
  const lang = useLang();
  const [failed, setFailed] = useState(false);
  const next: Lang = lang === "ar" ? "en" : "ar";
  return (
    <button type="button" className="lang-toggle" lang={next} aria-label={NAMES[next]} onClick={() => setLang(next).then(() => setFailed(false), () => setFailed(true))}
      title={failed ? (lang === "ar" ? "تعذّر تحميل هذه اللغة. تحقق من اتصالك وحاول مرة أخرى." : "Couldn't load this language. Check your connection and try again.") : undefined}>
      <GlobeIcon /><span className="lang-long">{NAMES[next]}</span><span className="lang-short" aria-hidden="true">{next === "ar" ? "ع" : "EN"}</span>
    </button>
  );
}

/** The two languages side by side, for the settings pages. */
export function LanguageChoice() {
  const lang = useLang();
  return (
    <div className="th-segmented" role="radiogroup" aria-label={lang === "ar" ? "اللغة" : "Language"}>
      {(Object.keys(NAMES) as Lang[]).map((l) => (
        <button key={l} type="button" role="radio" lang={l} aria-checked={lang === l} className={lang === l ? "is-active" : ""} onClick={() => void setLang(l).catch(() => {})}>{NAMES[l]}</button>
      ))}
    </div>
  );
}
