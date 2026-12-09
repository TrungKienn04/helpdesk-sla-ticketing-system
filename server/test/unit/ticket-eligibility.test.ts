import { describe, expect, it } from "vitest";

import { type EligibilityInput, isProjectEligible } from "../../src/modules/tickets/ticket.service.js";

// Thời gian cố định để kiểm đúng biên, trước và sau hạn.
const NOW = new Date("2026-12-06T08:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const before = (ms: number) => new Date(NOW.getTime() - ms);

const project = (overrides: Partial<EligibilityInput> = {}): EligibilityInput => ({
  handedOverAt: before(30 * DAY_MS),
  supportPolicyStatus: "ACTIVE",
  warrantyDurationDays: null,
  ...overrides,
});

describe("isProjectEligible", () => {
  it("không có số ngày bảo hành thì không chặn theo hạn", () => {
    expect(isProjectEligible(project({ handedOverAt: before(10_000 * DAY_MS) }), NOW)).toBe(true);
  });

  it("còn hạn bảo hành thì đạt", () => {
    expect(isProjectEligible(project({ warrantyDurationDays: 90, handedOverAt: before(89 * DAY_MS) }), NOW)).toBe(true);
  });

  it("đúng hạn: now = handedOverAt + 90 ngày vẫn đạt", () => {
    expect(isProjectEligible(project({ warrantyDurationDays: 90, handedOverAt: before(90 * DAY_MS) }), NOW)).toBe(true);
  });

  it("quá hạn 1 ms thì không đạt", () => {
    expect(isProjectEligible(project({ warrantyDurationDays: 90, handedOverAt: before(90 * DAY_MS + 1) }), NOW)).toBe(
      false,
    );
  });

  it("chưa bàn giao thì không đạt", () => {
    expect(isProjectEligible(project({ handedOverAt: null }), NOW)).toBe(false);
  });

  it("ngày bàn giao trong tương lai coi như chưa bàn giao, đúng lúc now thì đạt", () => {
    expect(isProjectEligible(project({ handedOverAt: new Date(NOW.getTime() + 1) }), NOW)).toBe(false);
    expect(isProjectEligible(project({ handedOverAt: NOW, warrantyDurationDays: 0 }), NOW)).toBe(true);
  });

  it("chính sách hỗ trợ không còn hoạt động thì không đạt", () => {
    expect(isProjectEligible(project({ supportPolicyStatus: "INACTIVE" }), NOW)).toBe(false);
  });
});
