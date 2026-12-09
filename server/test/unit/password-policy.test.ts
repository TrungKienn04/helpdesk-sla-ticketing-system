import { describe, expect, it } from "vitest";

import { existingPasswordSchema, newPasswordSchema } from "../../src/shared/password-policy.js";

const ok = (schema: typeof newPasswordSchema, value: unknown) => schema.safeParse(value).success;

describe("newPasswordSchema (12 đến 128 ký tự)", () => {
  it.each([
    [11, false],
    [12, true],
    [128, true],
    [129, false],
  ])("mật khẩu dài %i ký tự: %s", (length, expected) => {
    expect(ok(newPasswordSchema, "a".repeat(length))).toBe(expected);
  });

  it("tính theo code point, không theo đơn vị UTF-16", () => {
    expect(ok(newPasswordSchema, "😀".repeat(12))).toBe(true);
    expect(ok(newPasswordSchema, "😀".repeat(128))).toBe(true);
    expect(ok(newPasswordSchema, "😀".repeat(129))).toBe(false);
    expect(ok(newPasswordSchema, "😀".repeat(11))).toBe(false);
  });

  it("giữ nguyên chuỗi, không trim và không thêm quy tắc thành phần", () => {
    expect(newPasswordSchema.parse("  khoang trang  ")).toBe("  khoang trang  ");
    expect(ok(newPasswordSchema, "            ")).toBe(true);
    expect(ok(newPasswordSchema, "chicopchuthuong")).toBe(true);
  });

  it("từ chối giá trị không phải chuỗi", () => {
    for (const value of [undefined, null, 123456789012, ["a".repeat(12)]]) expect(ok(newPasswordSchema, value)).toBe(false);
  });
});

describe("existingPasswordSchema (1 đến 128 ký tự)", () => {
  it.each([
    [0, false],
    [1, true],
    [128, true],
    [129, false],
  ])("mật khẩu dài %i ký tự: %s", (length, expected) => {
    expect(ok(existingPasswordSchema, "a".repeat(length))).toBe(expected);
  });

  it("giữ nguyên chuỗi và từ chối giá trị không phải chuỗi", () => {
    expect(existingPasswordSchema.parse(" a ")).toBe(" a ");
    expect(ok(existingPasswordSchema, null)).toBe(false);
  });
});
