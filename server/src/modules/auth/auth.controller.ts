import type { Request, RequestHandler, Response } from "express";

import { getAuth } from "../../shared/auth/authenticate.js";
import { markPasswordFailed } from "../../shared/auth/auth-rate-limit.js";
import { AppError } from "../../shared/errors.js";
import type { AuthService } from "./auth.service.js";

const BEARER = /^Bearer ([^\s]+)$/i;

// Chỉ gọi sau authenticate nên header chắc chắn có dạng Bearer.
const bearerToken = (req: Request) => BEARER.exec(req.get("authorization") ?? "")?.[1] ?? "";

// 401 phát sinh sau middleware cũng phải kèm WWW-Authenticate như 401 của authenticate (docs/05 mục 3).
function withBearerChallenge(res: Response, error: unknown): unknown {
  if (error instanceof AppError && error.status === 401) res.set("WWW-Authenticate", "Bearer");
  return error;
}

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
    res.status(200).json({ data: await service.currentUser(getAuth(res).userId, bearerToken(req)) });
  };

  const updateMe: RequestHandler = async (req, res, next) => {
    // Body đã qua validateBody: chỉ còn fullName đã trim.
    const { fullName } = req.body as { fullName: string };
    try {
      res.status(200).json({ data: await service.updateProfile(getAuth(res).userId, bearerToken(req), fullName) });
    } catch (error) {
      next(withBearerChallenge(res, error));
    }
  };

  const changePassword: RequestHandler = async (req, res, next) => {
    const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string };
    try {
      const changed = await service.changePassword(
        getAuth(res).userId,
        bearerToken(req),
        currentPassword,
        newPassword,
      );
      if (!changed) {
        markPasswordFailed(res);
        next(
          new AppError(422, "VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [
            { field: "currentPassword", message: "Mật khẩu hiện tại không đúng." },
          ]),
        );
        return;
      }
      res.status(200).json({ data: { reauthenticationRequired: true } });
    } catch (error) {
      next(withBearerChallenge(res, error));
    }
  };

  return { login, me, updateMe, changePassword };
}
