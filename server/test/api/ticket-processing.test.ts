// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (xác thực, vai trò, validate params/body, service,
// controller, mapper, error handler). Repository ticket là bản giả có giao dịch mô phỏng (sao chép trạng thái, commit hoặc
// bỏ khi rollback); JWT là thật.
// Chưa chạm MySQL: khóa hàng thật (FOR UPDATE, FOR SHARE), cập nhật có điều kiện, cạnh tranh giữa hai request, ràng buộc
// một khoảng tạm dừng mở (open_marker), rollback thật của InnoDB, cũng như việc repository thật ghi đúng bản ghi
// (message PUBLIC, sự kiện, qualifying_message_id) cần kiểm trên MySQL (suite riêng, chưa được duyệt chạy). Bản giả chỉ cho
// thấy service gọi các thao tác đúng thứ tự, truyền đúng tham số và dữ liệu, tính đúng SLA và rollback khi một lần ghi lỗi.
// Phạm vi: start, wait-for-customer, resume, resolve, close, POST messages và internal-notes.
// Các thao tác đọc (GET messages, events, notifications, GET /tickets của Customer) nằm ở ticket-conversation.test.ts.
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import { MAX_DUE_AT } from "../../src/modules/sla/sla-decision.js";
import type {
  IntakeStatus,
  ProcessingSlaCycleRecord,
  ProcessingStatus,
  SlaStatus,
  SlaType,
} from "../../src/modules/tickets/ticket.mapper.js";
import type {
  LockedAgentRow,
  ProcessingEventInput,
  ProcessingOps,
  TicketRepository,
} from "../../src/modules/tickets/ticket.repository.js";
import type { Role } from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { unusedSlaRepository } from "../support/app-deps.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T08:00:00.000Z");
const at = (time: string) => new Date(`2026-12-06T${time}Z`);
const CUSTOMER = "1";
const AGENT_A = "3";
const AGENT_B = "5";
const ADMIN = "4";
const CUSTOMER_B = "2";
const ACCOUNTS: Record<string, Role> = {
  [CUSTOMER]: "CUSTOMER",
  [CUSTOMER_B]: "CUSTOMER",
  [AGENT_A]: "AGENT",
  [AGENT_B]: "AGENT",
  [ADMIN]: "ADMIN",
};

const authRepository: AuthRepository = {
  findLoginRecordByEmail: async () => null,
  findProfileById: async () => null,
  findCredentialsById: async () => null,
  updateFullName: async () => false,
  changePassword: async () => false,
  findAccount: async (id) => {
    const role = ACCOUNTS[id];
    return role ? { id, role, status: "ACTIVE", authVersion: 0 } : null;
  },
};

interface TicketRow {
  intake: IntakeStatus;
  processing: ProcessingStatus | null;
  assignedTo: string | null;
  requesterId: string;
}
interface CycleRow {
  id: string;
  ticketId: string;
  slaType: SlaType;
  status: SlaStatus;
  targetMinutes: number;
  startedAt: Date;
  dueAt: Date;
  completedAt: Date | null;
  breachedAt: Date | null;
  qualifying: string | null;
}
interface PauseRow {
  id: string;
  cycleId: string;
  pausedAt: Date;
  resumedAt: Date | null;
}
interface MessageRow {
  id: string;
  ticketId: string;
  authorId: string;
  body: string;
  at: Date;
}
interface EventRow extends ProcessingEventInput {
  ticketId: string;
  actorId: string;
  at: Date;
}
interface NotificationRow {
  recipientId: string;
  ticketId: string;
  eventType: string;
  title: string;
  body: string;
  at: Date;
}
interface State {
  notifications: NotificationRow[];
  tickets: Record<string, TicketRow>;
  cycles: CycleRow[];
  pauses: PauseRow[];
  messages: MessageRow[];
  // Mức hiển thị của tin nhắn theo ID, để kiểm tin nhắn PUBLIC và INTERNAL.
  visibilities: Record<string, "PUBLIC" | "INTERNAL">;
  summarized: string[];
  events: EventRow[];
}

const STARTED = at("06:00:00.000");
function cycles(
  ticketId: string,
  first: Partial<CycleRow> & { dueAt: Date },
  resolution: Partial<CycleRow> & { dueAt: Date },
): CycleRow[] {
  const base = (id: string, slaType: SlaType): CycleRow => ({
    id,
    ticketId,
    slaType,
    status: "ACTIVE",
    targetMinutes: 60,
    startedAt: STARTED,
    dueAt: NOW,
    completedAt: null,
    breachedAt: null,
    qualifying: null,
  });
  return [
    { ...base(`${ticketId}1`, "FIRST_RESPONSE"), ...first },
    { ...base(`${ticketId}2`, "RESOLUTION"), ...resolution },
  ];
}
const ticket = (processing: ProcessingStatus | null, assignedTo: string | null, intake: IntakeStatus = "ACCEPTED"): TicketRow => ({
  intake,
  processing,
  assignedTo,
  requesterId: CUSTOMER,
});

const seed = (): State => ({
  tickets: {
    "201": ticket("IN_PROGRESS", AGENT_A), // còn hạn cả hai
    "202": ticket("OPEN", AGENT_A),
    "203": ticket("IN_PROGRESS", AGENT_B), // ngoài phạm vi đọc của A
    "204": ticket("OPEN", null), // ứng viên: thấy nhưng không phụ trách
    "205": ticket(null, null, "PENDING_REVIEW"),
    "206": ticket("IN_PROGRESS", AGENT_A), // cả hai đã quá hạn
    "207": ticket("IN_PROGRESS", AGENT_A), // First Response đã xong, Resolution đã vi phạm
    "208": ticket("WAITING_FOR_CUSTOMER", AGENT_A), // pause từ 07:00, Resolution hết hạn 10:00
    "209": ticket("WAITING_FOR_CUSTOMER", AGENT_A), // Resolution đã BREACHED trước khi chờ
    "210": ticket("IN_PROGRESS", AGENT_A), // hạn đúng bằng thời điểm thao tác
    "211": ticket("IN_PROGRESS", AGENT_A), // quá hạn 1 ms
    "212": ticket("WAITING_FOR_CUSTOMER", AGENT_A), // gia hạn vượt giới hạn lưu trữ
    "213": ticket("RESOLVED", AGENT_A), // đã có tóm tắt công khai
    "214": ticket("RESOLVED", AGENT_A), // RESOLVED nhưng không có tóm tắt (dữ liệu hỏng)
    "215": ticket("CLOSED", AGENT_A),
  },
  cycles: [
    ...cycles("201", { dueAt: at("09:00:00.000") }, { dueAt: at("12:00:00.000") }),
    ...cycles("202", { dueAt: at("09:00:00.000") }, { dueAt: at("12:00:00.000") }),
    ...cycles("203", { dueAt: at("09:00:00.000") }, { dueAt: at("12:00:00.000") }),
    ...cycles("204", { dueAt: at("09:00:00.000") }, { dueAt: at("12:00:00.000") }),
    ...cycles("206", { dueAt: at("07:00:00.000") }, { dueAt: at("07:30:00.000") }),
    ...cycles(
      "207",
      { dueAt: at("07:00:00.000"), status: "MET", completedAt: at("06:30:00.000"), qualifying: "900" },
      { dueAt: at("07:30:00.000"), status: "BREACHED", breachedAt: at("07:45:00.000") },
    ),
    ...cycles("208", { dueAt: at("09:00:00.000") }, { dueAt: at("10:00:00.000"), status: "PAUSED" }),
    ...cycles(
      "209",
      { dueAt: at("09:00:00.000") },
      { dueAt: at("07:30:00.000"), status: "BREACHED", breachedAt: at("07:20:00.000") },
    ),
    ...cycles("210", { dueAt: NOW }, { dueAt: NOW }),
    ...cycles("211", { dueAt: new Date(NOW.getTime() - 1) }, { dueAt: new Date(NOW.getTime() - 1) }),
    ...cycles("212", { dueAt: at("09:00:00.000") }, { dueAt: MAX_DUE_AT, status: "PAUSED" }),
    ...cycles(
      "213",
      { dueAt: at("07:00:00.000"), status: "MET", completedAt: at("06:30:00.000"), qualifying: "900" },
      { dueAt: at("07:30:00.000"), status: "BREACHED", breachedAt: at("07:45:00.000"), completedAt: at("07:50:00.000") },
    ),
  ],
  pauses: [
    { id: "p208", cycleId: "2082", pausedAt: at("07:00:00.000"), resumedAt: null },
    { id: "p209", cycleId: "2092", pausedAt: at("07:40:00.000"), resumedAt: null },
    { id: "p212", cycleId: "2122", pausedAt: at("07:00:00.000"), resumedAt: null },
  ],
  messages: [],
  visibilities: {},
  events: [],
  // Ticket đã có sự kiện TICKET_RESOLVED tham chiếu tóm tắt công khai từ trước (dựng sẵn cho ca đóng ticket).
  summarized: ["213"],
  notifications: [],
});

