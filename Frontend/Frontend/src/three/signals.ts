/**
 * Tiny channel from the UI to the 3D scene. It is a plain mutable value read inside
 * the render loop, so hovering cards never re-renders React. No Three.js imports here.
 */
export const signals = { pulse: 0 };

export function pulseLotus(strength: number) {
  signals.pulse = Math.max(signals.pulse, strength);
}
