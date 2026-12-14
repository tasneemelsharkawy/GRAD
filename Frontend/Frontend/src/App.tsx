import { lazy, Suspense, useEffect } from "react";
import { usePath } from "./lib/router";
import logo from "./assets/icons/logo.svg";
import Background from "./components/Background";
import Nav from "./components/Nav";
import ComingSoon from "./pages/ComingSoon";
import Auth from "./pages/Auth";

// Screens that bring their own full-page layout (no public background or top navigation).
const AUTH_PATHS = new Set(["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/verify-email", "/email-verification", "/choose-role", "/patient-sign-up", "/therapist-sign-up", "/account-suspended"]);

// Split so each area (and Three.js on the public pages) is fetched only when opened.
const LearnMore = lazy(() => import("./pages/LearnMore"));
const Home = lazy(() => import("./pages/Home"));
const Support = lazy(() => import("./pages/Support"));
const Therapist = lazy(() => import("./pages/Therapist"));
const Patient = lazy(() => import("./pages/Patient"));
const Admin = lazy(() => import("./pages/Admin"));

const inArea = (path: string, area: string) => path === area || path.startsWith(`${area}/`);
const TITLES: [string, string][] = [["/learn-more", "Learn More"], ["/support", "Support"], ["/sign-in", "Sign In"], ["/sign-up", "Create Account"], ["/therapist", "Therapist"], ["/patient", "Patient"], ["/admin", "Admin"]];

export default function App() {
  const path = usePath().split("?")[0].replace(/\/+$/, "") || "/";
  const area = ["/therapist", "/patient", "/admin"].find((a) => inArea(path, a));
  const fullPage = Boolean(area) || AUTH_PATHS.has(path);

  useEffect(() => {
    const match = TITLES.find(([p]) => inArea(path, p));
    document.title = match ? `${match[1]} · MindWell` : path.includes("sign-up") || path === "/choose-role" ? "Complete Your Profile · MindWell" : "MindWell";
  }, [path]);

  const loading = (label: string) => <div className="page-loading" role="status">{label}</div>;

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      {!fullPage && <Background />}
      {!fullPage && <Nav />}
      <main id="main" tabIndex={-1}>
        {path === "/" ? (
          <Suspense fallback={loading("Loading MindWell…")}><Home /></Suspense>
        ) : path === "/learn-more" ? (
          <Suspense
            fallback={
              <div className="page-loading" role="status" aria-label="Loading MindWell">
                <img className="loader-mark" src={logo} width={50} height={42} alt="" />
                <span className="loader-word">MindWell</span>
              </div>
            }
          >
            <LearnMore />
          </Suspense>
        ) : path === "/support" || path === "/contact" ? (
          <Suspense fallback={loading("Loading…")}><Support /></Suspense>
        ) : area === "/therapist" ? (
          <Suspense fallback={loading("Loading your workspace…")}><Therapist /></Suspense>
        ) : area === "/patient" ? (
          <Suspense fallback={loading("Loading your dashboard…")}><Patient /></Suspense>
        ) : area === "/admin" ? (
          <Suspense fallback={loading("Loading…")}><Admin /></Suspense>
        ) : AUTH_PATHS.has(path) ? (
          <Auth />
        ) : (
          <ComingSoon />
        )}
      </main>
    </>
  );
}
