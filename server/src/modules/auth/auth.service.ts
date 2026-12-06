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
  // Đổi fullName của tài khoản hiện tại và tăng authVersion trong cùng một lần ghi, nên token cũ mất
  // hiệu lực và không cấp token mới. Ném 401 INVALID_TOKEN nếu tài khoản hoặc phiên bản đã đổi so với token.
  updateProfile(userId: string, token: string, fullName: string): Promise<PublicUser>;
  // Trả false khi mật khẩu hiện tại sai (bộ gọi đánh dấu lần sai cho limiter). Thành công khi đã
  // ghi hash mới và tăng authVersion. Ném 401 INVALID_TOKEN nếu tài khoản hoặc phiên bản đã đổi.
  changePassword(userId: string, token: string, currentPassword: string, newPassword: string): Promise<boolean>;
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

  const invalidToken = () => new AppError(401, "INVALID_TOKEN", "Token không hợp lệ hoặc đã hết hạn.");

  // Xác minh lại chính token của request và đối chiếu danh tính với tài khoản đã qua middleware.
  async function verifiedClaims(userId: string, token: string) {
    const claims = await verifyAccessToken(token, config, now());
    if (claims.userId !== userId) throw invalidToken();
    return claims;
  }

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

    async updateProfile(userId, token, fullName) {
      const claims = await verifiedClaims(userId, token);
      // Điều kiện ACTIVE và authVersion nằm ngay trong lệnh UPDATE, không dựa vào lần đọc của middleware.
      const updated = await repository.updateFullName({ userId, authVersion: claims.authVersion, fullName });
      if (!updated) throw invalidToken();
      const profile = await repository.findProfileById(userId);
      if (!profile) throw invalidToken();
      return toPublicUser(profile);
    },

    async changePassword(userId, token, currentPassword, newPassword) {
      const claims = await verifiedClaims(userId, token);
      // Một lần đọc: hash dùng để xác minh và authVersion dùng để ghi có điều kiện lấy từ cùng bản ghi.
      const record = await repository.findCredentialsById(userId);
      if (!record || record.status !== "ACTIVE" || record.authVersion !== claims.authVersion) {
        throw invalidToken();
      }
      if (!(await verifyPassword(currentPassword, record.passwordHash))) return false;

      const passwordHash = await hashPassword(newPassword);
      const changed = await repository.changePassword({ userId, authVersion: record.authVersion, passwordHash });
      // Không có dòng khớp: request khác đã đổi phiên bản hoặc tài khoản bị vô hiệu hóa trong lúc băm.
      if (!changed) throw invalidToken();
      return true;
    },
  };
}
