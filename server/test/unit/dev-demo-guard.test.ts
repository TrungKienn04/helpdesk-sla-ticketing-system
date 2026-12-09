import { describe, expect, it } from "vitest";

import { buildDemoEnv, DemoGuardError } from "../../scripts/dev-demo-guard.js";

const PASSWORD = "mat-khau-rieng-tu";
const ok = `mysql://helpdesk_app:${PASSWORD}@127.0.0.1:3307/helpdesk_dev`;

function failure(source: NodeJS.ProcessEnv): DemoGuardError {
  try {
    buildDemoEnv(source);
  } catch (error) {
    if (error instanceof DemoGuardError) return error;
    throw error;
  }
  throw new Error("Lẽ ra phải ném DemoGuardError.");
}

describe("buildDemoEnv", () => {
  it("đổi sang helpdesk_demo, bật public key retrieval và bỏ biến migration", () => {
    const source = { DATABASE_URL: ok, MIGRATE_DATABASE_URL: "mysql://m:x@h/db", MIGRATE_TARGET_DATABASE: "x", PORT: "3000" };
    const { env, label } = buildDemoEnv(source);
    expect(env.DATABASE_URL).toBe(`mysql://helpdesk_app:${PASSWORD}@127.0.0.1:3307/helpdesk_demo`);
    expect(env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL).toBe("1");
    expect(env.MIGRATE_DATABASE_URL).toBeUndefined();
    expect(env.MIGRATE_TARGET_DATABASE).toBeUndefined();
    expect(env.PORT).toBe("3000");
    expect(source.DATABASE_URL).toBe(ok);
    expect(label).toBe("127.0.0.1:3307/helpdesk_demo user=helpdesk_app");
    expect(label).not.toContain(PASSWORD);
  });

  it("ghi đè DB_ALLOW_PUBLIC_KEY_RETRIEVAL có sẵn bằng 1", () => {
    expect(buildDemoEnv({ DATABASE_URL: ok, DB_ALLOW_PUBLIC_KEY_RETRIEVAL: "0" }).env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL).toBe("1");
  });

  it.each([
    ["thiếu URL", ""],
    ["host localhost", ok.replace("127.0.0.1", "localhost")],
    ["host khác", ok.replace("127.0.0.1", "10.0.0.5")],
    ["cổng 3306", ok.replace(":3307", ":3306")],
    ["không có cổng", ok.replace(":3307", "")],
    ["user migrator", ok.replace("helpdesk_app", "helpdesk_migrator")],
    ["thiếu mật khẩu", `mysql://helpdesk_app@127.0.0.1:3307/helpdesk_dev`],
    ["giao thức khác", ok.replace("mysql:", "postgres:")],
    ["có query", `${ok}?allowPublicKeyRetrieval=true`],
    ["có fragment", `${ok}#x`],
    ["thiếu tên database", ok.replace("/helpdesk_dev", "")],
    ["database nhiều đoạn", `${ok}/x`],
    ["không phải URL", "không-phải-url"],
  ])("dừng khi %s và không lộ mật khẩu", (_name, value) => {
    const error = failure({ DATABASE_URL: value });
    expect(error.message).not.toContain(PASSWORD);
    expect(error.message).not.toContain("mysql://");
  });
});
