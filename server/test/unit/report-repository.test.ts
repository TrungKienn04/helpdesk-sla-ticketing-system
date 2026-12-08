// Mức kiểm: truy vấn báo cáo chạy trên dữ liệu trong bộ nhớ, không chạm DB (docs/05 mục 10 và 11.7).
// Bộ lọc giả chỉ hiểu các điều kiện repository đang dùng và ném lỗi với điều kiện lạ, để thay đổi truy vấn
// buộc phải cập nhật test này. Phép đếm trên MySQL thật vẫn kiểm ở test/db/admin-api.test.ts.
import { describe, expect, it } from "vitest";

import { createReportRepository } from "../../src/modules/reports/report.repository.js";

type SlaType = "FIRST_RESPONSE" | "RESOLUTION";
type SlaStatus = "ACTIVE" | "PAUSED" | "MET" | "BREACHED" | "CANCELLED";
type Cycle = { slaType: SlaType; status: SlaStatus; completedAt: Date | null; agent: bigint | null };
type TicketRow = {
  intakeStatus: "PENDING_REVIEW" | "ACCEPTED" | "REJECTED";
  processingStatus: "OPEN" | "IN_PROGRESS" | "WAITING_FOR_CUSTOMER" | "RESOLVED" | "CLOSED" | null;
  agent: bigint | null;
};

const DONE = new Date("2026-12-06T08:00:00.000Z");
const A3 = 3n;
const A5 = 5n;

const cycles: Cycle[] = [
  // Agent 3
  { slaType: "FIRST_RESPONSE", status: "MET", completedAt: DONE, agent: A3 },
  { slaType: "FIRST_RESPONSE", status: "BREACHED", completedAt: DONE, agent: A3 },
  { slaType: "FIRST_RESPONSE", status: "BREACHED", completedAt: null, agent: A3 },
  { slaType: "RESOLUTION", status: "BREACHED", completedAt: null, agent: A3 },
  { slaType: "RESOLUTION", status: "ACTIVE", completedAt: null, agent: A3 },
  { slaType: "RESOLUTION", status: "PAUSED", completedAt: null, agent: A3 },
  // Agent 5
  { slaType: "FIRST_RESPONSE", status: "MET", completedAt: DONE, agent: A5 },
  { slaType: "RESOLUTION", status: "MET", completedAt: DONE, agent: A5 },
  { slaType: "RESOLUTION", status: "BREACHED", completedAt: DONE, agent: A5 },
  { slaType: "RESOLUTION", status: "CANCELLED", completedAt: null, agent: A5 },
  // Ticket đã giao nhưng quá hạn mà chưa được ghi nhận vẫn là ACTIVE: chưa vào nhóm nào.
  { slaType: "FIRST_RESPONSE", status: "ACTIVE", completedAt: null, agent: A5 },
];

// Ticket bị từ chối và ticket chờ duyệt không có chu kỳ SLA nào ở trên.
const tickets: TicketRow[] = [
  { intakeStatus: "PENDING_REVIEW", processingStatus: null, agent: null },
  { intakeStatus: "REJECTED", processingStatus: null, agent: null },
  { intakeStatus: "ACCEPTED", processingStatus: "OPEN", agent: null },
  { intakeStatus: "ACCEPTED", processingStatus: "IN_PROGRESS", agent: A3 },
  { intakeStatus: "ACCEPTED", processingStatus: "WAITING_FOR_CUSTOMER", agent: A3 },
  { intakeStatus: "ACCEPTED", processingStatus: "CLOSED", agent: A5 },
];

type Where = Record<string, unknown>;

function unknownKeys(where: Where, known: string[]): void {
  const extra = Object.keys(where).filter((key) => !known.includes(key));
  if (extra.length > 0) throw new Error(`Bộ lọc giả chưa hiểu điều kiện: ${extra.join(", ")}`);
}

function ticketMatches(row: { agent: bigint | null }, ticket: Where): boolean {
  unknownKeys(ticket, ["assignedAgentId"]);
  return !("assignedAgentId" in ticket) || row.agent === ticket.assignedAgentId;
}

function countBy<T, K extends string>(rows: T[], key: (row: T) => K | null) {
  const counts = new Map<K, number>();
  for (const row of rows) {
    const value = key(row);
    if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count }));
}

