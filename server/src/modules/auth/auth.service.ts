import { randomBytes } from "node:crypto";

import type { AuthConfig } from "../../config/auth-env.js";
import { signAccessToken, verifyAccessToken } from "../../shared/auth/token.js";
import { AppError } from "../../shared/errors.js";
import { hashPassword, verifyPassword } from "../../shared/password.js";
import type { AuthRepository } from "./auth.repository.js";

export interface PublicUser {
  id: string;
  fullName: string;
  email: string;
  role: "CUSTOMER" | "AGENT" | "ADMIN";
}

export interface LoginResult {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  user: PublicUser;
}

export interface AuthServiceDeps {
  repository: AuthRepository;
  config: AuthConfig;
  now?: () => Date;
}

export interface AuthService {
  // Trả null khi thông tin đăng nhập sai. Bộ gọi phải đánh dấu lần sai cho limiter.
  login(email: string, password: string): Promise<LoginResult | null>;
  currentUser(userId: string, token: string): Promise<PublicUser>;
}

const toPublicUser = (user: PublicUser): PublicUser => ({
  id: user.id,
  fullName: user.fullName,
  email: user.email,
  role: user.role,
});

export function createAuthService(deps: AuthServiceDeps): AuthService {
  const { repository, config } = deps;
  const now = deps.now ?? (() => new Date());

  // Hash giả cùng chi phí với hash thật, để email không tồn tại cũng tốn một lần Argon2.
  // Tạo ngay khi dựng service để lần đầu không chậm hơn các lần sau.
  const dummyHash = hashPassword(randomBytes(16).toString("hex"));
  dummyHash.catch(() => undefined);

  return {
    async login(email, password) {
      // Một lần đọc duy nhất: hash dùng để xác minh và authVersion dùng để ký đều lấy từ bản ghi này.
      const record = await repository.findLoginRecordByEmail(email);
      const passwordOk = await verifyPassword(password, record?.passwordHash ?? (await dummyHash));

      // So lại email để collation của DB không khớp nhầm một tài khoản khác.
      if (!record || !passwordOk || record.status !== "ACTIVE" || record.email.toLowerCase() !== email) {
        return null;
      }

      const accessToken = await signAccessToken(
        { userId: record.id, authVersion: record.authVersion },
        config,
        now(),
      );
      return {
        accessToken,
        tokenType: "Bearer",
        expiresIn: config.accessTtlSeconds,
        user: toPublicUser(record),
      };
    },

    // Middleware đã kiểm tài khoản ở lần đọc trước. Lần đọc profile kiểm lại trạng thái và phiên bản
    // so với claim của chính token đó, vì tài khoản có thể đổi giữa hai lần đọc.
    async currentUser(userId, token) {
      const claims = await verifyAccessToken(token, config, now());
      const profile = await repository.findProfileById(userId);
      if (
        !profile ||
        profile.id !== claims.userId ||
        profile.status !== "ACTIVE" ||
        profile.authVersion !== claims.authVersion
      ) {
        throw new AppError(401, "INVALID_TOKEN", "Token không hợp lệ hoặc đã hết hạn.");
      }
      return toPublicUser(profile);
    },
  };
}
