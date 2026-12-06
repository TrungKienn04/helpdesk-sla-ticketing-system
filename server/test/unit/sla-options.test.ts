import { describe, expect, it } from "vitest";

import {
  ADJUSTMENT_PERCENTS,
  buildOptions,
  isAllowedTarget,
  targetMinutesFor,
} from "../../src/modules/sla/sla-options.js";

const minutesOf = (base: number) => buildOptions(base).map((option) => option.targetMinutes);

// Chép tay từ ví dụ response trong docs/05 mục 12 (HIGH: 60 và 480 phút), không sinh từ công thức.
const DOCS_60 = [
  48, 49, 49, 50, 50, 51, 52, 52, 53, 53, 54, 55, 55, 56, 56, 57, 58, 58, 59, 59, 60, 61, 61, 62, 62, 63, 64, 64,
  65, 65, 66, 67, 67, 68, 68, 69, 70, 70, 71, 71, 72,
];
const DOCS_480 = [
  384, 389, 394, 398, 403, 408, 413, 418, 422, 427, 432, 437, 442, 446, 451, 456, 461, 466, 470, 475, 480, 485, 490,
  494, 499, 504, 509, 514, 518, 523, 528, 533, 538, 542, 547, 552, 557, 562, 566, 571, 576,
];

describe("ADJUSTMENT_PERCENTS", () => {
  it("gồm đủ 41 số nguyên từ −20 đến +20, tăng dần, bước 1, có 0", () => {
    expect(ADJUSTMENT_PERCENTS).toHaveLength(41);
    expect(ADJUSTMENT_PERCENTS[0]).toBe(-20);
    expect(ADJUSTMENT_PERCENTS[40]).toBe(20);
    expect(ADJUSTMENT_PERCENTS[20]).toBe(0);
    ADJUSTMENT_PERCENTS.forEach((percent, index) => expect(percent).toBe(index - 20));
  });
});

describe("buildOptions", () => {
  it("trả 41 mục theo thứ tự phần trăm tăng dần, hai đầu −20% và +20%, mức 0% là mặc định", () => {
    const options = buildOptions(60);

    expect(options).toHaveLength(41);
    expect(options.map((option) => option.adjustmentPercent)).toEqual([...ADJUSTMENT_PERCENTS]);
    expect(options[0]).toEqual({ adjustmentPercent: -20, targetMinutes: 48 });
    expect(options[40]).toEqual({ adjustmentPercent: 20, targetMinutes: 72 });
    expect(options.find((option) => option.adjustmentPercent === 0)).toEqual({ adjustmentPercent: 0, targetMinutes: 60 });
  });

  it("khớp ví dụ trong docs/05 cho 60 và 480 phút", () => {
    expect(minutesOf(60)).toEqual(DOCS_60);
    expect(minutesOf(480)).toEqual(DOCS_480);
  });

  it("làm tròn nửa lên: 15 phút −10% là 14, 60 phút +13% là 68", () => {
    expect(targetMinutesFor(15, -10)).toBe(14);
    expect(targetMinutesFor(60, 13)).toBe(68);
    expect(targetMinutesFor(5, -10)).toBe(5);
    expect(targetMinutesFor(5, 10)).toBe(6);
    expect(targetMinutesFor(5, -20)).toBe(4);
  });

  it("giữ các mục trùng targetMinutes thay vì gộp lại", () => {
    const options = buildOptions(60);
    const minutes = options.map((option) => option.targetMinutes);

    expect(new Set(minutes).size).toBeLessThan(41);
    expect(options.filter((option) => option.targetMinutes === 49).map((option) => option.adjustmentPercent)).toEqual([-19, -18]);
    expect(options.filter((option) => option.targetMinutes === 55).map((option) => option.adjustmentPercent)).toEqual([-9, -8]);
  });

  it("không giảm khi phần trăm tăng", () => {
    for (const base of [1, 7, 15, 60, 480, 1_000_001]) {
      const minutes = minutesOf(base);
      minutes.slice(1).forEach((value, index) => expect(value).toBeGreaterThanOrEqual(minutes[index]!));
    }
  });

  it("tối thiểu 1 phút kể cả khi base rất nhỏ, vẫn đủ 41 mục", () => {
    expect(minutesOf(1)).toEqual(Array(41).fill(1));
    expect(minutesOf(2)).toHaveLength(41);
    expect(Math.min(...minutesOf(2))).toBeGreaterThanOrEqual(1);
  });

  it("tính chính xác với base lớn nhất của cột INT UNSIGNED, trong phạm vi số nguyên an toàn", () => {
    const base = 4_294_967_295;
    const options = buildOptions(base);

    expect(options[20]!.targetMinutes).toBe(base);
    expect(options.every((option) => Number.isSafeInteger(option.targetMinutes))).toBe(true);
    expect(options[40]!.targetMinutes).toBe(5_153_960_754);
  });
});

describe("isAllowedTarget", () => {
  it("nhận mọi giá trị trong tập của policy 60 phút, kể cả 55 (−9%) và 68 (+13%)", () => {
    for (const minutes of DOCS_60) expect(isAllowedTarget(60, minutes)).toBe(true);
    expect(isAllowedTarget(60, 55)).toBe(true);
    expect(isAllowedTarget(60, 68)).toBe(true);
  });

  it("từ chối giá trị ngoài tập, dưới −20% và trên +20%", () => {
    for (const minutes of [0, 1, 47, 73, 74, 480]) expect(isAllowedTarget(60, minutes)).toBe(false);
    expect(isAllowedTarget(480, 479)).toBe(false);
    expect(isAllowedTarget(480, 577)).toBe(false);
  });

  it("kiểm theo tập số phút của policy đang dùng: policy đổi từ 60 sang 90 thì 55 không còn hợp lệ", () => {
    expect(isAllowedTarget(60, 55)).toBe(true);
    expect(isAllowedTarget(90, 55)).toBe(false);
    expect(isAllowedTarget(90, 71)).toBe(false);
    expect(isAllowedTarget(90, 72)).toBe(true);
    expect(isAllowedTarget(90, 81)).toBe(true);
  });
});
