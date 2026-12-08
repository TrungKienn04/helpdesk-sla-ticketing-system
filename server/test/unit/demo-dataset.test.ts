import { describe, expect, it } from "vitest";

import {
  ACTIVE_RUNWAY_MS,
  buildDemoDataset,
  DEFAULT_SLA_MINUTES,
  DEMO_COUNTS,
  DEMO_EMAIL_DOMAIN,
  type SlaByPriority,
  summarizeDataset,
  validateDemoDataset,
} from "../../scripts/seed/demo-dataset.js";

const NOW = new Date("2026-12-09T08:00:00.000Z");
const SLA: SlaByPriority = {
  LOW: { id: "1", firstResponseTargetMinutes: 480, resolutionTargetMinutes: 4320 },
  MEDIUM: { id: "2", firstResponseTargetMinutes: 240, resolutionTargetMinutes: 1440 },
  HIGH: { id: "3", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
  URGENT: { id: "4", firstResponseTargetMinutes: 15, resolutionTargetMinutes: 240 },
};
const dataset = buildDemoDataset({ now: NOW, sla: SLA });
const summary = summarizeDataset(dataset);

describe("buildDemoDataset", () => {
  it("không vi phạm bất biến nào của validateDemoDataset", () => {
    expect(validateDemoDataset(dataset)).toEqual([]);
  });

  it("tất định: cùng đầu vào cho đúng cùng kế hoạch", () => {
    expect(JSON.stringify(buildDemoDataset({ now: NOW, sla: SLA }))).toBe(JSON.stringify(dataset));
  });

  it("đúng số tài khoản, dự án và ticket theo vai trò, trạng thái", () => {
    expect(summary.users).toEqual({ ADMIN: 2, AGENT: 40, CUSTOMER: 25 });
    expect(summary.projects).toBe(50);
    expect(summary.tickets).toBe(120);
    expect(summary.byStatus).toEqual({
      PENDING_REVIEW: 20,
      REJECTED: 12,
      OPEN: 16,
      IN_PROGRESS: 18,
      WAITING_FOR_CUSTOMER: 14,
      RESOLVED: 18,
      CLOSED: 22,
    });
    expect(summary.byStatus).toEqual(expect.objectContaining(DEMO_COUNTS.byGroup));
  });

  it("80 trên 88 ticket đã accept được phân công, mỗi Agent đúng 2, 8 OPEN còn lại để hàng chờ claim", () => {
    expect(summary.assigned).toBe(80);
    expect(summary.perAgentMin).toBe(2);
    expect(summary.perAgentMax).toBe(2);
    expect(summary.openUnassigned).toBe(8);
    expect(summary.claims.PENDING).toBeGreaterThanOrEqual(10);
    expect(summary.claims.APPROVED).toBe(dataset.tickets.filter((t) => t.assignments.some((a) => a.source === "CLAIM_APPROVAL")).length);
    expect(summary.claims.CANCELLED).toBeGreaterThan(0);
    expect(summary.claims.REJECTED).toBeGreaterThan(0);
  });

  it("đa dạng Priority, loại ticket, SLA MET/BREACHED và thông báo đã đọc lẫn chưa đọc", () => {
    expect(Object.keys(summary.byPriority).sort()).toEqual(["HIGH", "LOW", "MEDIUM", "URGENT"]);
    expect(Object.keys(summary.byType).length).toBeGreaterThanOrEqual(6);
    for (const key of [
      "FIRST_RESPONSE:MET",
      "FIRST_RESPONSE:BREACHED_COMPLETED",
      "FIRST_RESPONSE:BREACHED_INCOMPLETE",
      "RESOLUTION:MET",
      "RESOLUTION:BREACHED_COMPLETED",
      "RESOLUTION:BREACHED_INCOMPLETE",
      "RESOLUTION:PAUSED",
      "RESOLUTION:ACTIVE",
      "FIRST_RESPONSE:ACTIVE",
    ]) {
      expect(summary.cycles[key], key).toBeGreaterThan(0);
    }
    expect(summary.cycles["FIRST_RESPONSE:PAUSED"]).toBeUndefined();
    expect(summary.notifications.read).toBeGreaterThan(0);
    expect(summary.notifications.unread).toBeGreaterThan(0);
    expect(summary.messages.internal).toBeGreaterThan(0);
    expect(summary.messages.public).toBeGreaterThan(0);
  });

  it("WAITING có Resolution PAUSED với một khoảng chờ mở; PENDING/REJECTED không có SLA hay assignee", () => {
    for (const ticket of dataset.tickets) {
      const resolution = ticket.cycles.find((cycle) => cycle.slaType === "RESOLUTION");
      if (ticket.processingStatus === "WAITING_FOR_CUSTOMER") {
        expect(resolution?.status).toBe("PAUSED");
        expect(resolution?.pauses.filter((pause) => pause.resumedAt === null)).toHaveLength(1);
      }
      if (ticket.intakeStatus !== "ACCEPTED") {
        expect(ticket.cycles).toHaveLength(0);
        expect(ticket.processingStatus).toBeNull();
        expect(ticket.assignedAgentKey).toBeNull();
      }
      if (ticket.processingStatus === "RESOLVED" || ticket.processingStatus === "CLOSED") {
        expect(ticket.cycles.every((cycle) => cycle.completedAt !== null)).toBe(true);
        expect(ticket.events.some((event) => event.eventType === "TICKET_RESOLVED")).toBe(true);
      }
    }
  });

  it("worker không đổi dữ liệu khi khởi động: mọi chu kỳ ACTIVE còn ít nhất 2 giờ", () => {
    const active = dataset.tickets.flatMap((ticket) => ticket.cycles).filter((cycle) => cycle.status === "ACTIVE");
    expect(active.length).toBeGreaterThan(0);
    for (const cycle of active) {
      expect(cycle.dueAt.getTime() - NOW.getTime()).toBeGreaterThanOrEqual(ACTIVE_RUNWAY_MS);
    }
  });

  it("ghi chú nội bộ chỉ đi cùng sự kiện STAFF_ONLY; mọi email thuộc miền test", () => {
    const internal = dataset.tickets.flatMap((ticket) => ticket.messages).filter((message) => message.visibility === "INTERNAL");
    expect(internal.length).toBeGreaterThan(0);
    for (const ticket of dataset.tickets) {
      for (const event of ticket.events) {
        const related = ticket.messages.find((message) => message.key === event.relatedMessageKey);
        if (related?.visibility === "INTERNAL") expect(event.visibility).toBe("STAFF_ONLY");
      }
    }
    expect(dataset.users.every((user) => user.email.endsWith(`@${DEMO_EMAIL_DOMAIN}`))).toBe(true);
    expect(DEMO_EMAIL_DOMAIN.endsWith(".test")).toBe(true);
  });

  it("không kết quả nào chứa mật khẩu hay token", () => {
    expect(JSON.stringify(dataset)).not.toMatch(/password|token|secret/i);
  });

  it("dùng được mốc SLA mặc định README khi chưa có policy", () => {
    expect(DEFAULT_SLA_MINUTES.URGENT).toEqual({ first: 15, resolution: 240 });
  });
});

describe("validateDemoDataset", () => {
  const clone = () => structuredClone(dataset);

  it("bắt WAITING mà Resolution không PAUSED", () => {
    const broken = clone();
    const ticket = broken.tickets.find((item) => item.processingStatus === "WAITING_FOR_CUSTOMER")!;
    ticket.cycles.find((cycle) => cycle.slaType === "RESOLUTION")!.status = "ACTIVE";
    expect(validateDemoDataset(broken).length).toBeGreaterThan(0);
  });

  it("bắt ticket REJECTED có assignee", () => {
    const broken = clone();
    broken.tickets.find((item) => item.intakeStatus === "REJECTED")!.assignedAgentKey = "agent01";
    expect(validateDemoDataset(broken).length).toBeGreaterThan(0);
  });

  it("bắt chu kỳ ACTIVE sắp tới hạn (worker sẽ đổi dữ liệu)", () => {
    const broken = clone();
    const cycle = broken.tickets.flatMap((item) => item.cycles).find((item) => item.status === "ACTIVE")!;
    cycle.dueAt = new Date(NOW.getTime() + 60_000);
    expect(validateDemoDataset(broken).length).toBeGreaterThan(0);
  });

  it("bắt hai claim PENDING của cùng Agent trên một ticket", () => {
    const broken = clone();
    const ticket = broken.tickets.find((item) => item.claims.some((claim) => claim.status === "PENDING"))!;
    const pending = ticket.claims.find((claim) => claim.status === "PENDING")!;
    ticket.claims.push({ ...pending, key: "dup" });
    expect(validateDemoDataset(broken).length).toBeGreaterThan(0);
  });

  it("bắt sự kiện công khai trỏ vào ghi chú nội bộ", () => {
    const broken = clone();
    const ticket = broken.tickets.find((item) => item.messages.some((message) => message.visibility === "INTERNAL"))!;
    const note = ticket.messages.find((message) => message.visibility === "INTERNAL")!;
    ticket.events.push({
      actorKey: null,
      eventType: "PUBLIC_REPLY_ADDED",
      visibility: "CUSTOMER_VISIBLE",
      relatedMessageKey: note.key,
      beforeData: null,
      afterData: null,
      metadata: null,
      createdAt: note.createdAt,
    });
    expect(validateDemoDataset(broken).length).toBeGreaterThan(0);
  });
});