let state: State;
let users: Record<string, LockedAgentRow>;
let log: string[];
let clock: number;
let step: number;
let eventsError: Error | undefined;
let transitionMisses: boolean;
let notificationError: Error | undefined;

const readCycleOf = (draft: State, row: CycleRow): ProcessingSlaCycleRecord => ({
  slaType: row.slaType,
  status: row.status,
  targetMinutes: row.targetMinutes,
  startedAt: row.startedAt,
  dueAt: row.dueAt,
  completedAt: row.completedAt,
  breachedAt: row.breachedAt,
  pausedAt: draft.pauses.find((pause) => pause.cycleId === row.id && pause.resumedAt === null)?.pausedAt ?? null,
});

const repository: TicketRepository = {
  async inTransaction() {
    throw new Error("Xử lý ticket không được mở giao dịch ghi ticket.");
  },
  async inAssignmentTransaction() {
    throw new Error("Xử lý ticket không được phân công.");
  },
  async inClaimTransaction() {
    throw new Error("Xử lý ticket không được tạo claim.");
  },
  async inClaimDecisionTransaction() {
    throw new Error("Xử lý ticket không được quyết định claim.");
  },
  async findDetail() {
    throw new Error("Xử lý ticket không được đọc chi tiết.");
  },
  async findMessagePage() {
    throw new Error("Ghi trao đổi không được đọc danh sách tin nhắn.");
  },
  async findEventPage() {
    throw new Error("Xử lý ticket không được đọc sự kiện.");
  },
  async findNotificationPage() {
    throw new Error("Xử lý ticket không được đọc thông báo.");
  },
  async markNotificationRead() {
    throw new Error("Xử lý ticket không được đánh dấu đã đọc thông báo.");
  },
  async findPage() {
    throw new Error("Xử lý ticket không được liệt kê ticket.");
  },
  async findClaimPage() {
    throw new Error("Xử lý ticket không được liệt kê claim.");
  },
  async findTicketClaimPage() {
    throw new Error("Xử lý ticket không được liệt kê claim của ticket.");
  },
  // Phạm vi đọc của Agent: ticket giao cho mình hoặc ứng viên ACCEPTED/OPEN chưa có người phụ trách.
  async findReadableFacts(ticketId, agentId) {
    log.push("readable");
    const row = state.tickets[ticketId];
    if (!row) return null;
    const mine = row.assignedTo === agentId && row.intake === "ACCEPTED";
    const candidate = row.intake === "ACCEPTED" && row.processing === "OPEN" && row.assignedTo === null;
    return mine || candidate
      ? { intakeStatus: row.intake, processingStatus: row.processing, assignedAgentId: row.assignedTo }
      : null;
  },
  async inProcessingTransaction(run) {
    log.push("begin");
    const draft = structuredClone(state);
    const cycleOf = (id: string) => draft.cycles.find((cycle) => cycle.id === id);
    const ops: ProcessingOps = {
      async lockTicketForProcessing(ticketId) {
        log.push("lockTicket");
        const row = draft.tickets[ticketId];
        return row
          ? {
              requesterId: row.requesterId,
              intakeStatus: row.intake,
              processingStatus: row.processing,
              assignedAgentId: row.assignedTo,
            }
          : null;
      },
      async lockAgentForProcessing(agentId) {
        log.push("lockAgent");
        return users[agentId] ?? null;
      },
      async lockSlaCycle(ticketId, slaType) {
        log.push(`lockCycle:${slaType}`);
        const row = draft.cycles.find((cycle) => cycle.ticketId === ticketId && cycle.slaType === slaType);
        return row
          ? {
              id: row.id,
              slaType: row.slaType,
              status: row.status,
              dueAt: row.dueAt,
              completedAt: row.completedAt,
              breachedAt: row.breachedAt,
            }
          : null;
      },
      async lockOpenPause(cycleId) {
        log.push("lockPause");
        const row = draft.pauses.find((pause) => pause.cycleId === cycleId && pause.resumedAt === null);
        return row ? { id: row.id, pausedAt: row.pausedAt } : null;
      },
      async transitionStatus(input) {
        log.push(`transition:${input.from}>${input.to}`);
        const row = draft.tickets[input.ticketId];
        if (transitionMisses || !row) return false;
        if (row.intake !== "ACCEPTED" || row.processing !== input.from || row.assignedTo !== input.agentId) return false;
        row.processing = input.to;
        return true;
      },
      async insertPublicMessage(input) {
        log.push("message");
        const id = String(1000 + draft.messages.length);
        draft.messages.push({ id, ticketId: input.ticketId, authorId: input.authorId, body: input.body, at: input.at });
        return id;
      },
      async insertMessage(input) {
        log.push(`message:${input.visibility}`);
        const id = String(1000 + draft.messages.length);
        draft.messages.push({ id, ticketId: input.ticketId, authorId: input.authorId, body: input.body, at: input.at });
        draft.visibilities[id] = input.visibility;
        return {
          id,
          ticketId: input.ticketId,
          body: input.body,
          visibility: input.visibility,
          createdAt: input.at,
          author: { fullName: `Người dùng ${input.authorId}`, role: ACCOUNTS[input.authorId]! },
        };
      },
      async hasResolutionSummary(ticketId) {
        log.push("hasSummary");
        return draft.summarized.includes(ticketId);
      },
      async closeResolved(input) {
        log.push("close");
        const row = draft.tickets[input.ticketId];
        if (transitionMisses || !row || row.intake !== "ACCEPTED" || row.processing !== "RESOLVED") return false;
        row.processing = "CLOSED";
        return true;
      },
      async openPause(input) {
        log.push("openPause");
        if (draft.pauses.some((pause) => pause.cycleId === input.cycleId && pause.resumedAt === null)) {
          throw new Error("Vi phạm unique open_marker.");
        }
        draft.pauses.push({ id: `p${draft.pauses.length + 1000}`, cycleId: input.cycleId, pausedAt: input.pausedAt, resumedAt: null });
      },
      async insertNotification(input) {
        log.push("notification");
        if (notificationError) throw notificationError;
        draft.notifications.push(input);
      },
      async closePause(input) {
        log.push("closePause");
        const row = draft.pauses.find((pause) => pause.id === input.pauseId && pause.resumedAt === null);
        if (!row) return false;
        row.resumedAt = input.resumedAt;
        return true;
      },
      async updateCycle(input) {
        log.push(`updateCycle:${input.cycleId}`);
        const row = cycleOf(input.cycleId);
        if (!row || !input.from.includes(row.status)) return false;
        if (input.requireIncomplete && row.completedAt !== null) return false;
        row.status = input.status;
        if (input.dueAt) row.dueAt = input.dueAt;
        if (input.completedAt) row.completedAt = input.completedAt;
        if (input.breachedAt) row.breachedAt = input.breachedAt;
        if (input.qualifyingMessageId !== undefined) row.qualifying = input.qualifyingMessageId;
        return true;
      },
      async recordEvents(input) {
        log.push("events");
        if (eventsError) throw eventsError;
        for (const event of input.events) {
          draft.events.push({ ...event, ticketId: input.ticketId, actorId: input.actorId, at: input.at });
        }
      },
      async readCycles(ticketId) {
        log.push("readCycles");
        return draft.cycles.filter((cycle) => cycle.ticketId === ticketId).map((cycle) => readCycleOf(draft, cycle));
      },
    };
    try {
      const result = await run(ops);
      state = draft;
      log.push("commit");
      return result;
    } catch (error) {
      log.push("rollback");
      throw error;
    }
  },
};

