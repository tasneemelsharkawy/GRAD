import { Link } from "../lib/router";
import { tr } from "../lib/i18n";

/** Shown for addresses that don't match any page. */
export default function ComingSoon() {
  return (
    <div className="coming-soon">
      <h1 className="display">{tr("Page not")}{" "}<span className="accent">{tr("found.")}</span></h1>
      <p className="lead">{tr("This page doesn't exist or has moved.")}</p>
      <Link className="button button--ghost" href="/">{tr("Back to home")}</Link>
    </div>
  );
}
