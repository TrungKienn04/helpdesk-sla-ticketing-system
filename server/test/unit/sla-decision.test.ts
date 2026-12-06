// Mức kiểm: hàm thuần, không DB, không mock. Chứng minh quy tắc quyết định, lý do, hạn và nội dung thông báo.
import { describe, expect, it } from "vitest";

import {
  MAX_DUE_AT,
  buildAcceptanceMessages,
  checkAdjustmentReason,
  computeDueAt,
  decideTargets,
} from "../../src/modules/sla/sla-decision.js";

// Policy mặc định 60 / 480 phút. 41 mức của 60 nằm trong khoảng 48..72, của 480 trong 384..576.
// 54 = 60 giảm 10%. 47 và 1000 nằm ngoài các khoảng đó nên là số phút hết hợp lệ.
const policy = { firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 };
const proposal = { priority: "HIGH" as const, firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 };

describe("decideTargets: bảng quyết định", () => {
  it("1. PROPOSED, cùng Priority, cả hai mốc còn hợp lệ: giữ đề xuất, không điều chỉnh", () => {
    expect(decideTargets({ choice: "PROPOSED", priority: "HIGH", proposal, policy })).toEqual({
      targets: { firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
      adjusted: false,
    });
  });

  it("2a. PROPOSED nhưng chỉ First Response hết hợp lệ: dùng CẢ cặp mặc định, có điều chỉnh", () => {
    const stale = { ...proposal, firstResponseTargetMinutes: 47 };
    expect(decideTargets({ choice: "PROPOSED", priority: "HIGH", proposal: stale, policy })).toEqual({
      targets: { firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
      adjusted: true,
    });
  });

  it("2b. PROPOSED nhưng chỉ Resolution hết hợp lệ: First Response còn hợp lệ cũng bị thay bằng mặc định", () => {
    const stale = { ...proposal, resolutionTargetMinutes: 1000 };
    expect(decideTargets({ choice: "PROPOSED", priority: "HIGH", proposal: stale, policy })).toEqual({
      targets: { firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
      adjusted: true,
    });
  });

  it("2c. cả hai mốc hết hợp lệ: cặp mặc định, có điều chỉnh", () => {
    const stale = { ...proposal, firstResponseTargetMinutes: 1, resolutionTargetMinutes: 1 };
    expect(decideTargets({ choice: "PROPOSED", priority: "HIGH", proposal: stale, policy }).adjusted).toBe(true);
  });

  it("3. PROPOSED nhưng đổi Priority: cặp mặc định của policy mới dù số phút đề xuất vẫn nằm trong 41 mức", () => {
    const result = decideTargets({
      choice: "PROPOSED",
      priority: "URGENT",
      proposal,
      policy: { firstResponseTargetMinutes: 55, resolutionTargetMinutes: 480 },
    });
    // 54 và 480 vẫn thuộc 41 mức của 55 và 480, nhưng Priority đổi nên không được giữ.
    expect(result).toEqual({
      targets: { firstResponseTargetMinutes: 55, resolutionTargetMinutes: 480 },
      adjusted: true,
    });
  });

  it("4a. DEFAULT cùng Priority, cặp mặc định khác đề xuất: có điều chỉnh", () => {
    expect(decideTargets({ choice: "DEFAULT", priority: "HIGH", proposal, policy })).toEqual({
      targets: { firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
      adjusted: true,
    });
  });

  it("4b. DEFAULT trùng đúng hai số phút đề xuất và cùng Priority: KHÔNG tính là điều chỉnh", () => {
    const same = { ...proposal, firstResponseTargetMinutes: 60 };
    expect(decideTargets({ choice: "DEFAULT", priority: "HIGH", proposal: same, policy })).toEqual({
      targets: { firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
      adjusted: false,
    });
  });

  it("4c. DEFAULT trùng một mốc nhưng khác mốc kia: có điều chỉnh", () => {
    const half = { ...proposal, firstResponseTargetMinutes: 60, resolutionTargetMinutes: 500 };
    expect(decideTargets({ choice: "DEFAULT", priority: "HIGH", proposal: half, policy }).adjusted).toBe(true);
  });

  it("5. DEFAULT đổi Priority dù mặc định mới trùng đúng hai số phút đề xuất: vẫn là điều chỉnh", () => {
    const same = { priority: "MEDIUM" as const, firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 };
    expect(decideTargets({ choice: "DEFAULT", priority: "HIGH", proposal: same, policy })).toEqual({
      targets: { firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
      adjusted: true,
    });
  });

  it("ranh giới 41 mức: -20% và +20% của mỗi mốc hợp lệ, ngoài một phút thì không", () => {
    const edge = (first: number, resolution: number) =>
      decideTargets({
        choice: "PROPOSED",
        priority: "HIGH",
        proposal: { priority: "HIGH", firstResponseTargetMinutes: first, resolutionTargetMinutes: resolution },
        policy,
      });
    expect(edge(48, 384).adjusted).toBe(false);
    expect(edge(72, 576).adjusted).toBe(false);
    expect(edge(47, 480).adjusted).toBe(true);
    expect(edge(60, 577).adjusted).toBe(true);
  });
});

describe("checkAdjustmentReason", () => {
  it("có điều chỉnh mà thiếu lý do: lỗi tại adjustmentReason", () => {
    expect(checkAdjustmentReason(true, undefined)).toMatchObject({ field: "adjustmentReason" });
  });
  it("không điều chỉnh mà có lý do: lỗi tại adjustmentReason", () => {
    expect(checkAdjustmentReason(false, "Giữ nguyên")).toMatchObject({ field: "adjustmentReason" });
  });
  it("khớp nhau thì không lỗi", () => {
    expect(checkAdjustmentReason(true, "Cần thời gian tái hiện lỗi.")).toBeNull();
    expect(checkAdjustmentReason(false, undefined)).toBeNull();
  });
});

describe("computeDueAt", () => {
  const start = new Date("2026-12-07T08:00:00.000Z");

  it("cộng đúng số phút theo đồng hồ 24/7", () => {
    expect(computeDueAt(start, 1)?.toISOString()).toBe("2026-12-07T08:01:00.000Z");
    expect(computeDueAt(start, 480)?.toISOString()).toBe("2026-12-07T16:00:00.000Z");
    expect(computeDueAt(start, 1440)?.toISOString()).toBe("2026-12-08T08:00:00.000Z");
  });

  it("giữ phần mili giây của thời điểm bắt đầu", () => {
    expect(computeDueAt(new Date("2026-12-07T08:00:00.123Z"), 1)?.toISOString()).toBe("2026-12-07T08:01:00.123Z");
  });

  it("đúng bằng giới hạn DATETIME(3): hợp lệ", () => {
    const minutes = Math.floor((MAX_DUE_AT.getTime() - start.getTime()) / 60_000);
    const exact = new Date(MAX_DUE_AT.getTime() - minutes * 60_000);
    expect(computeDueAt(exact, minutes)?.getTime()).toBe(MAX_DUE_AT.getTime());
    expect(MAX_DUE_AT.toISOString()).toBe("9999-12-31T23:59:59.999Z");
  });

  it("vượt giới hạn 1 phút: null", () => {
    const minutes = Math.floor((MAX_DUE_AT.getTime() - start.getTime()) / 60_000);
    // Với bắt đầu 08:00:00.000Z, cộng `minutes` còn nằm trong giới hạn nhưng cộng thêm 1 phút thì vượt.
    expect(computeDueAt(start, minutes)).not.toBeNull();
    expect(computeDueAt(start, minutes + 1)).toBeNull();
  });

  it("số phút lớn nhất của cột INT UNSIGNED vượt giới hạn hạn chót kỹ thuật", () => {
    expect(computeDueAt(start, 4_294_967_295)).toBeNull();
  });
});

describe("buildAcceptanceMessages", () => {
  const decidedAt = new Date("2026-12-07T08:00:00.000Z");
  const base = {
    ticketId: "104",
    decidedAt,
    slaDecision: "PROPOSED" as const,
    slaPolicyId: "7",
    proposal,
  };

  it("không điều chỉnh: INTAKE_ACCEPTED, nêu giá trị chính thức, payload không có lý do", () => {
    const messages = buildAcceptanceMessages({
      ...base,
      confirmed: proposal,
      adjusted: false,
      adjustmentReason: null,
    });

    expect(messages.eventType).toBe("INTAKE_ACCEPTED");
    expect(messages.notification.title).toBe("Yêu cầu hỗ trợ của bạn đã được chấp nhận");
    expect(messages.notification.body).toBe(
      "Ticket #104 đã được chấp nhận lúc 2026-12-07T08:00:00.000Z. Priority: HIGH. First Response: 54 phút. Resolution: 480 phút.",
    );
    expect(messages.notification.payload).toMatchObject({ adjustmentReason: null, slaPolicyId: "7" });
    expect(messages.event.beforeData).toMatchObject({ intakeStatus: "PENDING_REVIEW", priority: "HIGH" });
    expect(messages.event.afterData).toMatchObject({ intakeStatus: "ACCEPTED", processingStatus: "OPEN", slaPolicyId: "7" });
  });

  it("có điều chỉnh: INTAKE_ADJUSTED, body nêu đề xuất, giá trị chính thức, lý do và thời điểm", () => {
    const reason = "Giữ mốc mặc định vì cần thời gian tái hiện lỗi.";
    const messages = buildAcceptanceMessages({
      ...base,
      slaDecision: "DEFAULT",
      confirmed: { priority: "URGENT", firstResponseTargetMinutes: 30, resolutionTargetMinutes: 240 },
      adjusted: true,
      adjustmentReason: reason,
    });

    expect(messages.eventType).toBe("INTAKE_ADJUSTED");
    expect(messages.notification.title).toBe("Yêu cầu hỗ trợ của bạn đã được chấp nhận kèm điều chỉnh");
    const { body } = messages.notification;
    expect(body).toContain("2026-12-07T08:00:00.000Z");
    expect(body).toContain("Priority: đề xuất HIGH, chính thức URGENT.");
    expect(body).toContain("First Response: đề xuất 54 phút, chính thức 30 phút.");
    expect(body).toContain("Resolution: đề xuất 480 phút, chính thức 240 phút.");
    expect(body).toContain(`Lý do: ${reason}`);
    expect(messages.notification.payload).toMatchObject({
      slaDecision: "DEFAULT",
      proposed: proposal,
      confirmed: { priority: "URGENT", firstResponseTargetMinutes: 30, resolutionTargetMinutes: 240 },
      adjustmentReason: reason,
    });
    expect(messages.event.metadata).toEqual({ slaDecision: "DEFAULT", adjustmentReason: reason });
  });

  it("nội dung hiển thị cho Customer không chứa tên hay ID Admin", () => {
    const messages = buildAcceptanceMessages({ ...base, confirmed: proposal, adjusted: false, adjustmentReason: null });
    const visible = JSON.stringify([messages.notification.title, messages.notification.body]);
    expect(visible).not.toMatch(/admin|quản trị/i);
    expect(JSON.stringify(messages)).not.toMatch(/adminId|reviewedBy|actor/i);
  });
});
