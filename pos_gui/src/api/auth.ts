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

export interface PinLoginCandidate {
  id: number;
  full_name: string;
}

export const authApi = {
  login: (username: string, password: string): Promise<LoginResponse> =>
    api.post("/auth/login", { username, password }).then((r) => r.data),

  // Tried automatically on load before showing the login screen - succeeds
  // only for a truly single-user install (no multi_cashier license, no
  // second account). { success: false } otherwise, same shape as a failed
  // login - never throws for the expected "not offered" case.
  kioskLogin: (): Promise<LoginResponse> =>
    api.post("/auth/kiosk-login").then((r) => r.data),

  logout: () => api.post("/auth/logout").then((r) => r.data),

  me: (): Promise<User> => api.get("/auth/me").then((r) => r.data),

  pinUsers: (): Promise<PinLoginCandidate[]> =>
    api.get("/auth/pin-users").then((r) => r.data),

  pinLogin: (user_id: number, pin: string): Promise<LoginResponse> =>
    api.post("/auth/pin-login", { user_id, pin }).then((r) => r.data),

  changePassword: (current_password: string, new_password: string) =>
    api.put("/auth/change-password", { current_password, new_password }).then((r) => r.data),

  changePin: (current_password: string, pin: string) =>
    api.put("/auth/change-pin", { current_password, pin }).then((r) => r.data),
};
