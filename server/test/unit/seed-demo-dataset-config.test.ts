import { describe, expect, it } from "vitest";

import {
  CONFIRM_PHRASE,
  DatasetSeedConfigError,
  formatSummary,
  readDatasetSeedConfig,
} from "../../scripts/seed-demo-dataset.js";
import { buildDemoDataset, summarizeDataset } from "../../scripts/seed/demo-dataset.js";

const SECRET = "bi-mat-gia";
const URL_DEV = `mysql://helpdesk_app:${SECRET}@127.0.0.1:3307/helpdesk_dev`;
const PASSWORD = "mat-khau-demo-gia";
const ENV = { DATABASE_URL: URL_DEV, SEED_DEMO_PASSWORD: PASSWORD };
const OK_ARGS = ["--database=helpdesk_dev", `--confirm=${CONFIRM_PHRASE}`];

function rejection(args: string[], env: Record<string, string | undefined> = ENV): string {
  try {
    readDatasetSeedConfig(args, env);
  } catch (error) {
    expect(error).toBeInstanceOf(DatasetSeedConfigError);
    return (error as Error).message;
  }
  throw new Error("Cấu hình lẽ ra phải bị từ chối.");
}

describe("readDatasetSeedConfig", () => {
  it("--dry-run không cần DB hay mật khẩu", () => {
    expect(readDatasetSeedConfig(["--dry-run"], {})).toEqual({ mode: "dry-run" });
  });

  it("nhận đích mặc định helpdesk_dev khi có xác nhận", () => {
    const config = readDatasetSeedConfig(OK_ARGS, ENV);
    expect(config).toMatchObject({
      mode: "write",
      databaseUrl: URL_DEV,
      password: PASSWORD,
      allowPublicKeyRetrieval: false,
      target: { host: "127.0.0.1", port: "3307", database: "helpdesk_dev", user: "helpdesk_app" },
    });
  });

  it.each([
    ["thiếu --confirm", ["--database=helpdesk_dev"]],
    ["sai cụm xác nhận", ["--database=helpdesk_dev", "--confirm=yes"]],
    ["thiếu --database", [`--confirm=${CONFIRM_PHRASE}`]],
    ["database khác URL", ["--database=helpdesk_test", `--confirm=${CONFIRM_PHRASE}`]],
    ["tham số lạ", [...OK_ARGS, "--force"]],
    ["dry-run kèm tham số ghi", ["--dry-run", `--confirm=${CONFIRM_PHRASE}`]],
  ])("từ chối %s", (_name, args) => {
    const message = rejection(args);
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain(PASSWORD);
  });

  it("từ chối đích khác mặc định nếu không có --allow-target đúng nguyên văn", () => {
    const remote = `mysql://helpdesk_app:${SECRET}@db.example.test:3306/helpdesk_demo`;
    const env = { ...ENV, DATABASE_URL: remote };
    const args = ["--database=helpdesk_demo", `--confirm=${CONFIRM_PHRASE}`];
    expect(rejection(args, env)).toContain("--allow-target");
    expect(rejection([...args, "--allow-target=db.example.test:3306/khac"], env)).toContain("--allow-target");
    expect(readDatasetSeedConfig([...args, "--allow-target=db.example.test:3306/helpdesk_demo"], env).mode).toBe("write");
  });

  it.each([
    ["tài khoản migration", { DATABASE_URL: `mysql://helpdesk_migrator:${SECRET}@127.0.0.1:3307/helpdesk_dev` }],
    ["root", { DATABASE_URL: `mysql://root:${SECRET}@127.0.0.1:3307/helpdesk_dev` }],
    ["giao thức khác", { DATABASE_URL: `postgres://helpdesk_app:${SECRET}@127.0.0.1:3307/helpdesk_dev` }],
    ["query trong URL", { DATABASE_URL: `${URL_DEV}?ssl=false` }],
    ["URL hỏng", { DATABASE_URL: "không-phải-url" }],
    ["thiếu DATABASE_URL", { DATABASE_URL: undefined }],
    ["thiếu mật khẩu", { SEED_DEMO_PASSWORD: undefined }],
    ["mật khẩu ngắn", { SEED_DEMO_PASSWORD: "ngan" }],
    ["mật khẩu mẫu", { SEED_DEMO_PASSWORD: "<dien-mat-khau-vao-day>" }],
  ])("từ chối %s và không lộ bí mật", (_name, override) => {
    const message = rejection(OK_ARGS, { ...ENV, ...override });
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain(PASSWORD);
  });
});

describe("formatSummary", () => {
  it("in được bảng đếm mà không chứa email hay mật khẩu", () => {
    const sla = Object.fromEntries(
      (["LOW", "MEDIUM", "HIGH", "URGENT"] as const).map((p, i) => [
        p,
        { id: `@sla:${p}`, firstResponseTargetMinutes: [480, 240, 60, 15][i]!, resolutionTargetMinutes: [4320, 1440, 480, 240][i]! },
      ]),
    ) as Parameters<typeof buildDemoDataset>[0]["sla"];
    const text = formatSummary(summarizeDataset(buildDemoDataset({ now: new Date("2026-12-09T08:00:00Z"), sla })));
    expect(text).toContain("Admin=2 Agent=40 Customer=25");
    expect(text).toContain("tổng=120");
    expect(text).not.toMatch(/@|password/i);
  });
});
