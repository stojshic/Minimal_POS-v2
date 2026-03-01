import { createContext, useContext, useState, useCallback, ReactNode } from "react";
import { authApi, User } from "@/api/auth";

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAdmin: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  token: null,
  isAdmin: false,
  login: async () => {},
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

  const login = useCallback(async (username: string, password: string) => {
    const data = await authApi.login(username, password);
    if (!data.success) throw new Error(data.message || "Login failed");
    localStorage.setItem("pos-token", data.token);
    localStorage.setItem("pos-user", JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  }, []);

  const logout = useCallback(async () => {
    try { await authApi.logout(); } catch {}
    localStorage.removeItem("pos-token");
    localStorage.removeItem("pos-user");
    setToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, isAdmin: user?.role === "admin", login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
