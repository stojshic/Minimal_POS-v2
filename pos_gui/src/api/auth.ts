import api from "./api";

export interface User {
  id: number;
  username: string;
  role: string;
  full_name: string;
}

export interface LoginResponse {
  success: boolean;
  token: string;
  user: User;
  message: string;
}

export const authApi = {
  login: (username: string, password: string): Promise<LoginResponse> =>
    api.post("/auth/login", { username, password }).then((r) => r.data),

  logout: () => api.post("/auth/logout").then((r) => r.data),

  me: (): Promise<User> => api.get("/auth/me").then((r) => r.data),
};