// Mỗi lần gọi now() tăng `step` ms: nếu service lấy mốc nhiều lần thì các lần ghi sẽ lệch nhau.
const app = () =>
  createApp({
    authConfig: config,
    authRepository,
    slaRepository: unusedSlaRepository,
    ticketRepository: repository,
    now: () => {
      const value = new Date(NOW.getTime() + clock);
      clock += step;
      return value;
    },
  });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;

async function post(action: string, userId: string | null, ticketId: string, body?: unknown) {
  let call = request(app()).post(`/api/v1/tickets/${ticketId}/${action}`);
  if (userId) call = call.set("Authorization", await bearer(userId));
  return body === undefined ? call : call.send(body as object);
}

const cycleRow = (ticketId: string, slaType: SlaType) =>
  state.cycles.find((cycle) => cycle.ticketId === ticketId && cycle.slaType === slaType)!;
const WRITES = ["transition", "close", "message", "openPause", "notification", "closePause", "updateCycle", "events"];
const wrote = () => log.some((entry) => WRITES.some((prefix) => entry.startsWith(prefix)));
const TRANSITION_KEYS = ["occurredAt", "processingStatus", "ticketId"];

beforeEach(() => {
  state = seed();
  users = { [AGENT_A]: { role: "AGENT", status: "ACTIVE" }, [AGENT_B]: { role: "AGENT", status: "ACTIVE" } };
  log = [];
  clock = 0;
  step = 1;
  eventsError = undefined;
  transitionMisses = false;
  notificationError = undefined;
});

describe.each([
  ["start", "202", undefined],
  ["wait-for-customer", "201", { message: "Vui lòng gửi tên báo cáo." }],
  ["resume", "208", undefined],
  ["resolve", "201", { summary: "Đã sửa." }],
] as const)("POST …/%s: xác thực, vai trò và phạm vi", (action, ticketId, body) => {
  it("thiếu token: 401, không mở giao dịch", async () => {
    const res = await post(action, null, ticketId, body);
    expect(res.status).toBe(401);
    expect(log).toEqual([]);
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Admin", ADMIN],
  ])("%s: 403 trước khi kiểm body hay tra dữ liệu", async (_name, userId) => {
    const res = await post(action, userId, ticketId, { khongHopLe: true });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(log).toEqual([]);
  });

  it("ticket không tồn tại: 404, không ghi", async () => {
    const res = await post(action, AGENT_A, "999", body);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(wrote()).toBe(false);
  });

  it("ticket của Agent khác (ngoài phạm vi đọc): 404, không mở giao dịch", async () => {
    const res = await post(action, AGENT_A, "203", body);
    expect(res.status).toBe(404);
    expect(log).toEqual(["readable"]);
  });

  it("ticket chờ duyệt (ngoài phạm vi đọc): 404", async () => {
    const res = await post(action, AGENT_A, "205", body);
    expect(res.status).toBe(404);
    expect(wrote()).toBe(false);
  });

  it("ứng viên chưa giao cho mình (thấy nhưng không phụ trách): 403, không ghi, rollback", async () => {
    const res = await post(action, AGENT_A, "204", body);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(wrote()).toBe(false);
    expect(log.at(-1)).toBe("rollback");
  });

  it("Agent bị vô hiệu hóa sau khi qua xác thực: 403, không ghi", async () => {
    users[AGENT_A] = { role: "AGENT", status: "INACTIVE" };
    const res = await post(action, AGENT_A, ticketId, body);
    expect(res.status).toBe(403);
    expect(wrote()).toBe(false);
  });

  it("ID không hợp lệ: 400 trước khi tra dữ liệu", async () => {
    const res = await post(action, AGENT_A, "abc", body);
    expect(res.status).toBe(400);
    expect(log).toEqual([]);
  });
});

describe("thứ tự khóa", () => {
  it("khóa ticket rồi Agent rồi chu kỳ; không ghi trước khi qua mọi kiểm tra", async () => {
    const res = await post("start", AGENT_A, "201");
    expect(res.status).toBe(409);
    expect(log).toEqual(["readable", "begin", "lockTicket", "lockAgent", "rollback"]);
  });
});

