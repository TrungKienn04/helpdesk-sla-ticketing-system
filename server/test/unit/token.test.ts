import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";

import { readAuthConfig } from "../../src/config/auth-env.js";
import { AppError } from "../../src/shared/errors.js";
import { signAccessToken, verifyAccessToken } from "../../src/shared/auth/token.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T12:00:00.000Z");
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
const after = (date: Date, s: number) => new Date(date.getTime() + s * 1000);

async function rejects(token: string, at: Date = NOW) {
  const error = await verifyAccessToken(token, config, at).then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({ status: 401, code: "INVALID_TOKEN" });
}

// Dựng token tùy ý bằng cùng khóa để kiểm từng claim hỏng riêng lẻ.
function craft(
  payload: Record<string, unknown>,
  options: { alg?: "HS256" | "HS512"; iss?: string | null; aud?: string | null; sub?: string | null; exp?: number } = {},
) {
  const jwt = new SignJWT(payload).setProtectedHeader({ alg: options.alg ?? "HS256" }).setIssuedAt(seconds(NOW));
  if (options.sub !== null) jwt.setSubject(options.sub ?? "42");
  if (options.iss !== null) jwt.setIssuer(options.iss ?? config.issuer);
  if (options.aud !== null) jwt.setAudience(options.aud ?? config.audience);
  jwt.setExpirationTime(options.exp ?? seconds(NOW) + 3600);
  return jwt.sign(config.secret);
}

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("signAccessToken và verifyAccessToken", () => {
  it("ký rồi xác minh ra đúng userId và authVersion", async () => {
    const token = await signAccessToken({ userId: "104", authVersion: 7 }, config, NOW);
    await expect(verifyAccessToken(token, config, NOW)).resolves.toEqual({ userId: "104", authVersion: 7 });
  });

  it("giữ nguyên ID lớn nhất của BIGINT UNSIGNED", async () => {
    const userId = "18446744073709551615";
    const token = await signAccessToken({ userId, authVersion: 0 }, config, NOW);
    await expect(verifyAccessToken(token, config, NOW)).resolves.toEqual({ userId, authVersion: 0 });
  });

  it("token không mang vai trò hay trạng thái, chỉ có đúng các claim cần thiết", async () => {
    const token = await signAccessToken({ userId: "5", authVersion: 3 }, config, NOW);
    const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
    expect(Object.keys(payload).sort()).toEqual(["aud", "authVersion", "exp", "iat", "iss", "sub"]);
    expect(payload.exp - payload.iat).toBe(3600);
  });

  it("còn hiệu lực đến giây cuối và hết hạn đúng thời điểm exp", async () => {
    const token = await signAccessToken({ userId: "5", authVersion: 0 }, config, NOW);
    await expect(verifyAccessToken(token, config, after(NOW, 3599))).resolves.toMatchObject({ userId: "5" });
    await rejects(token, after(NOW, 3600));
    await rejects(token, after(NOW, 7200));
  });

  it("từ chối khi claim đầu vào của signAccessToken không hợp lệ", async () => {
    await expect(signAccessToken({ userId: "0", authVersion: 0 }, config, NOW)).rejects.toThrow(TypeError);
    await expect(signAccessToken({ userId: "5", authVersion: -1 }, config, NOW)).rejects.toThrow(TypeError);
    await expect(signAccessToken({ userId: "5", authVersion: 1.5 }, config, NOW)).rejects.toThrow(TypeError);
  });

  it("từ chối chuỗi không phải JWT", async () => {
    await rejects("");
    await rejects("khong-phai-token");
    await rejects("a.b.c");
  });

  it("từ chối sai chữ ký", async () => {
    const token = await signAccessToken({ userId: "5", authVersion: 0 }, config, NOW);
    const other = readAuthConfig({
      JWT_SECRET: "khoa-khac-hoan-toan-".padEnd(40, "z"),
      JWT_ISSUER: config.issuer,
      JWT_AUDIENCE: config.audience,
    });
    await expect(verifyAccessToken(token, other, NOW)).rejects.toMatchObject({ code: "INVALID_TOKEN" });
    const [head, body] = token.split(".");
    await rejects(`${head}.${body}.${"A".repeat(43)}`);
  });

  it("từ chối sai issuer hoặc audience, hoặc thiếu hai claim đó", async () => {
    await rejects(await craft({ authVersion: 0 }, { iss: "ben-khac" }));
    await rejects(await craft({ authVersion: 0 }, { aud: "ben-khac" }));
    await rejects(await craft({ authVersion: 0 }, { iss: null }));
    await rejects(await craft({ authVersion: 0 }, { aud: null }));
  });

  it("từ chối thuật toán ngoài HS256, kể cả none", async () => {
    await rejects(await craft({ authVersion: 0 }, { alg: "HS512" }));
    const none = `${b64({ alg: "none", typ: "JWT" })}.${b64({
      sub: "5",
      iss: config.issuer,
      aud: config.audience,
      iat: seconds(NOW),
      exp: seconds(NOW) + 3600,
      authVersion: 0,
    })}.`;
    await rejects(none);
  });

  it("từ chối khi thiếu sub hoặc exp", async () => {
    await rejects(await craft({ authVersion: 0 }, { sub: null }));
    const noExp = await new SignJWT({ authVersion: 0 })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("5")
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setIssuedAt(seconds(NOW))
      .sign(config.secret);
    await rejects(noExp);
  });

  it("từ chối khi sub không phải ID hợp lệ", async () => {
    for (const sub of ["0", "-1", "1.5", "abc", "007", "18446744073709551616", " 5"]) {
      await rejects(await craft({ authVersion: 0 }, { sub }));
    }
  });

  it("từ chối khi thiếu authVersion", async () => {
    await rejects(await craft({}));
  });

  it.each([
    ["chuỗi số", "1"],
    ["null", null],
    ["boolean", true],
    ["số âm", -1],
    ["số thực", 1.5],
    ["quá INT UNSIGNED", 4_294_967_296],
    ["mảng", [1]],
  ])("từ chối authVersion sai kiểu hoặc ngoài phạm vi: %s", async (_label, authVersion) => {
    await rejects(await craft({ authVersion }));
  });
});
