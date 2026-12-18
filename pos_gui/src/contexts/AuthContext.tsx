import { createContext, useContext, useState, useCallback, useEffect, ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { authApi, User, LoginResponse } from "@/api/auth";

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAdmin: boolean;
  /** True when this session came from the silent kiosk-login (see
   * AuthProvider) rather than a real username/password or PIN login -
   * there's nobody else to log out to, so the UI hides that option. */
  isKiosk: boolean;
  login: (username: string, password: string) => Promise<void>;
  loginWithPin: (userId: number, pin: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  token: null,
  isAdmin: false,
  isKiosk: false,
  login: async () => {},
  loginWithPin: async () => {},
  logout: async () => {},
});

function loadUser(): User | null {
  try {
    return JSON.parse(localStorage.getItem("pos-user") || "null");
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(loadUser);
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("pos-token"));
  // Nothing to check for a returning session that already has a token -
  // only a fresh/logged-out one needs the kiosk-login attempt below to
  // resolve first, so routes don't flash the login screen before it does.
  const [ready, setReady] = useState(() => !!localStorage.getItem("pos-token"));
  const [isKiosk, setIsKiosk] = useState(() => localStorage.getItem("pos-kiosk") === "1");
  const qc = useQueryClient();

  // Every cached query (pos preferences, pinned items, inventory, reports...)
  // was fetched for whichever identity was active when it ran. On any auth
  // transition - a different cashier logging in on the same shared terminal,
  // or logging out - none of that cached data is valid for the new identity,
  // so wipe the cache rather than risk one cashier briefly (or permanently,
  // if nothing else happens to invalidate that query key) seeing another's
  // settings.
  const applyAuthResult = useCallback((data: LoginResponse, kiosk = false) => {
    if (!data.success) throw new Error(data.message || "Login failed");
    localStorage.setItem("pos-token", data.token);
    localStorage.setItem("pos-user", JSON.stringify(data.user));
    if (kiosk) localStorage.setItem("pos-kiosk", "1");
    else localStorage.removeItem("pos-kiosk");
    qc.clear();
    setToken(data.token);
    setUser(data.user);
    setIsKiosk(kiosk);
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
    localStorage.removeItem("pos-kiosk");
    qc.clear();
    setToken(null);
    setUser(null);
    setIsKiosk(false);
  }, [qc]);

  // A truly single-user install (no multi_cashier license, no second
  // account) skips the login screen entirely - try a silent admin token
  // whenever there's no session; the real login/PIN screen takes over as
  // normal whenever this isn't offered (multi-user license, or a cashier
  // account exists). Keyed on `token`, not just run once on mount - a
  // session that already had a real login (from before this install
  // became single-user, or any other logout) must retry immediately
  // rather than wait for the next full page load.
  useEffect(() => {
    if (token) return;
    authApi.kioskLogin()
      .then((data) => { if (data.success) applyAuthResult(data, true); })
      .catch(() => {})
      .finally(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <AuthContext.Provider value={{ user, token, isAdmin: user?.role === "admin", isKiosk, login, loginWithPin, logout }}>
      {ready ? children : null}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
