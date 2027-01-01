import { useEffect } from "react";
import privacy from "../legal/privacy.json";
import terms from "../legal/terms.json";
import { LEGAL_IS_DRAFT, LEGAL_VERSION } from "../legal/version";
import { Link } from "../lib/router";
import { getLang, tr } from "../lib/i18n";
import "../styles/legal.css";

type Text = { title: string; intro: string; sections: { id: string; title: string; body: (string | string[])[] }[] };

/** Gaps that only the clinic or its lawyer can fill are written in square brackets. They stand out until they are filled. */
const withGaps = (text: string) => text.split(/(\[[^\]]+\])/).map((part, i) => (part.startsWith("[") ? <mark key={i}>{part}</mark> : part));

/** The terms and the privacy policy. Both languages are in src/legal, because a legal text isn't translated word by word. */
export default function Legal({ page }: { page: "privacy" | "terms" }) {
  const text = (page === "privacy" ? privacy : terms)[getLang()] as Text;
  // The page is lazy-loaded, so the browser can't jump to a section by itself.
  useEffect(() => { const id = window.location.hash.slice(1); if (id) document.getElementById(id)?.scrollIntoView({ behavior: "instant" }); }, []);
  return (
    <article className="legal">
      <header>
        <h1 className="display">{text.title}</h1>
        <p className="lead">{text.intro}</p>
        <p className="legal__version">{tr("Version")} <span dir="ltr">{LEGAL_VERSION}</span></p>
        {LEGAL_IS_DRAFT && <p className="legal__draft" role="note">{tr("This is a draft. No lawyer has checked it yet. Don't use MindScene with real patients or real data until that is done.")}</p>}
      </header>
      {text.sections.map((s) => (
        <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`}>
          <h2 id={`${s.id}-title`}>{s.title}</h2>
          {s.body.map((block, i) => (Array.isArray(block) ? <ul key={i}>{block.map((item) => <li key={item}>{withGaps(item)}</li>)}</ul> : <p key={i}>{withGaps(block)}</p>))}
        </section>
      ))}
      <footer>
        {page === "privacy" ? <Link href="/terms">{tr("Terms of Use")}</Link> : <Link href="/privacy">{tr("Privacy Policy")}</Link>}
        <Link href="/support">{tr("Support")}</Link>
      </footer>
    </article>
  );
}
