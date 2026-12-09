import { jwtVerify, SignJWT } from "jose";

import type { AuthConfig } from "../../config/auth-env.js";
import { AppError } from "../errors.js";
import { parseId } from "../ids.js";

const ALGORITHM = "HS256";
const MAX_AUTH_VERSION = 4_294_967_295; // INT UNSIGNED

export interface AccessTokenClaims {
  // ID tài khoản dạng chuỗi số thập phân, nằm trong claim sub.
  userId: string;
  // Phiên bản xác thực của tài khoản tại lúc đăng nhập (users.auth_version).
  authVersion: number;
}

const isAuthVersion = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_AUTH_VERSION;

// Token không mang vai trò hay trạng thái: hai giá trị đó luôn được đọc lại từ tài khoản hiện tại.
export async function signAccessToken(
  claims: AccessTokenClaims,
  config: AuthConfig,
  now: Date,
): Promise<string> {
  if (parseId(claims.userId) === null || !isAuthVersion(claims.authVersion)) {
    throw new TypeError("Claim của token không hợp lệ.");
  }

  const issuedAt = Math.floor(now.getTime() / 1000);
  return new SignJWT({ authVersion: claims.authVersion })
    .setProtectedHeader({ alg: ALGORITHM })
    .setSubject(claims.userId)
    .setIssuer(config.issuer)
    .setAudience(config.audience)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + config.accessTtlSeconds)
    .sign(config.secret);
}

// Mọi lỗi (chữ ký, thuật toán, hết hạn, thiếu hoặc sai kiểu claim) đều trả cùng INVALID_TOKEN.
export async function verifyAccessToken(
  token: string,
  config: AuthConfig,
  now: Date,
): Promise<AccessTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, config.secret, {
      algorithms: [ALGORITHM],
      issuer: config.issuer,
      audience: config.audience,
      requiredClaims: ["sub", "iat", "exp", "authVersion"],
      currentDate: now,
    });

    const userId = parseId(payload.sub);
    const authVersion: unknown = payload.authVersion;
    if (userId === null || !isAuthVersion(authVersion)) throw new TypeError("claim");
    return { userId, authVersion };
  } catch {
    throw new AppError(401, "INVALID_TOKEN", "Token không hợp lệ hoặc đã hết hạn.");
  }
}