describe("POST …/start", () => {
  it("OPEN → IN_PROGRESS: 200, đúng ba trường, một mốc thời gian, sự kiện STATUS_CHANGED", async () => {
    const res = await post("start", AGENT_A, "202", {});
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(TRANSITION_KEYS);
    expect(res.body.data).toMatchObject({ ticketId: "202", processingStatus: "IN_PROGRESS" });
    expect(state.tickets["202"]?.processing).toBe("IN_PROGRESS");
    expect(state.events).toEqual([
      {
        ticketId: "202",
        actorId: AGENT_A,
        at: new Date(res.body.data.occurredAt),
        eventType: "STATUS_CHANGED",
        visibility: "CUSTOMER_VISIBLE",
        beforeData: { processingStatus: "OPEN" },
        afterData: { processingStatus: "IN_PROGRESS" },
      },
    ]);
    // Start không hoàn tất SLA nào, không tạo tin nhắn.
    expect(state.messages).toEqual([]);
    expect(cycleRow("202", "FIRST_RESPONSE").completedAt).toBeNull();
    expect(log.at(-1)).toBe("commit");
  });

  it.each([
    ["IN_PROGRESS", "201"],
    ["WAITING_FOR_CUSTOMER", "208"],
  ])("ticket đang %s: 409 STATE_CONFLICT, không ghi", async (_status, ticketId) => {
    const res = await post("start", AGENT_A, ticketId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(wrote()).toBe(false);
  });

  it("body có trường lạ: 422, không tra dữ liệu", async () => {
    const res = await post("start", AGENT_A, "202", { agentId: AGENT_B });
    expect(res.status).toBe(422);
    expect(log).toEqual([]);
  });

  it("cập nhật có điều kiện không khớp dòng nào dù đã giữ khóa: 409 và rollback", async () => {
    transitionMisses = true;
    const res = await post("start", AGENT_A, "202");
    expect(res.status).toBe(409);
    expect(state.tickets["202"]?.processing).toBe("OPEN");
    expect(state.events).toEqual([]);
    expect(log.at(-1)).toBe("rollback");
  });

  it("lỗi khi ghi sự kiện: 500 đã lọc, trạng thái ticket không đổi", async () => {
    eventsError = new Error("INSERT ticket_events: bí mật");
    const res = await post("start", AGENT_A, "202");
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(state.tickets["202"]?.processing).toBe("OPEN");
    expect(log.at(-1)).toBe("rollback");
  });
});

describe("POST …/resolve: kiểm tra đầu vào", () => {
  it.each([
    ["thiếu summary", {}],
    ["summary rỗng", { summary: "" }],
    ["summary chỉ có khoảng trắng", { summary: "   " }],
    ["summary không phải chuỗi", { summary: 5 }],
    ["summary quá 4000 ký tự", { summary: "a".repeat(4001) }],
    ["trường lạ", { summary: "Đã sửa.", messageId: "1" }],
  ])("%s: 422, không tra dữ liệu", async (_name, body) => {
    const res = await post("resolve", AGENT_A, "201", body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(log).toEqual([]);
  });

  it("summary đúng 4000 ký tự được nhận và đã trim", async () => {
    const res = await post("resolve", AGENT_A, "201", { summary: `  ${"a".repeat(4000)}  ` });
    expect(res.status).toBe(200);
    expect(state.messages[0]?.body).toHaveLength(4000);
  });

  it.each([
    ["OPEN", "202"],
    ["WAITING_FOR_CUSTOMER", "208"],
  ])("ticket đang %s (không chuyển thẳng sang RESOLVED): 409, không ghi", async (_status, ticketId) => {
    const res = await post("resolve", AGENT_A, ticketId, { summary: "Đã sửa." });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(wrote()).toBe(false);
  });
});

describe("POST …/resolve: SLA", () => {
  it("trước hạn: cả hai MET, tóm tắt là phản hồi đầu tiên, sự kiện TICKET_RESOLVED tham chiếu tin nhắn", async () => {
    const res = await post("resolve", AGENT_A, "201", { summary: "  Đã sửa lỗi xuất báo cáo.  " });
    expect(res.status).toBe(200);
    const { data } = res.body;
    expect(Object.keys(data).sort()).toEqual(["messageId", "occurredAt", "processingStatus", "sla", "ticketId"]);
    expect(data).toMatchObject({ ticketId: "201", processingStatus: "RESOLVED", messageId: "1000" });
    const occurredAt = new Date(data.occurredAt);

    expect(state.messages).toEqual([
      { id: "1000", ticketId: "201", authorId: AGENT_A, body: "Đã sửa lỗi xuất báo cáo.", at: occurredAt },
    ]);
    const first = cycleRow("201", "FIRST_RESPONSE");
    const resolution = cycleRow("201", "RESOLUTION");
    expect(first).toMatchObject({ status: "MET", completedAt: occurredAt, breachedAt: null, qualifying: "1000" });
    expect(resolution).toMatchObject({ status: "MET", completedAt: occurredAt, breachedAt: null, qualifying: null });
    expect(state.tickets["201"]?.processing).toBe("RESOLVED");

    expect(state.events).toEqual([
      {
        ticketId: "201",
        actorId: AGENT_A,
        at: occurredAt,
        eventType: "TICKET_RESOLVED",
        visibility: "CUSTOMER_VISIBLE",
        relatedMessageId: "1000",
        beforeData: { processingStatus: "IN_PROGRESS" },
        afterData: { processingStatus: "RESOLVED" },
      },
    ]);
    expect(data.sla.map((cycle: { type: string; status: string }) => [cycle.type, cycle.status])).toEqual([
      ["FIRST_RESPONSE", "MET"],
      ["RESOLUTION", "MET"],
    ]);
    // Không trả pausedAt khi chu kỳ không PAUSED, không trả trường nội bộ.
    for (const cycle of data.sla) {
      expect(Object.keys(cycle).sort()).toEqual([
        "breachedAt",
        "completedAt",
        "dueAt",
        "startedAt",
        "status",
        "targetMinutes",
        "type",
      ]);
    }
    expect(log.at(-1)).toBe("commit");
  });

  it("hoàn tất đúng hạn (bằng due_at): MET", async () => {
    step = 0;
    const res = await post("resolve", AGENT_A, "210", { summary: "Đã sửa." });
    expect(res.status).toBe(200);
    expect(cycleRow("210", "FIRST_RESPONSE")).toMatchObject({ status: "MET", breachedAt: null });
    expect(cycleRow("210", "RESOLUTION")).toMatchObject({ status: "MET", breachedAt: null });
    expect(state.events.map((event) => event.eventType)).toEqual(["TICKET_RESOLVED"]);
  });

  it("hoàn tất sau hạn 1 ms: BREACHED, breached_at là mốc của thao tác, lưu thời điểm hoàn tất thực tế", async () => {
    step = 0;
    const res = await post("resolve", AGENT_A, "211", { summary: "Đã sửa." });
    expect(res.status).toBe(200);
    const occurredAt = new Date(res.body.data.occurredAt);
    for (const type of ["FIRST_RESPONSE", "RESOLUTION"] as const) {
      expect(cycleRow("211", type)).toMatchObject({ status: "BREACHED", completedAt: occurredAt, breachedAt: occurredAt });
    }
    expect(state.events.map((event) => [event.eventType, event.visibility])).toEqual([
      ["TICKET_RESOLVED", "CUSTOMER_VISIBLE"],
      ["SLA_BREACHED", "STAFF_ONLY"],
      ["SLA_BREACHED", "STAFF_ONLY"],
    ]);
  });

  it("quá hạn cả hai từ trước: ghi vi phạm lần đầu bằng một mốc, hạn gốc không bị dùng làm breached_at", async () => {
    const res = await post("resolve", AGENT_A, "206", { summary: "Đã sửa." });
    expect(res.status).toBe(200);
    const occurredAt = new Date(res.body.data.occurredAt);
    expect(cycleRow("206", "FIRST_RESPONSE")).toMatchObject({ status: "BREACHED", breachedAt: occurredAt });
    expect(cycleRow("206", "RESOLUTION")).toMatchObject({ status: "BREACHED", breachedAt: occurredAt });
    expect(state.events.filter((event) => event.eventType === "SLA_BREACHED")).toHaveLength(2);
    expect(state.events.every((event) => event.at.getTime() === occurredAt.getTime())).toBe(true);
  });

  it("First Response đã hoàn tất: giữ nguyên thời điểm và tin nhắn đáp ứng; Resolution đã BREACHED giữ breached_at", async () => {
    const res = await post("resolve", AGENT_A, "207", { summary: "Đã sửa." });
    expect(res.status).toBe(200);
    expect(cycleRow("207", "FIRST_RESPONSE")).toMatchObject({
      status: "MET",
      completedAt: at("06:30:00.000"),
      qualifying: "900",
    });
    expect(cycleRow("207", "RESOLUTION")).toMatchObject({
      status: "BREACHED",
      completedAt: new Date(res.body.data.occurredAt),
      breachedAt: at("07:45:00.000"),
    });
    // Không ghi lại First Response, không tạo SLA_BREACHED mới cho vi phạm đã có.
    expect(log).not.toContain("updateCycle:2071");
    expect(state.events.map((event) => event.eventType)).toEqual(["TICKET_RESOLVED"]);
  });

  it("chu kỳ SLA đã bị đổi giữa lúc khóa và lúc cập nhật (cập nhật có điều kiện không khớp): 409, rollback toàn bộ", async () => {
    // Mô phỏng: chu kỳ Resolution đã hoàn tất bởi yêu cầu khác nhưng bản đọc của service vẫn ACTIVE.
    const original = repository.inProcessingTransaction.bind(repository);
    const patched: TicketRepository = {
      ...repository,
      inProcessingTransaction: (run) =>
        original((ops) =>
          run({
            ...ops,
            async updateCycle(input) {
              if (input.cycleId === "2012") return false;
              return ops.updateCycle(input);
            },
          }),
        ),
    };
    const res = await request(
      createApp({
        authConfig: config,
        authRepository,
        slaRepository: unusedSlaRepository,
        ticketRepository: patched,
        now: () => NOW,
      }),
    )
      .post("/api/v1/tickets/201/resolve")
      .set("Authorization", await bearer(AGENT_A))
      .send({ summary: "Đã sửa." });
    expect(res.status).toBe(409);
    expect(state.tickets["201"]?.processing).toBe("IN_PROGRESS");
    expect(state.messages).toEqual([]);
    expect(cycleRow("201", "FIRST_RESPONSE").completedAt).toBeNull();
    expect(state.events).toEqual([]);
  });

  it("lỗi khi ghi sự kiện: rollback cả tin nhắn, SLA và trạng thái", async () => {
    eventsError = new Error("INSERT ticket_events: bí mật");
    const res = await post("resolve", AGENT_A, "201", { summary: "Đã sửa." });
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(state.tickets["201"]?.processing).toBe("IN_PROGRESS");
    expect(state.messages).toEqual([]);
    expect(cycleRow("201", "FIRST_RESPONSE")).toMatchObject({ status: "ACTIVE", completedAt: null, qualifying: null });
    expect(cycleRow("201", "RESOLUTION")).toMatchObject({ status: "ACTIVE", completedAt: null });
    expect(log.at(-1)).toBe("rollback");
  });
});

describe("POST …/resume", () => {
  it("đóng khoảng chờ, gia hạn due_at theo thời lượng đã chờ, PAUSED → ACTIVE, chỉ trả chu kỳ Resolution", async () => {
    step = 0; // đồng hồ cố định để kiểm số phút chính xác
    const res = await post("resume", AGENT_A, "208");
    expect(res.status).toBe(200);
    const { data } = res.body;
    expect(Object.keys(data).sort()).toEqual(["occurredAt", "processingStatus", "sla", "ticketId"]);
    expect(data).toMatchObject({ ticketId: "208", processingStatus: "IN_PROGRESS" });
    const occurredAt = new Date(data.occurredAt);
    expect(occurredAt.toISOString()).toBe("2026-12-06T08:00:00.000Z");

    // Chờ từ 07:00 đến 08:00 (1 giờ): hạn 10:00 thành 11:00.
    expect(cycleRow("208", "RESOLUTION")).toMatchObject({ status: "ACTIVE", dueAt: at("11:00:00.000"), breachedAt: null });
    expect(state.pauses.find((pause) => pause.id === "p208")?.resumedAt).toEqual(occurredAt);
    expect(state.tickets["208"]?.processing).toBe("IN_PROGRESS");
    // First Response không bị đụng tới.
    expect(cycleRow("208", "FIRST_RESPONSE")).toMatchObject({ status: "ACTIVE", dueAt: at("09:00:00.000") });

    expect(data.sla).toHaveLength(1);
    expect(data.sla[0]).toMatchObject({ type: "RESOLUTION", status: "ACTIVE", dueAt: "2026-12-06T11:00:00.000Z" });
    expect(data.sla[0]).not.toHaveProperty("pausedAt");
    expect(state.events.map((event) => [event.eventType, event.visibility])).toEqual([
      ["STATUS_CHANGED", "CUSTOMER_VISIBLE"],
      ["SLA_RESUMED", "CUSTOMER_VISIBLE"],
    ]);
    expect(state.messages).toEqual([]);
  });

  it("Resolution đã BREACHED trước khi chờ: vẫn đóng khoảng chờ và gia hạn, giữ BREACHED và breached_at", async () => {
    step = 0;
    const res = await post("resume", AGENT_A, "209");
    expect(res.status).toBe(200);
    // Chờ từ 07:40 đến 08:00 (20 phút): 07:30 thành 07:50.
    expect(cycleRow("209", "RESOLUTION")).toMatchObject({
      status: "BREACHED",
      dueAt: at("07:50:00.000"),
      breachedAt: at("07:20:00.000"),
    });
    expect(state.pauses.find((pause) => pause.id === "p209")?.resumedAt).not.toBeNull();
    expect(res.body.data.sla[0]).toMatchObject({ status: "BREACHED", breachedAt: "2026-12-06T07:20:00.000Z" });
    expect(state.events.filter((event) => event.eventType === "SLA_BREACHED")).toEqual([]);
  });

  it("gia hạn vượt giới hạn lưu trữ: 422, không ghi", async () => {
    const res = await post("resume", AGENT_A, "212");
    expect(res.status).toBe(422);
    expect(wrote()).toBe(false);
    expect(state.pauses.find((pause) => pause.id === "p212")?.resumedAt).toBeNull();
  });

  it.each([
    ["IN_PROGRESS", "201"],
    ["OPEN", "202"],
  ])("ticket đang %s: 409 STATE_CONFLICT, không ghi", async (_status, ticketId) => {
    const res = await post("resume", AGENT_A, ticketId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(wrote()).toBe(false);
  });

  it("thiếu khoảng tạm dừng đang mở dù ticket đang chờ (dữ liệu hỏng): 500 đã lọc, rollback", async () => {
    state.pauses = state.pauses.filter((pause) => pause.id !== "p208");
    const res = await post("resume", AGENT_A, "208");
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL_ERROR");
    expect(state.tickets["208"]?.processing).toBe("WAITING_FOR_CUSTOMER");
    expect(log.at(-1)).toBe("rollback");
  });

  it("lỗi khi ghi sự kiện: rollback cả khoảng chờ, hạn và trạng thái", async () => {
    eventsError = new Error("INSERT ticket_events: bí mật");
    const res = await post("resume", AGENT_A, "208");
    expect(res.status).toBe(500);
    expect(state.tickets["208"]?.processing).toBe("WAITING_FOR_CUSTOMER");
    expect(state.pauses.find((pause) => pause.id === "p208")?.resumedAt).toBeNull();
    expect(cycleRow("208", "RESOLUTION")).toMatchObject({ status: "PAUSED", dueAt: at("10:00:00.000") });
    expect(log.at(-1)).toBe("rollback");
  });
});

describe("POST …/wait-for-customer: kiểm tra đầu vào", () => {
  it.each([
    ["thiếu message", {}],
    ["message rỗng", { message: "" }],
    ["message chỉ có khoảng trắng", { message: "   " }],
    ["message không phải chuỗi", { message: 5 }],
    ["message quá 4000 ký tự", { message: "a".repeat(4001) }],
    ["trường lạ", { message: "Cần thêm thông tin.", summary: "x" }],
  ])("%s: 422, không tra dữ liệu", async (_name, body) => {
    const res = await post("wait-for-customer", AGENT_A, "201", body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(log).toEqual([]);
  });

  it.each([
    ["OPEN", "202"],
    ["WAITING_FOR_CUSTOMER", "208"],
  ])("ticket đang %s: 409 STATE_CONFLICT, không ghi", async (_status, ticketId) => {
    const res = await post("wait-for-customer", AGENT_A, ticketId, { message: "Cần thêm thông tin." });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(wrote()).toBe(false);
  });
});

describe("POST …/wait-for-customer", () => {
  it("còn hạn: PAUSED, mở đúng một khoảng chờ, lời nhắn là phản hồi đầu tiên, sự kiện và thông báo đúng", async () => {
    const res = await post("wait-for-customer", AGENT_A, "201", { message: "  Bạn gửi giúp tên báo cáo cần xuất.  " });
    expect(res.status).toBe(200);
    const { data } = res.body;
    expect(Object.keys(data).sort()).toEqual(["messageId", "occurredAt", "processingStatus", "sla", "ticketId"]);
    expect(data).toMatchObject({ ticketId: "201", processingStatus: "WAITING_FOR_CUSTOMER", messageId: "1000" });
    const occurredAt = new Date(data.occurredAt);

    expect(state.messages).toEqual([
      { id: "1000", ticketId: "201", authorId: AGENT_A, body: "Bạn gửi giúp tên báo cáo cần xuất.", at: occurredAt },
    ]);
    expect(state.tickets["201"]?.processing).toBe("WAITING_FOR_CUSTOMER");
    expect(cycleRow("201", "FIRST_RESPONSE")).toMatchObject({
      status: "MET",
      completedAt: occurredAt,
      breachedAt: null,
      qualifying: "1000",
    });
    // Resolution chỉ tạm dừng, chưa hoàn tất.
    expect(cycleRow("201", "RESOLUTION")).toMatchObject({
      status: "PAUSED",
      completedAt: null,
      breachedAt: null,
      dueAt: at("12:00:00.000"),
    });
    expect(state.pauses.filter((pause) => pause.cycleId === "2012" && pause.resumedAt === null)).toEqual([
      expect.objectContaining({ pausedAt: occurredAt }),
    ]);

    expect(state.events).toEqual([
      {
        ticketId: "201",
        actorId: AGENT_A,
        at: occurredAt,
        eventType: "STATUS_CHANGED",
        visibility: "CUSTOMER_VISIBLE",
        relatedMessageId: "1000",
        beforeData: { processingStatus: "IN_PROGRESS" },
        afterData: { processingStatus: "WAITING_FOR_CUSTOMER" },
      },
      {
        ticketId: "201",
        actorId: AGENT_A,
        at: occurredAt,
        eventType: "SLA_PAUSED",
        visibility: "CUSTOMER_VISIBLE",
        beforeData: { slaStatus: "ACTIVE" },
        afterData: { slaStatus: "PAUSED" },
      },
    ]);

    // Đúng một thông báo cho Customer gửi ticket, nội dung chung, không chép lời nhắn.
    expect(state.notifications).toEqual([
      {
        recipientId: CUSTOMER,
        ticketId: "201",
        eventType: "INFO_REQUESTED",
        title: "Yêu cầu hỗ trợ cần bổ sung thông tin",
        body: "Ticket #201 cần bạn bổ sung thông tin. Vui lòng xem lời nhắn trên ticket.",
        at: occurredAt,
      },
    ]);
    expect(JSON.stringify(state.notifications)).not.toContain("tên báo cáo cần xuất");

    // pausedAt chỉ có ở chu kỳ đang PAUSED.
    const [first, resolution] = data.sla;
    expect(first).toMatchObject({ type: "FIRST_RESPONSE", status: "MET" });
    expect(first).not.toHaveProperty("pausedAt");
    expect(resolution).toMatchObject({ type: "RESOLUTION", status: "PAUSED", pausedAt: occurredAt.toISOString() });
    expect(log.at(-1)).toBe("commit");
  });

  it("đúng hạn (bằng due_at): chưa vi phạm, Resolution PAUSED, First Response MET", async () => {
    step = 0;
    const res = await post("wait-for-customer", AGENT_A, "210", { message: "Cần thêm thông tin." });
    expect(res.status).toBe(200);
    expect(cycleRow("210", "FIRST_RESPONSE")).toMatchObject({ status: "MET", breachedAt: null });
    expect(cycleRow("210", "RESOLUTION")).toMatchObject({ status: "PAUSED", breachedAt: null });
    expect(state.events.map((event) => event.eventType)).toEqual(["STATUS_CHANGED", "SLA_PAUSED"]);
  });

  it("quá hạn 1 ms: đánh giá trước khi tạm dừng, BREACHED với breached_at là mốc của thao tác, vẫn mở khoảng chờ", async () => {
    step = 0;
    const res = await post("wait-for-customer", AGENT_A, "211", { message: "Cần thêm thông tin." });
    expect(res.status).toBe(200);
    const occurredAt = new Date(res.body.data.occurredAt);
    expect(cycleRow("211", "FIRST_RESPONSE")).toMatchObject({
      status: "BREACHED",
      completedAt: occurredAt,
      breachedAt: occurredAt,
    });
    // Resolution vi phạm nhưng chưa hoàn tất: completed_at còn trống.
    expect(cycleRow("211", "RESOLUTION")).toMatchObject({ status: "BREACHED", completedAt: null, breachedAt: occurredAt });
    expect(state.pauses.some((pause) => pause.cycleId === "2112" && pause.resumedAt === null)).toBe(true);
    expect(state.events.map((event) => [event.eventType, event.visibility])).toEqual([
      ["STATUS_CHANGED", "CUSTOMER_VISIBLE"],
      ["SLA_PAUSED", "CUSTOMER_VISIBLE"],
      ["SLA_BREACHED", "STAFF_ONLY"],
      ["SLA_BREACHED", "STAFF_ONLY"],
    ]);
    // Không có pausedAt khi chu kỳ BREACHED, dù khoảng chờ đang mở.
    expect(res.body.data.sla[1]).toMatchObject({ status: "BREACHED" });
    expect(res.body.data.sla[1]).not.toHaveProperty("pausedAt");
  });

  it("First Response đã hoàn tất và Resolution đã BREACHED: giữ nguyên cả hai, không SLA_BREACHED mới, vẫn mở khoảng chờ", async () => {
    const res = await post("wait-for-customer", AGENT_A, "207", { message: "Cần thêm thông tin." });
    expect(res.status).toBe(200);
    expect(cycleRow("207", "FIRST_RESPONSE")).toMatchObject({
      status: "MET",
      completedAt: at("06:30:00.000"),
      qualifying: "900",
    });
    expect(cycleRow("207", "RESOLUTION")).toMatchObject({
      status: "BREACHED",
      completedAt: null,
      breachedAt: at("07:45:00.000"),
    });
    expect(log).not.toContain("updateCycle:2071");
    expect(state.pauses.some((pause) => pause.cycleId === "2072" && pause.resumedAt === null)).toBe(true);
    expect(state.events.map((event) => event.eventType)).toEqual(["STATUS_CHANGED", "SLA_PAUSED"]);
    expect(state.notifications).toHaveLength(1);
  });

  it("lỗi khi ghi thông báo: rollback cả tin nhắn, SLA, khoảng chờ, sự kiện và trạng thái", async () => {
    notificationError = new Error("INSERT user_notifications: bí mật");
    const res = await post("wait-for-customer", AGENT_A, "201", { message: "Cần thêm thông tin." });
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(state.tickets["201"]?.processing).toBe("IN_PROGRESS");
    expect(state.messages).toEqual([]);
    expect(state.events).toEqual([]);
    expect(state.notifications).toEqual([]);
    expect(state.pauses.some((pause) => pause.cycleId === "2012")).toBe(false);
    expect(cycleRow("201", "FIRST_RESPONSE")).toMatchObject({ status: "ACTIVE", completedAt: null, qualifying: null });
    expect(cycleRow("201", "RESOLUTION")).toMatchObject({ status: "ACTIVE" });
    expect(log.at(-1)).toBe("rollback");
  });

  it("còn khoảng tạm dừng mở dù ticket đang xử lý (dữ liệu hỏng): 500 đã lọc, rollback, không ghi", async () => {
    state.pauses.push({ id: "p-hong", cycleId: "2012", pausedAt: at("07:00:00.000"), resumedAt: null });
    const res = await post("wait-for-customer", AGENT_A, "201", { message: "Cần thêm thông tin." });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL_ERROR");
    expect(state.messages).toEqual([]);
    expect(log.at(-1)).toBe("rollback");
  });

  it("chờ rồi tiếp tục: hạn Resolution được gia hạn đúng thời gian đã chờ (vòng wait → resume)", async () => {
    step = 0;
    // Ticket 201 vào chờ lúc 08:00, sau đó dời đồng hồ 30 phút rồi resume.
    expect((await post("wait-for-customer", AGENT_A, "201", { message: "Cần thêm thông tin." })).status).toBe(200);
    clock = 30 * 60_000;
    const res = await post("resume", AGENT_A, "201");
    expect(res.status).toBe(200);
    expect(cycleRow("201", "RESOLUTION")).toMatchObject({ status: "ACTIVE", dueAt: at("12:30:00.000") });
    expect(state.tickets["201"]?.processing).toBe("IN_PROGRESS");
  });
});

describe("POST …/close", () => {
  it("thiếu token: 401, không mở giao dịch", async () => {
    const res = await post("close", null, "213");
    expect(res.status).toBe(401);
    expect(log).toEqual([]);
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Agent đang phụ trách", AGENT_A],
  ])("%s: 403 trước khi tra dữ liệu", async (_name, userId) => {
    const res = await post("close", userId, "213", { khongHopLe: true });
    expect(res.status).toBe(403);
    expect(log).toEqual([]);
  });

  it("body có trường lạ: 422; ID sai: 400", async () => {
    expect((await post("close", ADMIN, "213", { reason: "x" })).status).toBe(422);
    expect((await post("close", ADMIN, "abc")).status).toBe(400);
    expect(log).toEqual([]);
  });

  it("ticket không tồn tại: 404, không ghi", async () => {
    const res = await post("close", ADMIN, "999");
    expect(res.status).toBe(404);
    expect(wrote()).toBe(false);
  });

  it.each([
    ["OPEN", "202"],
    ["IN_PROGRESS", "201"],
    ["WAITING_FOR_CUSTOMER", "208"],
    ["CLOSED", "215"],
    ["PENDING_REVIEW", "205"],
  ])("ticket đang %s: 409 STATE_CONFLICT, không ghi", async (_status, ticketId) => {
    const res = await post("close", ADMIN, ticketId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(wrote()).toBe(false);
  });

  it("RESOLVED nhưng chưa có tóm tắt công khai: 409, không ghi", async () => {
    const res = await post("close", ADMIN, "214");
    expect(res.status).toBe(409);
    expect(wrote()).toBe(false);
    expect(state.tickets["214"]?.processing).toBe("RESOLVED");
  });

  it("RESOLVED có tóm tắt: CLOSED, sự kiện TICKET_CLOSED, đúng một thông báo cho Customer, SLA giữ nguyên", async () => {
    const slaBefore = structuredClone(state.cycles.filter((cycle) => cycle.ticketId === "213"));
    const res = await post("close", ADMIN, "213", {});
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(TRANSITION_KEYS);
    expect(res.body.data).toMatchObject({ ticketId: "213", processingStatus: "CLOSED" });
    const occurredAt = new Date(res.body.data.occurredAt);

    expect(state.tickets["213"]?.processing).toBe("CLOSED");
    expect(state.events.filter((event) => event.eventType === "TICKET_CLOSED")).toEqual([
      {
        ticketId: "213",
        actorId: ADMIN,
        at: occurredAt,
        eventType: "TICKET_CLOSED",
        visibility: "CUSTOMER_VISIBLE",
        beforeData: { processingStatus: "RESOLVED" },
        afterData: { processingStatus: "CLOSED" },
      },
    ]);
    expect(state.notifications).toEqual([
      {
        recipientId: CUSTOMER,
        ticketId: "213",
        eventType: "TICKET_CLOSED",
        title: "Ticket đã đóng",
        body: "Ticket #213 đã được xử lý xong. Xem tóm tắt trong ticket.",
        at: occurredAt,
      },
    ]);
    expect(state.cycles.filter((cycle) => cycle.ticketId === "213")).toEqual(slaBefore);
    expect(state.messages).toEqual([]);
    expect(log.at(-1)).toBe("commit");

    // Đóng lần hai: ticket đã CLOSED.
    const again = await post("close", ADMIN, "213");
    expect(again.status).toBe(409);
    expect(state.notifications).toHaveLength(1);
  });

  it("lỗi khi ghi thông báo bắt buộc: 500 đã lọc, rollback trạng thái và sự kiện", async () => {
    notificationError = new Error("INSERT user_notifications: bí mật");
    const res = await post("close", ADMIN, "213");
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(state.tickets["213"]?.processing).toBe("RESOLVED");
    expect(state.events.filter((event) => event.eventType === "TICKET_CLOSED")).toEqual([]);
    expect(state.notifications).toEqual([]);
    expect(log.at(-1)).toBe("rollback");
  });

  it("cập nhật có điều kiện không khớp dòng nào dù đã giữ khóa: 409 và rollback", async () => {
    transitionMisses = true;
    const res = await post("close", ADMIN, "213");
    expect(res.status).toBe(409);
    expect(state.tickets["213"]?.processing).toBe("RESOLVED");
    expect(log.at(-1)).toBe("rollback");
  });
});

describe.each([
  ["messages", "PUBLIC"],
  ["internal-notes", "INTERNAL"],
] as const)("POST …/%s: xác thực và kiểm tra đầu vào", (action, visibility) => {
  it("thiếu token: 401", async () => {
    expect((await post(action, null, "201", { body: "Nội dung." })).status).toBe(401);
    expect(log).toEqual([]);
  });

  it.each([
    ["thiếu body", {}],
    ["body rỗng", { body: "" }],
    ["body chỉ có khoảng trắng", { body: "   " }],
    ["body không phải chuỗi", { body: 5 }],
    ["body quá 4000 ký tự", { body: "a".repeat(4001) }],
    ["trường lạ (visibility)", { body: "Nội dung.", visibility }],
    ["trường lạ (authorId)", { body: "Nội dung.", authorId: AGENT_B }],
  ])("%s: 422, không tra dữ liệu", async (_name, body) => {
    const res = await post(action, AGENT_A, "201", body);
    expect(res.status).toBe(422);
    expect(log).toEqual([]);
  });

  it("body đúng 4000 ký tự được nhận và đã trim; ID sai: 400", async () => {
    const ok = await post(action, ADMIN, "201", { body: `  ${"a".repeat(4000)}  ` });
    expect(ok.status).toBe(201);
    expect(state.messages[0]?.body).toHaveLength(4000);
    expect((await post(action, ADMIN, "abc", { body: "Nội dung." })).status).toBe(400);
  });

  it("ticket không tồn tại: 404", async () => {
    const res = await post(action, ADMIN, "999", { body: "Nội dung." });
    expect(res.status).toBe(404);
    expect(wrote()).toBe(false);
  });

  it.each([
    ["RESOLVED", "213"],
    ["CLOSED", "215"],
    ["PENDING_REVIEW", "205"],
  ])("Admin trên ticket %s: 409 STATE_CONFLICT, không ghi", async (_status, ticketId) => {
    const res = await post(action, ADMIN, ticketId, { body: "Nội dung." });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(wrote()).toBe(false);
  });

  it("lỗi khi ghi sự kiện: 500 đã lọc, rollback cả tin nhắn", async () => {
    eventsError = new Error("INSERT ticket_events: bí mật");
    const res = await post(action, ADMIN, "201", { body: "Nội dung." });
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(state.messages).toEqual([]);
    expect(log.at(-1)).toBe("rollback");
  });
});

const MESSAGE_KEYS = ["author", "body", "createdAt", "id", "ticketId", "visibility"];

describe("POST …/messages: phân quyền theo vai trò", () => {
  it.each([
    ["OPEN", "202"],
    ["IN_PROGRESS", "201"],
    ["WAITING_FOR_CUSTOMER", "208"],
  ])("Customer sở hữu gửi tin PUBLIC khi ticket %s: 201, sự kiện PUBLIC_REPLY_ADDED, không hoàn tất SLA", async (_status, ticketId) => {
    const res = await post("messages", CUSTOMER, ticketId, { body: "  Em gửi thêm thông tin.  " });
    expect(res.status).toBe(201);
    expect(Object.keys(res.body.data).sort()).toEqual(MESSAGE_KEYS);
    expect(res.body.data).toMatchObject({
      ticketId,
      body: "Em gửi thêm thông tin.",
      visibility: "PUBLIC",
      author: { role: "CUSTOMER" },
    });
    const [event] = state.events.filter((item) => item.ticketId === ticketId);
    expect(event).toMatchObject({
      eventType: "PUBLIC_REPLY_ADDED",
      visibility: "CUSTOMER_VISIBLE",
      actorId: CUSTOMER,
      relatedMessageId: res.body.data.id,
      at: new Date(res.body.data.createdAt),
    });
    expect(cycleRow(ticketId, "FIRST_RESPONSE")).toMatchObject({ status: "ACTIVE", completedAt: null, qualifying: null });
    expect(state.notifications).toEqual([]);
    // Customer gửi tin không đổi trạng thái ticket: chỉ Agent phụ trách mới resume.
    expect(state.tickets[ticketId]?.processing).toBe(ticketId === "202" ? "OPEN" : ticketId === "201" ? "IN_PROGRESS" : "WAITING_FOR_CUSTOMER");
  });

  it("Customer không sở hữu ticket: 404, không ghi; Customer trên ticket RESOLVED hoặc chờ duyệt: 409", async () => {
    const other = await post("messages", CUSTOMER_B, "201", { body: "Nội dung." });
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe("NOT_FOUND");
    expect(wrote()).toBe(false);
    expect((await post("messages", CUSTOMER, "213", { body: "Nội dung." })).status).toBe(409);
    expect((await post("messages", CUSTOMER, "205", { body: "Nội dung." })).status).toBe(409);
    expect(state.messages).toEqual([]);
  });

  it("Customer không được ghi chú nội bộ: 403 trước khi kiểm body hay tra dữ liệu", async () => {
    const res = await post("internal-notes", CUSTOMER, "201", { khongHopLe: true });
    expect(res.status).toBe(403);
    expect(log).toEqual([]);
  });

  it("Admin gửi tin PUBLIC: 201 và không hoàn tất First Response", async () => {
    const res = await post("messages", ADMIN, "201", { body: "Admin hỗ trợ thêm." });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ visibility: "PUBLIC", author: { role: "ADMIN" } });
    expect(cycleRow("201", "FIRST_RESPONSE")).toMatchObject({ status: "ACTIVE", completedAt: null, qualifying: null });
    expect(log).not.toContain("lockCycle:FIRST_RESPONSE");
  });

  it("Admin ghi chú nội bộ: 201 INTERNAL, sự kiện INTERNAL_NOTE_ADDED chỉ dành cho nhân viên", async () => {
    const res = await post("internal-notes", ADMIN, "208", { body: "Ghi chú cho đội." });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ visibility: "INTERNAL", body: "Ghi chú cho đội.", author: { role: "ADMIN" } });
    const [event] = state.events.filter((item) => item.ticketId === "208");
    expect(event).toMatchObject({
      eventType: "INTERNAL_NOTE_ADDED",
      visibility: "STAFF_ONLY",
      relatedMessageId: res.body.data.id,
    });
    expect(state.visibilities[res.body.data.id]).toBe("INTERNAL");
    expect(cycleRow("208", "FIRST_RESPONSE").completedAt).toBeNull();
  });

  it("Agent phụ trách gửi tin PUBLIC đầu tiên: hoàn tất First Response bằng tin đó; tin sau giữ nguyên bằng chứng đầu", async () => {
    const first = await post("messages", AGENT_A, "201", { body: "Đã tiếp nhận, đang kiểm tra." });
    expect(first.status).toBe(201);
    expect(first.body.data.author.role).toBe("AGENT");
    const occurredAt = new Date(first.body.data.createdAt);
    expect(cycleRow("201", "FIRST_RESPONSE")).toMatchObject({
      status: "MET",
      completedAt: occurredAt,
      breachedAt: null,
      qualifying: first.body.data.id,
    });
    expect(state.events.map((event) => event.eventType)).toEqual(["PUBLIC_REPLY_ADDED"]);

    const second = await post("messages", AGENT_A, "201", { body: "Cập nhật thêm." });
    expect(second.status).toBe(201);
    expect(cycleRow("201", "FIRST_RESPONSE")).toMatchObject({ completedAt: occurredAt, qualifying: first.body.data.id });
    // Resolution không bị đụng tới.
    expect(cycleRow("201", "RESOLUTION")).toMatchObject({ status: "ACTIVE", completedAt: null });
  });

  it("Agent phản hồi sau hạn First Response: BREACHED với breached_at là mốc thao tác, ghi SLA_BREACHED STAFF_ONLY", async () => {
    const res = await post("messages", AGENT_A, "206", { body: "Xin lỗi vì phản hồi chậm." });
    expect(res.status).toBe(201);
    const occurredAt = new Date(res.body.data.createdAt);
    expect(cycleRow("206", "FIRST_RESPONSE")).toMatchObject({
      status: "BREACHED",
      completedAt: occurredAt,
      breachedAt: occurredAt,
      qualifying: res.body.data.id,
    });
    expect(state.events.map((event) => [event.eventType, event.visibility])).toEqual([
      ["PUBLIC_REPLY_ADDED", "CUSTOMER_VISIBLE"],
      ["SLA_BREACHED", "STAFF_ONLY"],
    ]);
    // Resolution chưa hoàn tất nên không bị ghi vi phạm ở đây.
    expect(cycleRow("206", "RESOLUTION")).toMatchObject({ status: "ACTIVE", breachedAt: null });
  });

  it("Agent ghi chú nội bộ: không hoàn tất First Response", async () => {
    const res = await post("internal-notes", AGENT_A, "201", { body: "Đã tái hiện lỗi." });
    expect(res.status).toBe(201);
    expect(res.body.data.visibility).toBe("INTERNAL");
    expect(cycleRow("201", "FIRST_RESPONSE")).toMatchObject({ status: "ACTIVE", completedAt: null, qualifying: null });
    expect(log).not.toContain("lockCycle:FIRST_RESPONSE");
  });

  it("Agent: ứng viên chưa giao 403, ticket của Agent khác 404, bị vô hiệu hóa 403, ticket đã RESOLVED 409; không ghi", async () => {
    const candidate = await post("messages", AGENT_A, "204", { body: "Nội dung." });
    expect(candidate.status).toBe(403);
    expect(candidate.body.error.code).toBe("FORBIDDEN");
    expect((await post("messages", AGENT_A, "203", { body: "Nội dung." })).status).toBe(404);
    expect((await post("internal-notes", AGENT_A, "204", { body: "Nội dung." })).status).toBe(403);
    expect((await post("messages", AGENT_A, "213", { body: "Nội dung." })).status).toBe(409);
    users[AGENT_A] = { role: "AGENT", status: "INACTIVE" };
    expect((await post("messages", AGENT_A, "201", { body: "Nội dung." })).status).toBe(403);
    expect(state.messages).toEqual([]);
    expect(state.events.filter((event) => event.ticketId !== "213")).toEqual([]);
  });
});
