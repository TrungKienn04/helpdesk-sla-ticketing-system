import { describe, expect, it } from "vitest";

import { readAuthConfig } from "../../src/config/auth-env.js";
import { ConfigError } from "../../src/config/env.js";

const SECRET = "bi-mat-giu-cho-test-".padEnd(32, "x");
const valid = { JWT_SECRET: SECRET, JWT_ISSUER: "helpdesk-api", JWT_AUDIENCE: "helpdesk-client" };

function messageOf(source: Record<string, string | undefined>): string {
  try {
    readAuthConfig(source);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as ConfigError).message;
  }
  throw new Error("Đáng ra phải ném ConfigError.");
}

describe("readAuthConfig", () => {
  it("đọc cấu hình hợp lệ và dùng TTL mặc định 3600 giây", () => {
    const config = readAuthConfig(valid);
    expect(config.issuer).toBe("helpdesk-api");
    expect(config.audience).toBe("helpdesk-client");
    expect(config.accessTtlSeconds).toBe(3600);
    expect(new TextDecoder().decode(config.secret)).toBe(SECRET);
  });

  it("đọc TTL tùy chọn trong khoảng 60 đến 86400", () => {
    expect(readAuthConfig({ ...valid, JWT_ACCESS_TTL_SECONDS: "60" }).accessTtlSeconds).toBe(60);
    expect(readAuthConfig({ ...valid, JWT_ACCESS_TTL_SECONDS: "86400" }).accessTtlSeconds).toBe(86_400);
  });

  it.each([
    ["thiếu JWT_SECRET", { ...valid, JWT_SECRET: undefined }, "JWT_SECRET"],
    ["JWT_SECRET ngắn hơn 32 ký tự", { ...valid, JWT_SECRET: "x".repeat(31) }, "JWT_SECRET"],
    ["thiếu JWT_ISSUER", { ...valid, JWT_ISSUER: undefined }, "JWT_ISSUER"],
    ["JWT_ISSUER chỉ có khoảng trắng", { ...valid, JWT_ISSUER: "   " }, "JWT_ISSUER"],
    ["thiếu JWT_AUDIENCE", { ...valid, JWT_AUDIENCE: undefined }, "JWT_AUDIENCE"],
    ["TTL dưới 60", { ...valid, JWT_ACCESS_TTL_SECONDS: "59" }, "JWT_ACCESS_TTL_SECONDS"],
    ["TTL trên 86400", { ...valid, JWT_ACCESS_TTL_SECONDS: "86401" }, "JWT_ACCESS_TTL_SECONDS"],
    ["TTL không phải số nguyên", { ...valid, JWT_ACCESS_TTL_SECONDS: "3600.5" }, "JWT_ACCESS_TTL_SECONDS"],
  ])("từ chối %s", (_label, source, name) => {
    expect(messageOf(source)).toContain(name);
  });

  it("thông báo lỗi không chứa giá trị cấu hình", () => {
    const secret = "chuoi-bi-mat-qua-ngan";
    const message = messageOf({ ...valid, JWT_SECRET: secret, JWT_ACCESS_TTL_SECONDS: "gia-tri-la" });
    expect(message).not.toContain(secret);
    expect(message).not.toContain("gia-tri-la");
  });
});
