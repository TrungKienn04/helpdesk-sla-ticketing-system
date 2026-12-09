import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { readSeedConfig, SeedConfigError } from "../../scripts/seed-demo.js";

const ARGS = ["--database=helpdesk_dev"];
const SECRET = "bi-mat-gia";
const URL_OK = `mysql://helpdesk_app:${SECRET}@127.0.0.1:3307/helpdesk_dev`;
const PASSWORD = "mat-khau-demo-gia";
const ENV = { DATABASE_URL: URL_OK, SEED_DEMO_PASSWORD: PASSWORD };

function rejection(args: string[], env: Record<string, string | undefined>): string {
  try {
    readSeedConfig(args, env);
  } catch (error) {
    expect(error).toBeInstanceOf(SeedConfigError);
    return (error as Error).message;
  }
  throw new Error("Cấu hình lẽ ra phải bị từ chối.");
}

describe("readSeedConfig", () => {
  it("nhận đúng đích helpdesk_dev và mặc định tắt public key retrieval", () => {
    expect(readSeedConfig(ARGS, ENV)).toEqual({
      databaseUrl: URL_OK,
      password: PASSWORD,
      allowPublicKeyRetrieval: false,
    });
    expect(readSeedConfig([...ARGS, "--allow-public-key-retrieval"], ENV).allowPublicKeyRetrieval).toBe(true);
  });

  it.each([
    ["không có tham số", []],
    ["helpdesk_test", ["--database=helpdesk_test"]],
    ["database khác", ["--database=helpdesk_prod"]],
    ["tham số lạ", [...ARGS, "--force"]],
    ["tham số vị trí", [...ARGS, "helpdesk_test"]],
  ])("từ chối tham số: %s", (_name, args) => {
    expect(rejection(args, ENV)).toContain("--database=helpdesk_dev");
  });

  it.each([
    ["thiếu", undefined],
    ["không đọc được", `khong-phai-url-${SECRET}`],
    ["sai giao thức", URL_OK.replace("mysql:", "mariadb:")],
    ["localhost", URL_OK.replace("127.0.0.1", "localhost")],
    ["host ngoài", URL_OK.replace("127.0.0.1", "db.example.test")],
    ["sai cổng", URL_OK.replace(":3307", ":3306")],
    ["thiếu cổng", URL_OK.replace(":3307", "")],
    ["sai user", URL_OK.replace("helpdesk_app", "helpdesk_migrator")],
    ["database test", URL_OK.replace("/helpdesk_dev", "/helpdesk_test")],
    ["đường dẫn thừa", `${URL_OK}/khac`],
    ["query", `${URL_OK}?ssl=false`],
    ["query rỗng", `${URL_OK}?`],
    ["fragment", `${URL_OK}#x`],
  ])("từ chối DATABASE_URL: %s", (_name, url) => {
    const message = rejection(ARGS, { ...ENV, DATABASE_URL: url });

    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain(PASSWORD);
  });

  it.each([
    ["thiếu", undefined],
    ["rỗng", ""],
    ["11 ký tự", "abcdefghijk"],
    ["giá trị mẫu", "<mat-khau-demo>"],
  ])("từ chối SEED_DEMO_PASSWORD: %s", (_name, password) => {
    const message = rejection(ARGS, { ...ENV, SEED_DEMO_PASSWORD: password });

    expect(message).toContain("SEED_DEMO_PASSWORD");
    if (password) expect(message).not.toContain(password);
  });
});

describe("chạy scripts/seed-demo.ts bằng tsx", () => {
  const serverDir = fileURLToPath(new URL("../..", import.meta.url));
  const tsxCli = createRequire(import.meta.url).resolve("tsx/cli");

  // Không nạp file env và chỉ dùng URL sai đích, nên không có kết nối database nào.
  function runCli(args: string[], env: Record<string, string>) {
    return spawnSync(process.execPath, [tsxCli, "scripts/seed-demo.ts", ...args], {
      cwd: serverDir,
      env: { ...process.env, DATABASE_URL: "", SEED_DEMO_PASSWORD: "", ...env },
      encoding: "utf8",
      timeout: 30_000,
    });
  }

  it("thực sự chạy main và thoát lỗi khi thiếu --database", () => {
    const result = runCli([], {});

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("db:seed thất bại.");
    expect(result.stderr).toContain("--database=helpdesk_dev");
  });

  it("không in URL hay mật khẩu khi đích sai", () => {
    const result = runCli(ARGS, {
      DATABASE_URL: URL_OK.replace(":3307", ":3306"),
      SEED_DEMO_PASSWORD: PASSWORD,
    });
    const output = result.stdout + result.stderr;

    expect(result.status).toBe(1);
    expect(output).toContain("DATABASE_URL phải là mysql://");
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain(PASSWORD);
  });
});
