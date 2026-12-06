import { describe, expect, it } from "vitest";

import { parseId } from "../../src/shared/ids.js";

describe("parseId", () => {
  it.each(["1", "104", "9007199254740993", "18446744073709551615"])("nhận %s và giữ nguyên chuỗi", (value) => {
    expect(parseId(value)).toBe(value);
  });

  it.each([
    ["số 0", "0"],
    ["số âm", "-1"],
    ["số thực", "1.5"],
    ["số mũ", "1e3"],
    ["có số 0 đứng đầu", "007"],
    ["có khoảng trắng", " 5"],
    ["có ký tự lạ", "12a"],
    ["rỗng", ""],
    ["vượt BIGINT UNSIGNED", "18446744073709551616"],
    ["quá 20 chữ số", "100000000000000000000"],
  ])("từ chối %s", (_label, value) => {
    expect(parseId(value)).toBeNull();
  });

  it("từ chối giá trị không phải chuỗi, kể cả số", () => {
    for (const value of [5, 5n, null, undefined, {}, ["5"]]) expect(parseId(value)).toBeNull();
  });
});
