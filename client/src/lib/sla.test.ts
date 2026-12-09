import { describe, expect, it } from "vitest";

import type { SlaCycle } from "../api/types";
import { summarizeSla } from "./sla";

const base: SlaCycle = { type: "FIRST_RESPONSE", status: "ACTIVE", targetMinutes: 60, startedAt: "2026-12-05T09:00:00.000Z", dueAt: "2026-12-05T10:00:00.000Z", completedAt: null, breachedAt: null };
const at = (iso: string) => new Date(iso).getTime();

describe("summarizeSla", () => {
  it("ACTIVE trước hạn: thời gian còn lại và mốc 25% cuối chuyển cảnh báo", () => {
    expect(summarizeSla(base, at("2026-12-05T09:00:00.000Z"))).toEqual({ headline: "1 hr left (1 hr target)", tone: "ok" });
    expect(summarizeSla(base, at("2026-12-05T09:30:00.000Z"))).toEqual({ headline: "30 min left (1 hr target)", tone: "ok" });
    expect(summarizeSla(base, at("2026-12-05T09:45:00.000Z"))).toEqual({ headline: "15 min left (1 hr target)", tone: "warn" });
  });
  it("ACTIVE đúng hạn còn vài giây: không hiện 0 min", () => {
    expect(summarizeSla(base, at("2026-12-05T09:59:50.000Z")).headline).toBe("1 min left (1 hr target)");
  });
  it("ACTIVE quá hạn (server chưa chuyển BREACHED): Past due by", () => {
    expect(summarizeSla(base, at("2026-12-05T10:20:00.000Z"))).toEqual({ headline: "Past due by 20 min (1 hr target)", tone: "late" });
  });
  it("dueAt thiếu hoặc sai định dạng: không tính, không NaN", () => {
    for (const dueAt of ["", "không-phải-ngày"]) {
      const result = summarizeSla({ ...base, dueAt }, Date.now());
      expect(result.headline).toBe("No due time (1 hr target)");
      expect(result.headline).not.toMatch(/NaN/);
    }
  });
  it("MET: thời gian đã dùng / mục tiêu", () => {
    expect(summarizeSla({ ...base, status: "MET", completedAt: "2026-12-05T10:00:00.000Z" }, 0)).toEqual({ headline: "1 hr / 1 hr", tone: "ok" });
    expect(summarizeSla({ ...base, status: "MET", completedAt: "2026-12-05T09:11:00.000Z" }, 0).headline).toBe("11 min / 1 hr");
  });
  it("BREACHED: hoàn tất trễ giữ BREACHED; chưa hoàn tất thì Overdue", () => {
    expect(summarizeSla({ ...base, status: "BREACHED", completedAt: "2026-12-05T10:30:00.000Z", breachedAt: "2026-12-05T10:00:00.000Z" }, 0)).toEqual({ headline: "Completed late: 1 hr 30 min / 1 hr", tone: "late" });
    expect(summarizeSla({ ...base, status: "BREACHED", breachedAt: "2026-12-05T10:00:00.000Z" }, at("2026-12-05T11:00:00.000Z"))).toEqual({ headline: "Overdue by 1 hr (1 hr target)", tone: "late" });
  });
  it("BREACHED với breachedAt null (BE tính khi đọc, worker chưa lưu): vẫn Overdue theo status, không suy từ breachedAt", () => {
    expect(summarizeSla({ ...base, status: "BREACHED", breachedAt: null }, at("2026-12-05T11:00:00.000Z"))).toEqual({ headline: "Overdue by 1 hr (1 hr target)", tone: "late" });
    expect(summarizeSla({ ...base, status: "BREACHED", breachedAt: null, completedAt: "2026-12-05T10:30:00.000Z" }, 0).headline).toBe("Completed late: 1 hr 30 min / 1 hr");
  });
  it("status ACTIVE nhưng breachedAt có giá trị: không đổi thành BREACHED (status do server quyết định)", () => {
    expect(summarizeSla({ ...base, status: "ACTIVE", breachedAt: "2026-12-05T10:00:00.000Z" }, at("2026-12-05T09:30:00.000Z")).tone).toBe("ok");
  });
  it("PAUSED quá dueAt vẫn là Paused, không chuyển Overdue", () => {
    expect(summarizeSla({ ...base, status: "PAUSED", breachedAt: null }, at("2026-12-06T00:00:00.000Z")).headline).toMatch(/^Paused/);
  });
  it("PAUSED không đếm ngược; CANCELLED", () => {
    expect(summarizeSla({ ...base, status: "PAUSED" }, at("2030-01-01T00:00:00.000Z")).headline).toMatch(/^Paused/);
    expect(summarizeSla({ ...base, status: "CANCELLED" }, 0).headline).toBe("Cancelled");
  });
});
