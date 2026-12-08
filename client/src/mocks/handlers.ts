import { HttpResponse, http } from "msw";

import { PASSWORD, USERS, tokenFor, userForToken } from "./fixtures";
import { errorBody } from "./errors";
import { adminHandlers } from "./admin";
import { ticketHandlers } from "./tickets";
import { workflowHandlers } from "./workflow";

// Mô phỏng hợp đồng docs/05 mục 11.1 (login, me, 3a, 3b) cho test Node. Không phải backend và không dùng khi chạy dev.
const API = "*/api/v1";

export { errorBody } from "./errors";

const unauthorized = () => HttpResponse.json(errorBody("INVALID_TOKEN", "Token không hợp lệ."), { status: 401 });

export const handlers = [
  http.post(`${API}/auth/login`, async ({ request }) => {
    const body = (await request.json()) as { email?: string; password?: string };
    const user = Object.values(USERS).find((candidate) => candidate.email === body.email);
    if (!user || body.password !== PASSWORD) {
      return HttpResponse.json(errorBody("INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng."), { status: 401 });
    }
    return HttpResponse.json({ data: { accessToken: tokenFor(user.role), tokenType: "Bearer", expiresIn: 3600, user } });
  }),

  http.get(`${API}/auth/me`, ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    return user ? HttpResponse.json({ data: user }) : unauthorized();
  }),

  http.patch(`${API}/auth/me`, async ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    const body = (await request.json()) as { fullName?: string };
    const length = Array.from((body.fullName ?? "").trim()).length;
    if (length < 1 || length > 150) {
      return HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field: "fullName", message: "Độ dài hoặc giá trị ngoài giới hạn." }]), { status: 422 });
    }
    return HttpResponse.json({ data: { ...user, fullName: (body.fullName ?? "").trim() } });
  }),

  http.post(`${API}/auth/change-password`, async ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    const body = (await request.json()) as { currentPassword?: string; newPassword?: string };
    const newLength = Array.from(body.newPassword ?? "").length;
    if (newLength < 12 || newLength > 128) {
      return HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field: "newPassword", message: "Độ dài hoặc giá trị ngoài giới hạn." }]), { status: 422 });
    }
    if (body.currentPassword !== PASSWORD) {
      return HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field: "currentPassword", message: "Mật khẩu hiện tại không đúng." }]), { status: 422 });
    }
    return HttpResponse.json({ data: { reauthenticationRequired: true } });
  }),

  ...adminHandlers,
  ...ticketHandlers,
  ...workflowHandlers,
];
