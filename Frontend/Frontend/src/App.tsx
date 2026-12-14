import { lazy, Suspense, useEffect } from "react";
import { usePath } from "./lib/router";
import logo from "./assets/icons/logo.svg";
import Background from "./components/Background";
import Nav from "./components/Nav";
import ComingSoon from "./pages/ComingSoon";
import Auth from "./pages/Auth";

// Split so the Learn More page (and, through it, Three.js) is only fetched when opened.
const LearnMore = lazy(() => import("./pages/LearnMore"));
const Home = lazy(() => import("./pages/Home"));

export default function App() {
  const path = usePath().split("?")[0].replace(/\/+$/, "") || "/";

  useEffect(() => {
    document.title = path === "/learn-more" ? "Learn More · AERIA" : path === "/sign-in" ? "Sign In · AERIA" : path === "/sign-up" ? "Create Account · MindWell" : path.includes("sign-up") || path === "/choose-role" ? "Complete Your Profile · MindWell" : "MindWell";
  }, [path]);

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      {!(["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/verify-email", "/email-verification", "/verify-code", "/choose-role", "/patient-sign-up", "/therapist-sign-up", "/patient-sign-up-complete", "/therapist-verification-pending", "/therapist-verification-approved", "/therapist-verification-needs-attention"].includes(path)) && <Background />}
      {!["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/verify-email", "/email-verification", "/verify-code", "/choose-role", "/patient-sign-up", "/therapist-sign-up", "/patient-sign-up-complete", "/therapist-verification-pending", "/therapist-verification-approved", "/therapist-verification-needs-attention"].includes(path) && <Nav />}
      <main id="main" tabIndex={-1}>
        {path === "/" ? (
          <Suspense fallback={<div className="page-loading" role="status">Loading MindWell…</div>}><Home /></Suspense>
        ) : path === "/learn-more" ? (
          <Suspense
            fallback={
              <div className="page-loading" role="status" aria-label="Loading AERIA">
                <img className="loader-mark" src={logo} width={50} height={42} alt="" />
                <span className="loader-word">AERIA</span>
              </div>
            }
          >
            <LearnMore />
          </Suspense>
        ) : ["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/verify-email", "/email-verification", "/verify-code", "/choose-role", "/patient-sign-up", "/therapist-sign-up", "/patient-sign-up-complete", "/therapist-verification-pending", "/therapist-verification-approved", "/therapist-verification-needs-attention"].includes(path) ? (
          <Auth />
        ) : (
          <ComingSoon />
        )}
      </main>
    </>
  );
}
