/**
 * Everything the VR application may report. The names are shared with Unity: after a change run
 * `npm run contract:write`. tests/contract.test.ts and Unity's TelemetryContractTests fail when the two sides differ.
 */
export const TELEMETRY_TYPES = [
  "scene.loaded", "scene.started", "scene.paused", "scene.resumed", "scene.stopped", "patient.stop_requested", "parameter.applied", "error",
  // The headset went to its calm state because the server told it to (emergency stop, withdrawn consent, revoked key).
  "safe_state.entered",
  // Exposure monitoring (research brief 6.4-6.8): distress ratings, stage changes, time in stage, comfort and consent.
  "suds.reported", "stage.changed", "stage.summary", "cybersickness.reported", "patient.interaction", "briefing.completed", "consent.confirmed",
] as const;