const fakeTx = {
  ticket: {
    async groupBy(args: { by: ["intakeStatus"] | ["processingStatus"]; where: Where }) {
      const { processingStatus, ...rest } = args.where;
      if (processingStatus !== undefined && JSON.stringify(processingStatus) !== JSON.stringify({ not: null })) {
        throw new Error("Bộ lọc giả chỉ hiểu processingStatus { not: null }.");
      }
      const rows = tickets.filter(
        (row) => ticketMatches(row, rest) && (processingStatus === undefined || row.processingStatus !== null),
      );
      const field = args.by[0];
      return countBy(rows, (row) => row[field]).map(({ value, count }) => ({ [field]: value, _count: { _all: count } }));
    },
  },
  ticketSlaCycle: {
    async groupBy(args: { by: ["slaType"]; where: Where }) {
      const { ticket, status, completedAt, ...rest } = args.where as {
        ticket: Where;
        status: SlaStatus;
        completedAt?: null | { not: null };
      };
      unknownKeys(rest, []);
      const rows = cycles.filter((row) => {
        if (!ticketMatches(row, ticket) || row.status !== status) return false;
        if (completedAt === undefined) return true;
        if (completedAt === null) return row.completedAt === null;
        if (JSON.stringify(completedAt) !== JSON.stringify({ not: null })) throw new Error("completedAt lạ.");
        return row.completedAt !== null;
      });
      return countBy(rows, (row) => row.slaType).map(({ value, count }) => ({ slaType: value, _count: { _all: count } }));
    },
  },
};

const repository = createReportRepository({
  $transaction: (async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx)) as never,
});

describe("slaReport", () => {
  it("Admin: met, breachedCompleted và breachedIncomplete tách đúng theo status và completedAt", async () => {
    const report = await repository.slaReport({ kind: "ALL" });
    expect(report).toEqual({
      byType: {
        FIRST_RESPONSE: { met: 2, breachedCompleted: 1, breachedIncomplete: 1 },
        RESOLUTION: { met: 1, breachedCompleted: 1, breachedIncomplete: 1 },
      },
    });
  });

  it("không đếm chu kỳ ACTIVE, PAUSED hay CANCELLED vào nhóm nào", async () => {
    const report = await repository.slaReport({ kind: "ALL" });
    const counted = Object.values(report.byType).reduce(
      (sum, bucket) => sum + bucket.met + bucket.breachedCompleted + bucket.breachedIncomplete,
      0,
    );
    const notCounted = cycles.filter((row) => ["ACTIVE", "PAUSED", "CANCELLED"].includes(row.status)).length;
    expect(notCounted).toBe(4);
    expect(counted).toBe(cycles.length - notCounted);
  });

  it("Agent chỉ thấy chu kỳ của ticket mình phụ trách", async () => {
    expect(await repository.slaReport({ kind: "AGENT", agentId: "3" })).toEqual({
      byType: {
        FIRST_RESPONSE: { met: 1, breachedCompleted: 1, breachedIncomplete: 1 },
        RESOLUTION: { met: 0, breachedCompleted: 0, breachedIncomplete: 1 },
      },
    });
    expect(await repository.slaReport({ kind: "AGENT", agentId: "5" })).toEqual({
      byType: {
        FIRST_RESPONSE: { met: 1, breachedCompleted: 0, breachedIncomplete: 0 },
        RESOLUTION: { met: 1, breachedCompleted: 1, breachedIncomplete: 0 },
      },
    });
  });

  it("Agent chưa có chu kỳ nào vẫn nhận đủ nhóm với giá trị 0", async () => {
    expect(await repository.slaReport({ kind: "AGENT", agentId: "99" })).toEqual({
      byType: {
        FIRST_RESPONSE: { met: 0, breachedCompleted: 0, breachedIncomplete: 0 },
        RESOLUTION: { met: 0, breachedCompleted: 0, breachedIncomplete: 0 },
      },
    });
  });
});

describe("ticketReport", () => {
  it("Admin: ticket bị từ chối và chờ duyệt chỉ vào nhóm xét duyệt, không vào nhóm xử lý", async () => {
    expect(await repository.ticketReport({ kind: "ALL" })).toEqual({
      total: 6,
      byIntakeStatus: { PENDING_REVIEW: 1, ACCEPTED: 4, REJECTED: 1 },
      byProcessingStatus: { OPEN: 1, IN_PROGRESS: 1, WAITING_FOR_CUSTOMER: 1, RESOLVED: 0, CLOSED: 1 },
    });
  });

  it("Agent chỉ đếm ticket mình phụ trách, không đếm ticket chưa giao hay bị từ chối", async () => {
    expect(await repository.ticketReport({ kind: "AGENT", agentId: "3" })).toEqual({
      total: 2,
      byIntakeStatus: { PENDING_REVIEW: 0, ACCEPTED: 2, REJECTED: 0 },
      byProcessingStatus: { OPEN: 0, IN_PROGRESS: 1, WAITING_FOR_CUSTOMER: 1, RESOLVED: 0, CLOSED: 0 },
    });
  });
});
