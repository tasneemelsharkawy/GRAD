import { Link } from "../lib/router";

/** Shown for addresses that don't match any page. */
export default function ComingSoon() {
  return (
    <div className="coming-soon">
      <h1 className="display">Page not <span className="accent">found.</span></h1>
      <p className="lead">This page doesn't exist or has moved.</p>
      <Link className="button button--ghost" href="/">Back to home</Link>
    </div>
  );
}
