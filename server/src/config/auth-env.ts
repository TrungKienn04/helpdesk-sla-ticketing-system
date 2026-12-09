import { z } from "zod";

import { ConfigError } from "./env.js";

export const DEFAULT_ACCESS_TTL_SECONDS = 3600;

const authEnvSchema = z.object({
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().trim().min(1).max(200),
  JWT_AUDIENCE: z.string().trim().min(1).max(200),
  JWT_ACCESS_TTL_SECONDS: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(60).max(86_400))
    .default(DEFAULT_ACCESS_TTL_SECONDS),
});

export interface AuthConfig {
  secret: Uint8Array;
  issuer: string;
  audience: string;
  accessTtlSeconds: number;
}

// Chưa được nối vào loadEnv: việc bắt buộc cấu hình này lúc khởi động thuộc nhóm nối route đăng nhập.
export function readAuthConfig(source: Record<string, string | undefined>): AuthConfig {
  const result = authEnvSchema.safeParse(source);

  if (!result.success) {
    // Chỉ nêu tên biến, không đưa giá trị vào thông báo lỗi.
    const names = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
    throw new ConfigError(`Cấu hình xác thực không hợp lệ ở biến môi trường: ${names.join(", ")}.`);
  }

  const env = result.data;
  return {
    secret: new TextEncoder().encode(env.JWT_SECRET),
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
  };
}
