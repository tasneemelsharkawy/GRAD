/** Device checks. Deliberately free of Three.js so weak devices never download it. */
export type Tier = "high" | "medium" | "low" | "static";

export type Quality = {
  maxDpr: number;
  fps: number;
  petalSegments: [across: number, along: number];
  floating: number;
  sparkles: number;
  pointer: boolean;
};

export const QUALITY: Record<Exclude<Tier, "static">, Quality> = {
  high: { maxDpr: 1.0, fps: 24, petalSegments: [6, 9], floating: 8, sparkles: 16, pointer: true },
  medium: { maxDpr: 0.9, fps: 22, petalSegments: [5, 8], floating: 6, sparkles: 12, pointer: true },
  low: { maxDpr: 0.75, fps: 18, petalSegments: [4, 6], floating: 4, sparkles: 8, pointer: false },
};

/** Any WebGL context at all. Software rendering counts: weaker machines get fewer petals, not no flower. */
function hasWebGL() {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

/** ?quality=high|medium|low|static forces a tier (and skips the slow-device fallback), for testing. */
export function forcedTier(): Tier | null {
  const value = new URLSearchParams(window.location.search).get("quality");
  return value === "high" || value === "medium" || value === "low" || value === "static" ? value : null;
}

export function detectTier(): Tier {
  const forced = forcedTier();
  if (forced) return forced;
  // Only a browser with no WebGL at all shows no flower. Everything else gets the 3D.
  if (!hasWebGL()) return "static";

  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  // Weaker signals lower the detail (and the frame rate) rather than hiding the flower.
  const weak =
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    Boolean(nav.connection?.saveData) ||
    (nav.deviceMemory ?? 8) <= 2 ||
    (nav.hardwareConcurrency ?? 8) <= 2;
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const shortSide = Math.min(window.screen.width, window.screen.height);
  if (weak || window.innerWidth < 768 || (touch && shortSide < 600)) return "low";
  if (touch || window.innerWidth < 1200) return "medium";
  return "high";
}
