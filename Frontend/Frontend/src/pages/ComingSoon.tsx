import { Link } from "../lib/router";

/** Placeholder for screens that exist in Figma but are not built yet (sign in, sign up). */
export default function ComingSoon() {
  return (
    <div className="coming-soon">
      <h1 className="display">Coming <span className="accent">soon.</span></h1>
      <p className="lead">This screen is designed but not built yet.</p>
      <Link className="button button--ghost" href="/">Back to home</Link>
    </div>
  );
}
