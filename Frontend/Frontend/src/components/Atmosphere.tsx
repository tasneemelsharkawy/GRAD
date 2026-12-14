import { useEffect, useState } from "react";
import type { CSSProperties } from "react";

/** Decorative motion is capped by viewport size and reported device capability. */
export function FlowerPetals() {
  const [count, setCount] = useState(12);
  useEffect(() => {
    const updateCount = () => {
      const width = window.innerWidth;
      const cores = navigator.hardwareConcurrency || 4;
      const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 4;
      const lowEnd = cores <= 4 || memory <= 4;
      const compact = width < 600;
      setCount(lowEnd ? (compact ? 6 : 9) : compact ? 10 : width < 1100 ? 16 : 24);
    };
    updateCount();
    window.addEventListener("resize", updateCount, { passive: true });
    return () => window.removeEventListener("resize", updateCount);
  }, []);

  return (
    <div className="flower-petals" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => {
        const n = index + 1;
        const style = {
          "--petal-left": `${(n * 37 + 11) % 100}%`,
          "--petal-delay": `${-((n * 2.7) % 19)}s`,
          "--petal-duration": `${15 + ((n * 7) % 12)}s`,
          "--petal-drift": `${((n * 29) % 120) - 60}px`,
          "--petal-size": `${7 + ((n * 3) % 7)}px`,
          "--petal-rotate": `${(n * 47) % 360}deg`,
        } as CSSProperties;
        return <i key={n} className="flower-petal" style={style} />;
      })}
    </div>
  );
}

/**
 * Three repeated CSS star layers drift at different speeds (parallax); no per-star JS loop.
 * Each layer is a GPU texture about twice the viewport width, so on constrained devices
 * (both 4 or fewer cores and 4 GB or less memory) the far layer is dropped. It moves the
 * slowest and is the least visible, so the scene keeps its depth with two layers.
 */
export function AuthStars() {
  const [lite, setLite] = useState(false);
  useEffect(() => {
    const cores = navigator.hardwareConcurrency || 8;
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 8;
    setLite(cores <= 4 && memory <= 4);
  }, []);
  return (
    <div className="auth-stars" aria-hidden="true">
      {!lite && <i className="auth-star-layer auth-star-layer--far" />}
      <i className="auth-star-layer auth-star-layer--mid" />
      <i className="auth-star-layer auth-star-layer--near" />
    </div>
  );
}
