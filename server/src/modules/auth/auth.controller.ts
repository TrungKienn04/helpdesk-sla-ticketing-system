import type { RequestHandler } from "express";

import { getAuth } from "../../shared/auth/authenticate.js";
import { markPasswordFailed } from "../../shared/auth/auth-rate-limit.js";
import { AppError } from "../../shared/errors.js";
import type { AuthService } from "./auth.service.js";

const BEARER = /^Bearer ([^\s]+)$/i;

export function createAuthController(service: AuthService) {
  const login: RequestHandler = async (req, res, next) => {
    // Body đã qua validateBody: email đã chuẩn hóa, password giữ nguyên.
    const { email, password } = req.body as { email: string; password: string };
    const result = await service.login(email, password);
    if (result === null) {
      markPasswordFailed(res);
      next(new AppError(401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng."));
      return;
    }
    res.status(200).json({ data: result });
  };

  const me: RequestHandler = async (req, res) => {
    // Chạy sau authenticate nên header chắc chắn có dạng Bearer.
    const token = BEARER.exec(req.get("authorization") ?? "")?.[1] ?? "";
    res.status(200).json({ data: await service.currentUser(getAuth(res).userId, token) });
  };

  return { login, me };
}
