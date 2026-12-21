import { createContext, useContext, useState, useCallback, useEffect, ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { authApi, User, LoginResponse } from "@/api/auth";

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAdmin: boolean;
  login: (username: string, password: string) => Promise<void>;
  loginWithPin: (userId: number, pin: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  token: null,
  isAdmin: false,
  login: async () => {},
  loginWithPin: async () => {},
  logout: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  // Every fresh load of the app starts logged out, even on a terminal
  // that still has a previous cashier's token sitting in localStorage -
  // a shared/multi-cashier POS must always show the login screen on
  // startup rather than silently resuming whoever used it last. The one
  // exception is a genuine single-cashier install, which the kioskLogin
  // attempt below re-establishes on its own, immediately, every time.
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const qc = useQueryClient();

  // Every cached query (pos preferences, pinned items, inventory, reports...)
  // was fetched for whichever identity was active when it ran. On any auth
  // transition - a different cashier logging in on the same shared terminal,
  // or logging out - none of that cached data is valid for the new identity,
  // so wipe the cache rather than risk one cashier briefly (or permanently,
  // if nothing else happens to invalidate that query key) seeing another's
  // settings.
  const applyAuthResult = useCallback((data: LoginResponse) => {
    if (!data.success) throw new Error(data.message || "Login failed");
    localStorage.setItem("pos-token", data.token);
    localStorage.setItem("pos-user", JSON.stringify(data.user));
    qc.clear();
    setToken(data.token);
    setUser(data.user);
  }, [qc]);

  const login = useCallback(async (username: string, password: string) => {
    applyAuthResult(await authApi.login(username, password));
  }, [applyAuthResult]);

  const loginWithPin = useCallback(async (userId: number, pin: string) => {
    applyAuthResult(await authApi.pinLogin(userId, pin));
  }, [applyAuthResult]);

  const logout = useCallback(async () => {
    try { await authApi.logout(); } catch {}
    localStorage.removeItem("pos-token");
    localStorage.removeItem("pos-user");
    qc.clear();
    setToken(null);
    setUser(null);
  }, [qc]);

  // A truly single-user install (no multi_cashier license, no second
  // account) skips the login screen entirely - try a silent admin token
  // whenever there's no session; the real login/PIN screen takes over as
  // normal whenever this isn't offered (multi-user license, or a cashier
  // account exists). Keyed on `token`, not just run once on mount - a
  // session that already had a real login (from before this install
  // became single-user, or any other logout) must retry immediately
  // rather than wait for the next full page load. Whether the UI then
  // shows the account menu/Корисници is decided live from the license's
  // own multi_cashier flag (see Layout.tsx/useFeatures), not from how this
  // particular session got its token - so upgrading the license shows
  // them again immediately, with no re-login needed.
  useEffect(() => {
    if (token) return;
    // Nothing in React state claims a session, so a stale token left over
    // in localStorage (e.g. from before a reload) must never reach the
    // request interceptor either - otherwise a background request could
    // still succeed as the previous cashier while the UI shows no one
    // logged in.
    localStorage.removeItem("pos-token");
    localStorage.removeItem("pos-user");
    authApi.kioskLogin()
      .then((data) => { if (data.success) applyAuthResult(data); })
      .catch(() => {})
      .finally(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <AuthContext.Provider value={{ user, token, isAdmin: user?.role === "admin", login, loginWithPin, logout }}>
      {ready ? children : null}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
