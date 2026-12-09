import { request } from "../http";
import type { LoginResult, User } from "../types";

// docs/05 mục 2 và 11.1 (login, me, 3a, 3b).
export function login(email: string, password: string) {
  return request<LoginResult>("/auth/login", { method: "POST", body: { email, password }, auth: false, on401: "form" });
}

export function fetchMe(signal?: AbortSignal) {
  return request<User>("/auth/me", { signal });
}

export function updateFullName(fullName: string) {
  return request<User>("/auth/me", { method: "PATCH", body: { fullName } });
}

// Chỉ gửi hai trường; ô xác nhận mật khẩu mới chỉ kiểm ở UI.
export function changePassword(currentPassword: string, newPassword: string) {
  return request<{ reauthenticationRequired: true }>("/auth/change-password", {
    method: "POST",
    body: { currentPassword, newPassword },
  });
}
