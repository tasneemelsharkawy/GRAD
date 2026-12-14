import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api, ApiError } from "./api";
import type { SessionUser } from "./api";

type AuthState = { user: SessionUser | null; loading: boolean; refresh: () => Promise<SessionUser | null>; signOut: () => Promise<void> };
const AuthContext = createContext<AuthState | null>(null);

/** Restores the session from the httpOnly cookie on load (GET /api/auth/session). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      const { user: me } = await api<{ user: SessionUser | null }>("/auth/session");
      setUser(me);
      return me;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status === 401) setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  const signOut = useCallback(async () => {
    try { await api("/auth/logout", { method: "POST" }); } catch { /* the cookie is cleared server-side when reachable */ }
    setUser(null);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <AuthContext.Provider value={{ user, loading, refresh, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}

export const homeFor = (role?: string) => (role === "THERAPIST" ? "/therapist" : role === "PATIENT" ? "/patient" : role === "ADMIN" ? "/admin" : "/");
