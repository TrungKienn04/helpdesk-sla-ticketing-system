import { readAuthConfig, type AuthConfig } from "./auth-env.js";
import { ConfigError, loadEnv } from "./env.js";

export interface AppConfig {
  port: number;
  databaseUrl: string;
  // Chỉ dùng cho MySQL qua loopback hoặc host nội bộ *.railway.internal. db.ts từ chối bật cho host khác.
  allowPublicKeyRetrieval: boolean;
  auth: AuthConfig;
}

// Chỉ "1" bật, "0" hoặc chưa đặt thì tắt. Chuỗi rỗng và giá trị khác là lỗi, không in giá trị ra.
function readAllowPublicKeyRetrieval(value: string | undefined): boolean {
  if (value === undefined || value === "0") return false;
  if (value === "1") return true;
  throw new ConfigError("Cấu hình không hợp lệ ở biến môi trường: DB_ALLOW_PUBLIC_KEY_RETRIEVAL.");
}

// Gom toàn bộ cấu hình bắt buộc lúc khởi động. Lỗi chỉ nêu tên biến, không nêu giá trị.
export function loadAppConfig(source: Record<string, string | undefined>): AppConfig {
  const { PORT } = loadEnv(source);
  const auth = readAuthConfig(source);

  const databaseUrl = source.DATABASE_URL;
  if (!databaseUrl) throw new ConfigError("Cấu hình thiếu biến môi trường: DATABASE_URL.");

  const allowPublicKeyRetrieval = readAllowPublicKeyRetrieval(source.DB_ALLOW_PUBLIC_KEY_RETRIEVAL);

  return { port: PORT, databaseUrl, allowPublicKeyRetrieval, auth };
}
