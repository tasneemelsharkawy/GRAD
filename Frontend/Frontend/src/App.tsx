import { lazy, Suspense, useEffect } from "react";
import { usePath } from "./lib/router";
import logo from "./assets/icons/logo.svg";
import Background from "./components/Background";
import Nav from "./components/Nav";
import ComingSoon from "./pages/ComingSoon";
import Auth from "./pages/Auth";
import { tr, useLang } from "./lib/i18n";

// Screens that bring their own full-page layout (no public background or top navigation).
const AUTH_PATHS = new Set(["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/verify-email", "/email-verification", "/choose-role", "/patient-sign-up", "/therapist-sign-up", "/account-suspended"]);

// Split so each area (and Three.js on the public pages) is fetched only when opened.
const LearnMore = lazy(() => import("./pages/LearnMore"));
const Home = lazy(() => import("./pages/Home"));
const Support = lazy(() => import("./pages/Support"));
const Legal = lazy(() => import("./pages/Legal"));
const Therapist = lazy(() => import("./pages/Therapist"));
const Patient = lazy(() => import("./pages/Patient"));
const Admin = lazy(() => import("./pages/Admin"));

const inArea = (path: string, area: string) => path === area || path.startsWith(`${area}/`);
const TITLES: [string, string][] = [["/learn-more", "Learn More"], ["/support", "Support"], ["/privacy", "Privacy Policy"], ["/terms", "Terms of Use"], ["/sign-in", "Sign In"], ["/sign-up", "Create Account"], ["/therapist", "Therapist"], ["/patient", "Patient"], ["/admin", "Admin"]];

export default function App() {
  const lang = useLang(); // redraws every page below when the language changes
  const path = usePath().split("?")[0].replace(/\/+$/, "") || "/";
  const area = ["/therapist", "/patient", "/admin"].find((a) => inArea(path, a));
  const fullPage = Boolean(area) || AUTH_PATHS.has(path);

  useEffect(() => {
    const match = TITLES.find(([p]) => inArea(path, p));
    document.title = match ? `${tr(match[1])} · MindScene` : path.includes("sign-up") || path === "/choose-role" ? `${tr("Complete Your Profile")} · MindScene` : "MindScene";
  }, [path, lang]);

  const loading = (label: string) => <div className="page-loading" role="status">{label}</div>;

  return (
    <>
      <a className="skip-link" href="#main">{tr("Skip to content")}</a>
      {!fullPage && <Background />}
      {!fullPage && <Nav />}
      <main id="main" tabIndex={-1}>
        {path === "/" ? (
          <Suspense fallback={loading(tr("Loading MindScene…"))}><Home /></Suspense>
        ) : path === "/learn-more" ? (
          <Suspense
            fallback={
              <div className="page-loading" role="status" aria-label={tr("Loading MindScene")}>
                <img className="loader-mark" src={logo} width={50} height={42} alt="" />
                <span className="loader-word">MindScene</span>
              </div>
            }
          >
            <LearnMore />
          </Suspense>
        ) : path === "/support" || path === "/contact" ? (
          <Suspense fallback={loading(tr("Loading…"))}><Support /></Suspense>
        ) : path === "/privacy" || path === "/terms" ? (
          <Suspense fallback={loading(tr("Loading…"))}><Legal page={path === "/privacy" ? "privacy" : "terms"} /></Suspense>
        ) : area === "/therapist" ? (
          <Suspense fallback={loading(tr("Loading your workspace…"))}><Therapist /></Suspense>
        ) : area === "/patient" ? (
          <Suspense fallback={loading(tr("Loading your dashboard…"))}><Patient /></Suspense>
        ) : area === "/admin" ? (
          <Suspense fallback={loading(tr("Loading…"))}><Admin /></Suspense>
        ) : AUTH_PATHS.has(path) ? (
          <Auth />
        ) : (
          <ComingSoon />
        )}
      </main>
    </>
  );
}
