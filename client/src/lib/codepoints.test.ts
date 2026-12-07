import { describe, expect, it } from "vitest";

import { codePointLength, initialsOf, validateCurrentPassword, validateFullName, validateNewPassword } from "./codepoints";

describe("codePointLength", () => {
  it("đếm theo code point, không theo đơn vị UTF-16", () => {
    expect(codePointLength("😀")).toBe(1);
    expect("😀".length).toBe(2);
    expect(codePointLength("é")).toBe(2); // chữ e + dấu rời
  });
});

describe("validateFullName", () => {
  it("cắt khoảng trắng hai đầu và giữ khoảng trắng giữa tên", () => {
    expect(validateFullName("  A    B  ")).toEqual({ ok: true, value: "A    B" });
  });
  it("từ chối chuỗi rỗng hoặc toàn khoảng trắng", () => {
    expect(validateFullName("").ok).toBe(false);
    expect(validateFullName("     ").ok).toBe(false);
  });
  it("biên 150 và 151 code point (ASCII)", () => {
    expect(validateFullName("a".repeat(150)).ok).toBe(true);
    expect(validateFullName("a".repeat(151)).ok).toBe(false);
  });
  it("biên 150 và 151 với emoji (mỗi emoji 2 đơn vị UTF-16)", () => {
    expect(validateFullName("😀".repeat(150)).ok).toBe(true);
    expect(validateFullName("😀".repeat(151)).ok).toBe(false);
  });
  it("dấu rời tính là code point riêng", () => {
    expect(validateFullName("é".repeat(75)).ok).toBe(true);
    expect(validateFullName("é".repeat(76)).ok).toBe(false);
  });
});

describe("validateNewPassword", () => {
  it("biên 11/12 và 128/129 code point", () => {
    expect(validateNewPassword("a".repeat(11)).ok).toBe(false);
    expect(validateNewPassword("a".repeat(12)).ok).toBe(true);
    expect(validateNewPassword("a".repeat(128)).ok).toBe(true);
    expect(validateNewPassword("a".repeat(129)).ok).toBe(false);
  });
  it("emoji: 12 emoji hợp lệ, 11 emoji không", () => {
    expect(validateNewPassword("😀".repeat(12)).ok).toBe(true);
    expect(validateNewPassword("😀".repeat(11)).ok).toBe(false);
  });
  it("giữ nguyên chuỗi, không cắt khoảng trắng đầu cuối", () => {
    expect(validateNewPassword("  abcdefghij  ")).toEqual({ ok: true, value: "  abcdefghij  " });
  });
});

describe("validateCurrentPassword", () => {
  it("1 đến 128 code point, không cắt", () => {
    expect(validateCurrentPassword("").ok).toBe(false);
    expect(validateCurrentPassword(" ").ok).toBe(true);
    expect(validateCurrentPassword("a".repeat(129)).ok).toBe(false);
  });
});

describe("initialsOf", () => {
  it("ký tự đầu của từ đầu và từ cuối, in hoa", () => {
    expect(initialsOf("Nguyễn Văn Quang")).toBe("NQ");
    expect(initialsOf("  mai  ")).toBe("M");
    expect(initialsOf("😀 smile")).toBe("😀S");
  });
});
