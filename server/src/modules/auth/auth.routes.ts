import express, { type Router } from "express";
import { z } from "zod";

import type { AuthConfig } from "../../config/auth-env.js";
import {
  createChangePasswordLimiter,
  createLoginFailureLimiter,
  createLoginIpLimiter,
} from "../../shared/auth/auth-rate-limit.js";
import { createAuthenticate } from "../../shared/auth/authenticate.js";
import { emailSchema } from "../../shared/email.js";
import { existingPasswordSchema, newPasswordSchema } from "../../shared/password-policy.js";
import { validateBody } from "../../shared/validate.js";
import { createAuthController } from "./auth.controller.js";
import type { AuthRepository } from "./auth.repository.js";
import { createAuthService } from "./auth.service.js";

const loginBody = z.strictObject({ email: emailSchema, password: existingPasswordSchema });

const FULL_NAME_MAX_LENGTH = 150;

// Trim trước, rồi đếm theo code point cho khớp VARCHAR(150) của MySQL.
const fullNameSchema = z
  .string()
  .trim()
  .refine((value) => [...value].length >= 1 && [...value].length <= FULL_NAME_MAX_LENGTH, {
    error: `Tên hiển thị phải dài từ 1 đến ${FULL_NAME_MAX_LENGTH} ký tự.`,
  });
const updateMeBody = z.strictObject({ fullName: fullNameSchema });
const changePasswordBody = z.strictObject({
  currentPassword: existingPasswordSchema,
  newPassword: newPasswordSchema,
});

export interface AuthRouterDeps {
  config: AuthConfig;
  repository: AuthRepository;
  now?: () => Date;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const { config, repository, now } = deps;
  const service = createAuthService({ repository, config, ...(now && { now }) });
  const controller = createAuthController(service);
  const authenticate = createAuthenticate({ config, findAccount: repository.findAccount, ...(now && { now }) });

  const router = express.Router();

  // Thứ tự: limiter IP → validation và chuẩn hóa email → limiter IP + email → xác minh mật khẩu.
  // Limiter được tạo mới cho mỗi router nên bộ đếm không dùng chung giữa các app.
  router.post("/login", createLoginIpLimiter(), validateBody(loginBody), createLoginFailureLimiter(), controller.login);
  router.get("/me", authenticate, controller.me);
  router.patch("/me", authenticate, validateBody(updateMeBody), controller.updateMe);
  // Thứ tự: xác thực → validation → limiter theo tài khoản → xác minh mật khẩu hiện tại và Argon2.
  router.post(
    "/change-password",
    authenticate,
    validateBody(changePasswordBody),
    createChangePasswordLimiter(),
    controller.changePassword,
  );

  return router;
}
