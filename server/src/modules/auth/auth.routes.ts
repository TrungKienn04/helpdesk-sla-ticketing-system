import express, { type Router } from "express";
import { z } from "zod";

import type { AuthConfig } from "../../config/auth-env.js";
import { createLoginFailureLimiter, createLoginIpLimiter } from "../../shared/auth/auth-rate-limit.js";
import { createAuthenticate } from "../../shared/auth/authenticate.js";
import { emailSchema } from "../../shared/email.js";
import { existingPasswordSchema } from "../../shared/password-policy.js";
import { validateBody } from "../../shared/validate.js";
import { createAuthController } from "./auth.controller.js";
import type { AuthRepository } from "./auth.repository.js";
import { createAuthService } from "./auth.service.js";

const loginBody = z.strictObject({ email: emailSchema, password: existingPasswordSchema });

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

  return router;
}
