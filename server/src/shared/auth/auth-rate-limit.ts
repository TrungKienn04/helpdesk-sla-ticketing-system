import type { Request, RequestHandler, Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";

import { AppError } from "../errors.js";
import { getAuth } from "./authenticate.js";

export const LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_IP_LIMIT = 50;
export const PASSWORD_FAILURE_LIMIT = 5;

// Handler gọi hàm này khi mật khẩu sai. Chỉ lần sai mới bị giữ lại trong hạn mức:
// các kết quả khác trả lại lượt sau khi phản hồi xong.
export function markPasswordFailed(res: Response): void {
  res.locals.passwordFailed = true;
}

const wasNotPasswordFailure = (_req: Request, res: Response) => res.locals.passwordFailed !== true;

type KeyGenerator = (req: Request, res: Response) => string;

function limiter(limit: number, countFailuresOnly: boolean, keyGenerator: KeyGenerator): RequestHandler {
  return rateLimit({
    windowMs: LIMIT_WINDOW_MS,
    limit,
    standardHeaders: false,
    legacyHeaders: false,
    // Không cho qua khi kho đếm lỗi.
    passOnStoreError: false,
    keyGenerator,
    skipSuccessfulRequests: countFailuresOnly,
    requestWasSuccessful: wasNotPasswordFailure,
    handler: (req, res, next) => {
      const resetTime = (req as unknown as { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const seconds = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : LIMIT_WINDOW_MS / 1000;
      res.set("Retry-After", String(seconds));
      next(new AppError(429, "RATE_LIMITED", "Bạn đã thử quá nhiều lần. Vui lòng thử lại sau."));
    },
  });
}

// Đếm mọi request login theo IP. Đặt trước validation và trước Argon2.
export function createLoginIpLimiter(): RequestHandler {
  return limiter(LOGIN_IP_LIMIT, false, (req) => ipKeyGenerator(req.ip ?? ""));
}

// Đếm lần đăng nhập sai theo IP + email. Đặt sau validateBody (email đã chuẩn hóa), trước Argon2.
export function createLoginFailureLimiter(): RequestHandler {
  return limiter(PASSWORD_FAILURE_LIMIT, true, (req) => {
    const email = (req.body as { email?: unknown } | undefined)?.email;
    if (typeof email !== "string") throw new Error("Limiter đăng nhập phải chạy sau validateBody.");
    return `${ipKeyGenerator(req.ip ?? "")}|${email}`;
  });
}

// Đếm lần sai mật khẩu hiện tại theo tài khoản. Đặt sau authenticate và validateBody, trước Argon2.
// Không có danh tính đã xác thực thì báo lỗi lập trình, không dùng IP thay thế.
export function createChangePasswordLimiter(): RequestHandler {
  return limiter(PASSWORD_FAILURE_LIMIT, true, (_req, res) => getAuth(res).userId);
}
