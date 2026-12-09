import { describe, expect, it } from "vitest";

import { loadAppConfig } from "../../src/config/app-config.js";
import { ConfigError } from "../../src/config/env.js";

const SECRET = "bi-mat-chi-dung-cho-test-".padEnd(40, "s");
const URL_WITH_PASSWORD = "mysql://helpdesk_app:mat-khau-rieng-tu@127.0.0.1:3307/helpdesk_dev";
const valid = {
  DATABASE_URL: URL_WITH_PASSWORD,
  JWT_SECRET: SECRET,
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
};

function failure(source: Record<string, string | undefined>): ConfigError {
  try {
    loadAppConfig(source);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("Lẽ ra phải ném ConfigError.");
}

describe("loadAppConfig", () => {
  it("đọc đủ cấu hình và dùng mặc định cho PORT và thời hạn token", () => {
    const config = loadAppConfig(valid);

    expect(config.port).toBe(3000);
    expect(config.databaseUrl).toBe(URL_WITH_PASSWORD);
    expect(config.auth.issuer).toBe("helpdesk-api");
    expect(config.auth.accessTtlSeconds).toBe(3600);
  });

  it("DB_ALLOW_PUBLIC_KEY_RETRIEVAL mặc định tắt khi chưa đặt hoặc đặt 0", () => {
    expect(loadAppConfig(valid).allowPublicKeyRetrieval).toBe(false);
    expect(loadAppConfig({ ...valid, DB_ALLOW_PUBLIC_KEY_RETRIEVAL: "0" }).allowPublicKeyRetrieval).toBe(false);
  });

  it("chỉ giá trị 1 bật DB_ALLOW_PUBLIC_KEY_RETRIEVAL", () => {
    expect(loadAppConfig({ ...valid, DB_ALLOW_PUBLIC_KEY_RETRIEVAL: "1" }).allowPublicKeyRetrieval).toBe(true);
  });

  it.each(["", "true", "yes", "2", " 1", "1 ", "01", "on"])(
    "từ chối DB_ALLOW_PUBLIC_KEY_RETRIEVAL=%j, chỉ nêu tên biến",
    (value) => {
      const { message } = failure({ ...valid, DB_ALLOW_PUBLIC_KEY_RETRIEVAL: value });

      expect(message).toContain("DB_ALLOW_PUBLIC_KEY_RETRIEVAL");
      expect(message).not.toContain(JSON.stringify(value));
      expect(message).not.toContain(`"${value}"`);
    },
  );

  it("thiếu DATABASE_URL báo tên biến", () => {
    expect(failure({ ...valid, DATABASE_URL: undefined }).message).toContain("DATABASE_URL");
    expect(failure({ ...valid, DATABASE_URL: "" }).message).toContain("DATABASE_URL");
  });

  it("thiếu hoặc ngắn JWT_SECRET báo tên biến và không in giá trị", () => {
    const missing = failure({ ...valid, JWT_SECRET: undefined });
    const tooShort = failure({ ...valid, JWT_SECRET: "ngan-qua" });

    expect(missing.message).toContain("JWT_SECRET");
    expect(tooShort.message).toContain("JWT_SECRET");
    expect(tooShort.message).not.toContain("ngan-qua");
  });

  it("thiếu JWT_ISSUER hoặc JWT_AUDIENCE báo đúng tên biến", () => {
    expect(failure({ ...valid, JWT_ISSUER: undefined }).message).toContain("JWT_ISSUER");
    expect(failure({ ...valid, JWT_AUDIENCE: undefined }).message).toContain("JWT_AUDIENCE");
  });

  it("thông báo lỗi không chứa chuỗi kết nối hay khóa ký", () => {
    const { message } = failure({ DATABASE_URL: URL_WITH_PASSWORD, JWT_SECRET: SECRET });

    expect(message).not.toContain("mat-khau-rieng-tu");
    expect(message).not.toContain(SECRET);
  });
});
