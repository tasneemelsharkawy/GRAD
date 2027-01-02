import { useCallback, useEffect, useRef, useState } from "react";
import { getLang, locale, tr, trServer } from "./i18n";

// In development the Vite dev server proxies /api to the backend (see vite.config.ts).
// Set VITE_API_BASE_URL only when the API is served from another origin.
export const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: unknown) {
    super(message);
  }
}

/** Calls the MindScene API. The session travels in an httpOnly cookie; nothing is kept in browser storage. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api<T = unknown>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api${path}`, {
      method: options.method ?? (options.body !== undefined ? "POST" : "GET"),
      credentials: "include",
      headers: { "Accept-Language": getLang(), ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError(0, tr("Can't reach the server. Check your connection and try again."), "NETWORK_ERROR");
  }
  let data: any = {};
  try { data = await response.json(); } catch (error) {
    // A request cancelled while its body was being read must not look like an empty success.
    if (options.signal?.aborted || (error as Error).name === "AbortError") throw error;
  }
  if (!response.ok) {
    const detail = Array.isArray(data.errors) ? data.errors.find((e: { message?: string }) => e.message)?.message : undefined;
    throw new ApiError(response.status, trServer(detail || data.message || "Something went wrong. Please try again.", response.status), data.code, data.errors);
  }
  return data as T;
}

export const errorMessage = (error: unknown, fallback = tr("Something went wrong. Please try again.")) =>
  error instanceof Error && error.message ? error.message : fallback;

/** Loads data for a page. Pass null to skip. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const controller = useRef<AbortController | null>(null);
  const load = useCallback(async (quiet = false) => {
    if (!path) return;
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    if (!quiet) setLoading(true);
    try {
      const result = await api<T>(path, { signal: ctrl.signal });
      // Ignore responses that a newer request has replaced.
      if (controller.current !== ctrl) return;
      setData(result); setError(null);
    } catch (err) {
      if ((err as Error).name === "AbortError" || controller.current !== ctrl) return;
      setError(err instanceof ApiError ? err : new ApiError(0, errorMessage(err)));
    } finally {
      if (controller.current === ctrl) { controller.current = null; setLoading(false); }
    }
  }, [path]);
  useEffect(() => { void load(); return () => controller.current?.abort(); }, [load]);
  // Always the same functions, so that an effect may depend on them without starting over at every answer.
  const reload = useCallback(() => load(true), [load]);
  const replace = useCallback((value: T | null) => {
    setData(value);
    // An answer that is still on its way may be older than this value and must not overwrite it: ask again.
    if (controller.current) void load(true);
  }, [load]);
  return { data, error, loading, reload, setData: replace };
}

/* ---------- shared types ---------- */

export type Role = "ADMIN" | "THERAPIST" | "PATIENT";
export type SessionUser = {
  id: string; email: string; firstName: string; lastName: string; phone: string | null; role: Role; accountStatus: string;
  therapistVerificationStatus?: "INCOMPLETE" | "PENDING_REVIEW" | "APPROVED" | "REJECTED"; professionalTitle?: string | null; patientCode?: string;
  /** Hasn't agreed to the current terms and privacy policy yet. */
  consentNeeded: boolean;
  /** Therapists and administrators only. */
  twoFactor?: { enabled: boolean; required: boolean };
};
/** `object`: an action on a thing in the scene. It is asked for in words, so it isn't listed among the settings. */
export type ParameterDefinition = { object?: true; harder?: (boolean | string)[] } & (
  | { key: string; label: string; description: string; type: "number"; min: number; max: number; step: number; unit?: string; default: number }
  | { key: string; label: string; description: string; type: "boolean"; default: boolean }
  | { key: string; label: string; description: string; type: "enum"; options: { value: string; label: string }[]; default: string }
);
export type SceneConfig = Record<string, number | boolean | string>;
export type Scene = { id: string; slug: string; name: string; category: string; summary: string; description: string; therapeuticPurpose: string; headsetAvailable: boolean; parameters: ParameterDefinition[] };
export type Observation = "CALM" | "COPING" | "AVOIDANT" | "OVERWHELMED";
export type FeedbackPace = "SLOWER" | "SAME" | "FASTER";
export type VrStatus = "NOT_CONNECTED" | "WAITING" | "CONNECTED" | "DISCONNECTED";
export type SessionStatus = "SCHEDULED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
export type TherapySession = {
  id: string; status: SessionStatus; scheduledAt: string; plannedMinutes: number; startedAt: string | null; endedAt: string | null;
  cancelledAt: string | null; cancelReason: string | null; endReason?: "KILL_SWITCH" | "CONSENT_WITHDRAWN" | "ACCESS_ENDED" | null;
  scene: { id: string; slug: string; name: string; category: string } | null;
  therapist: { id: string; name: string; professionalTitle: string | null };
  feedback?: { pace: FeedbackPace; note: string | null; at: string } | null;
  // Therapist view only
  observation?: Observation | null; authorizedLevel?: number | null; hasResults?: boolean; needsReview?: boolean;
  patient?: { id: string; name: string; patientCode: string | null };
  goal?: string | null; sceneConfig?: SceneConfig | null; sceneParameters?: ParameterDefinition[];
  checklist?: { consent: boolean; healthScreening: boolean; stopSignal: boolean };
  anxietyBefore?: number | null; anxietyPeak?: number | null; anxietyAfter?: number | null; notes?: string | null;
  nextStep?: "REPEAT" | "RAISE" | "LOWER" | "OTHER" | null; summaryShared?: boolean; realWaterTest?: string | null; durationMinutes?: number | null;
  vr?: { status: VrStatus; pairingExpiresAt: string | null; connectedAt: string | null; lastSeenAt: string | null; deviceName: string | null; clientState: string | null; therapistConnected?: boolean; streamAvailable: boolean };
  // Patient view only
  summary?: { durationMinutes: number | null; anxietyBefore: number | null; anxietyAfter: number | null; anxietyPeak: number | null } | null;
};
export type NotificationItem = { id: string; type: string; title: string; body: string; params?: Record<string, string> | null; link: string | null; readAt: string | null; createdAt: string };

/* ---------- formatting ---------- */

export const formatDateTime = (iso: string) => new Date(iso).toLocaleString(locale(), { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });
export const formatTime = (iso: string) => new Date(iso).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });
export function timeAgo(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return tr("Just now");
  if (minutes < 60) return tr("{0} min ago", [minutes]);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return tr("{0} h ago", [hours]);
  const days = Math.round(hours / 24);
  return days === 1 ? tr("Yesterday") : tr("{0} days ago", [days]);
}
