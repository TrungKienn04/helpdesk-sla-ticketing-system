import { describe, expect, it } from "vitest";

import { digitsOnly, isValidId } from "./ids";

describe("ID dạng chuỗi (BIGINT UNSIGNED)", () => {
  it("chấp nhận số thập phân dương, kể cả số lớn hơn Number.MAX_SAFE_INTEGER", () => {
    for (const value of ["1", "104", "9007199254740993", "18446744073709551615"]) expect(isValidId(value)).toBe(true);
  });

  it("từ chối rỗng, 0, số 0 đứng đầu, vượt giới hạn, có ký tự khác", () => {
    for (const value of ["", "0", "0104", "18446744073709551616", "99999999999999999999", "123456789012345678901", "1e3", "-1", "1.5", " 1", "١٢٣"]) expect(isValidId(value)).toBe(false);
  });

  it("giữ nguyên độ chính xác: không chuyển qua Number", () => {
    expect(String(Number("9007199254740993"))).not.toBe("9007199254740993");
    expect(digitsOnly("9007199254740993")).toBe("9007199254740993");
  });

  it("digitsOnly chỉ giữ chữ số ASCII", () => {
    expect(digitsOnly("#10 4a-")).toBe("104");
    expect(digitsOnly("١٢٣")).toBe("");
  });
});
