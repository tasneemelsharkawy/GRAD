import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { detectTier, type Tier } from "./quality";
import "../styles/stage.css";

// Three.js + React Three Fiber live in this chunk only.
const LotusStage = lazy(() => import("./LotusStage"));

class Boundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Wraps page content and adds the 3D lotus behind it, or a static image when 3D is not appropriate.
 * "page" places the lotus per section (Learn More); "hero" places it in one `[data-lotus-slot]` (landing).
 */
export default function Experience({ children, variant = "page" }: { children: ReactNode; variant?: "page" | "hero" }) {
  const journey = useRef<HTMLDivElement>(null);
  const [tier, setTier] = useState<Tier | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Let the text paint first; only then decide on (and download) 3D.
    const decide = () => setTier(detectTier());
    const idle = window.requestIdleCallback?.(decide, { timeout: 800 });
    const timer = idle === undefined ? window.setTimeout(decide, 200) : undefined;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    motion.addEventListener("change", decide);
    return () => {
      if (idle !== undefined) window.cancelIdleCallback(idle);
      window.clearTimeout(timer);
      motion.removeEventListener("change", decide);
    };
  }, []);

  const fail = useCallback(() => setFailed(true), []);
  const onReady = useCallback(() => setReady(true), []);

  const use3d = tier !== null && tier !== "static" && !failed;
  const mode = failed || tier === "static" ? "static" : ready ? "3d" : "loading";

  return (
    <div ref={journey} className={variant === "hero" ? "journey journey--hero" : "journey"} data-mode={mode} data-tier={tier ?? undefined}>
      {use3d && (
        <div className={`stage${ready ? " is-ready" : ""}`} aria-hidden="true">
          <Boundary onError={fail}>
            <Suspense fallback={null}>
              <LotusStage tier={tier} journey={journey} onReady={onReady} onFail={fail} />
            </Suspense>
          </Boundary>
        </div>
      )}
      {children}
    </div>
  );
}
