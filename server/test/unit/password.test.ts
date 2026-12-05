import { describe, expect, it } from "vitest";

import { hashPassword, verifyPassword } from "../../src/shared/password.js";

const PASSWORD = "mat-khau-gia-de-test-123";
// Vector argon2id công khai của thư viện tham chiếu phc-winner-argon2: mật khẩu "password", muối "somesalt".
const REFERENCE_HASH =
  "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc";

describe("hashPassword và verifyPassword", () => {
  it("lưu dạng chuỗi PHC argon2id vừa cột password_hash và không chứa mật khẩu", async () => {
    const hash = await hashPassword(PASSWORD);

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    expect(hash.length).toBeLessThanOrEqual(255);
    expect(hash).not.toContain(PASSWORD);
  });

  it("nhận mật khẩu đúng và từ chối mật khẩu sai", async () => {
    const hash = await hashPassword(PASSWORD);

    await expect(verifyPassword(PASSWORD, hash)).resolves.toBe(true);
    for (const wrong of ["", `${PASSWORD} `, PASSWORD.toUpperCase(), "mat-khau-khac-hoan-toan"]) {
      await expect(verifyPassword(wrong, hash)).resolves.toBe(false);
    }
  });

  it("dùng muối ngẫu nhiên riêng cho mỗi lần băm", async () => {
    const [first, second] = await Promise.all([hashPassword(PASSWORD), hashPassword(PASSWORD)]);
    const salt = (hash: string) => hash.split("$")[4];

    expect(salt(first)).not.toBe(salt(second));
    expect(first).not.toBe(second);
    await expect(verifyPassword(PASSWORD, second)).resolves.toBe(true);
  });

  it("khớp vector tham chiếu của Argon2id", async () => {
    await expect(verifyPassword("password", REFERENCE_HASH)).resolves.toBe(true);
    await expect(verifyPassword("Password", REFERENCE_HASH)).resolves.toBe(false);
  });

  it("từ chối chuỗi băm hỏng mà không ném lỗi", async () => {
    const hash = await hashPassword(PASSWORD);
    const [, algorithm, version, cost, salt, tag] = hash.split("$") as string[];
    const build = (parts: Partial<Record<"algorithm" | "version" | "cost" | "salt" | "tag", string>>) => {
      const next = { algorithm, version, cost, salt, tag, ...parts };
      return `$${next.algorithm}$${next.version}$${next.cost}$${next.salt}$${next.tag}`;
    };
    const otherTag = `${tag!.startsWith("A") ? "B" : "A"}${tag!.slice(1)}`;

    const broken = [
      "",
      "khong-phai-hash",
      PASSWORD,
      hash.slice(0, -1),
      `${hash}A`,
      `${hash}=`,
      ` ${hash}`,
      `${hash}\n`,
      build({ algorithm: "argon2i" }),
      build({ version: "v=16" }),
      build({ cost: "m=0,t=2,p=1" }),
      build({ cost: "m=7,t=2,p=1" }),
      build({ cost: "m=999999,t=2,p=1" }),
      build({ cost: "m=19456,t=99,p=1" }),
      build({ cost: "m=19456,t=2,p=9" }),
      build({ cost: "t=2,m=19456,p=1" }),
      build({ cost: "m=19457,t=2,p=1" }),
      build({ salt: "c2hvcnQ" }),
      build({ salt: `${salt!.slice(0, -1)}*` }),
      build({ tag: tag!.slice(0, 22) }),
      build({ tag: otherTag }),
    ];

    for (const value of broken) {
      await expect(verifyPassword(PASSWORD, value), JSON.stringify(value)).resolves.toBe(false);
    }
  });
});
