// Guard cho `npm run dev:demo`. Hàm thuần, không đọc file, không mở kết nối, không in giá trị.
// Chỉ cho phép API local chạy với helpdesk_demo trên 127.0.0.1:3307 bằng tài khoản helpdesk_app.

export const DEMO_HOST = "127.0.0.1";
export const DEMO_PORT = "3307";
export const DEMO_USER = "helpdesk_app";
export const DEMO_DATABASE = "helpdesk_demo";
export const DEMO_LABEL = `${DEMO_HOST}:${DEMO_PORT}/${DEMO_DATABASE} user=${DEMO_USER}`;

export class DemoGuardError extends Error {}

export interface DemoRun {
  env: NodeJS.ProcessEnv;
  label: string;
}

// Lỗi chỉ nêu tên biến và thành phần sai, không bao giờ nêu giá trị URL.
export function buildDemoEnv(source: NodeJS.ProcessEnv): DemoRun {
  const raw = source.DATABASE_URL;
  if (!raw) throw new DemoGuardError("Thiếu DATABASE_URL trong server/.env.");
  if (/[?#]/.test(raw)) throw new DemoGuardError("DATABASE_URL có query hoặc fragment.");

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DemoGuardError("DATABASE_URL không phải URL hợp lệ.");
  }
  if (url.protocol !== "mysql:") throw new DemoGuardError("DATABASE_URL không dùng giao thức mysql.");
  if (url.hostname !== DEMO_HOST) throw new DemoGuardError(`Host của DATABASE_URL phải là ${DEMO_HOST}.`);
  if (url.port !== DEMO_PORT) throw new DemoGuardError(`Cổng của DATABASE_URL phải là ${DEMO_PORT}.`);
  let user: string;
  try {
    user = decodeURIComponent(url.username);
  } catch {
    throw new DemoGuardError("User của DATABASE_URL không hợp lệ.");
  }
  if (user !== DEMO_USER) throw new DemoGuardError(`User của DATABASE_URL phải là ${DEMO_USER}.`);
  if (!url.password) throw new DemoGuardError("DATABASE_URL thiếu mật khẩu.");
  if (!/^\/[A-Za-z0-9_]+$/.test(url.pathname)) throw new DemoGuardError("Tên database trong DATABASE_URL không hợp lệ.");

  // Chỉ đổi tên database trong env của tiến trình con; server/.env không bị ghi.
  url.pathname = `/${DEMO_DATABASE}`;
  if (url.pathname !== `/${DEMO_DATABASE}`) throw new DemoGuardError("Tên database đích không khớp.");

  // Con chỉ cần quyền ứng dụng: bỏ URL migration và đích migration khỏi env.
  const env: NodeJS.ProcessEnv = { ...source, DATABASE_URL: url.href, DB_ALLOW_PUBLIC_KEY_RETRIEVAL: "1" };
  delete env.MIGRATE_DATABASE_URL;
  delete env.MIGRATE_TARGET_DATABASE;
  return { env, label: DEMO_LABEL };
}
