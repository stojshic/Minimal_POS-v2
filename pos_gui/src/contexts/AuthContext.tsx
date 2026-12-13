import { createContext, useContext, useState, useCallback, ReactNode } from "react";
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

  return (
    <AuthContext.Provider value={{ user, token, isAdmin: user?.role === "admin", login, loginWithPin, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
