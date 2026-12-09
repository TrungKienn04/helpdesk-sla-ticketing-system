import type { RequestHandler, Response } from "express";

import type { AuthConfig } from "../../config/auth-env.js";
import { AppError } from "../errors.js";
import { verifyAccessToken } from "./token.js";

export type Role = "CUSTOMER" | "AGENT" | "ADMIN";

// Tài khoản hiện tại trong DB. Tầng nối route cung cấp hàm tra cứu này.
export interface AuthAccount {
  id: string;
  role: Role;
  status: "ACTIVE" | "INACTIVE";
  authVersion: number;
}

export type FindAccount = (userId: string) => Promise<AuthAccount | null>;

export interface AuthContext {
  userId: string;
  role: Role;
}

export interface AuthenticateDeps {
  config: AuthConfig;
  findAccount: FindAccount;
  now?: () => Date;
}

const BEARER = /^Bearer ([^\s]+)$/i;

// Chỉ lấy danh tính đã xác minh. Gọi ở handler hoặc middleware chạy sau authenticate.
export function getAuth(res: Response): AuthContext {
  const auth = res.locals.auth as AuthContext | undefined;
  if (!auth) throw new Error("Phải chạy authenticate trước khi dùng danh tính.");
  return auth;
}

// Xác minh JWT rồi đối chiếu tài khoản hiện tại: còn tồn tại, đang ACTIVE và đúng authVersion.
// Vai trò lấy từ DB, không lấy từ token.
export function createAuthenticate(deps: AuthenticateDeps): RequestHandler {
  const now = deps.now ?? (() => new Date());

  return async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    try {
      const match = BEARER.exec(req.get("authorization") ?? "");
      if (!match) throw new AppError(401, "AUTH_REQUIRED", "Cần đăng nhập để thực hiện thao tác này.");

      const claims = await verifyAccessToken(match[1]!, deps.config, now());
      const account = await deps.findAccount(claims.userId);
      if (
        !account ||
        account.id !== claims.userId ||
        account.status !== "ACTIVE" ||
        account.authVersion !== claims.authVersion
      ) {
        throw new AppError(401, "INVALID_TOKEN", "Token không hợp lệ hoặc đã hết hạn.");
      }

      res.locals.auth = { userId: account.id, role: account.role } satisfies AuthContext;
      next();
    } catch (error) {
      if (error instanceof AppError && error.status === 401) res.set("WWW-Authenticate", "Bearer");
      next(error);
    }
  };
}

// Phải chạy sau authenticate. Thiếu danh tính là lỗi lập trình, trả 500 thay vì cho qua.
export function requireRole(...roles: Role[]): RequestHandler {
  return (_req, res, next) => {
    const auth = res.locals.auth as AuthContext | undefined;
    if (!auth) {
      next(new Error("requireRole phải chạy sau authenticate."));
      return;
    }
    if (!roles.includes(auth.role)) {
      next(new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này."));
      return;
    }
    next();
  };
}
