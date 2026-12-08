// Mức kiểm: API trong tiến trình (supertest trên createApp thật, JWT thật) cho phần ĐỌC của nhóm B, C:
// GET messages, GET events, GET/PUT notifications. Repository là bản giả ghi lại viewer và query nhận được.
// Điều kiện lọc theo quyền trong truy vấn SQL được kiểm trên MySQL ở test/db/ticket-processing-api.test.ts (chưa chạy).
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type {
  EventPage,
  EventRecord,
  MessagePage,
  MessageRecord,
  NotificationListQuery,
  NotificationPage,
  NotificationRecord,
  PageQuery,
  TicketRepository,
  Viewer,
} from "../../src/modules/tickets/ticket.repository.js";
import type { Role } from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { unusedSlaRepository, unusedTicketRepository } from "../support/app-deps.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T08:00:00.000Z");
const CUSTOMER = "1";
const AGENT = "3";
const ADMIN = "4";
const ACCOUNTS: Record<string, Role> = { [CUSTOMER]: "CUSTOMER", [AGENT]: "AGENT", [ADMIN]: "ADMIN" };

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

const message = (id: string, visibility: "PUBLIC" | "INTERNAL"): MessageRecord => ({
  id,
  ticketId: "10",
  body: `Nội dung ${id}`,
  visibility,
  createdAt: new Date("2026-12-05T10:00:00.000Z"),
  author: { fullName: "Người gửi", role: "AGENT" },
});

const event = (id: string, overrides: Partial<EventRecord> = {}): EventRecord => ({
  id,
  eventType: "STATUS_CHANGED",
  visibility: "CUSTOMER_VISIBLE",
  createdAt: new Date("2026-12-05T10:00:00.000Z"),
  relatedMessageId: null,
  relatedMessageVisibility: null,
  beforeData: { processingStatus: "OPEN" },
  afterData: { processingStatus: "IN_PROGRESS", secret: "khong-duoc-lo" },
  ...overrides,
});

const notification = (id: string, overrides: Partial<NotificationRecord> = {}): NotificationRecord => ({
  id,
  eventType: "INTAKE_ACCEPTED",
  title: "Ticket đã được chấp nhận",
  body: "Nội dung thông báo",
  ticketId: "10",
  readAt: null,
  createdAt: new Date("2026-12-05T10:00:00.000Z"),
  ...overrides,
});

let messageCalls: { ticketId: string; viewer: Viewer; query: PageQuery }[];
let eventCalls: { ticketId: string; viewer: Viewer; query: PageQuery }[];
let notificationCalls: { viewer: Viewer; query: NotificationListQuery }[];
let readCalls: { viewer: Viewer; id: string; at: Date }[];
let messagePage: MessagePage | null;
let eventPage: EventPage | null;
let notificationPage: NotificationPage;
let readResult: NotificationRecord | null;

const repository = (): TicketRepository => ({
  ...unusedTicketRepository,
  async findMessagePage(ticketId, viewer, query) {
    messageCalls.push({ ticketId, viewer, query });
    return messagePage;
  },
  async findEventPage(ticketId, viewer, query) {
    eventCalls.push({ ticketId, viewer, query });
    return eventPage;
  },
  async findNotificationPage(viewer, query) {
    notificationCalls.push({ viewer, query });
    return notificationPage;
  },
  async markNotificationRead(viewer, id, at) {
    readCalls.push({ viewer, id, at });
    return readResult;
  },
});

const app = () =>
  createApp({ authConfig: config, authRepository, slaRepository: unusedSlaRepository, ticketRepository: repository(), now: () => NOW });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;
const get = async (userId: string, path: string) => request(app()).get(`/api/v1${path}`).set("Authorization", await bearer(userId));
const put = async (userId: string, path: string, body: unknown = {}) =>
  request(app()).put(`/api/v1${path}`).set("Authorization", await bearer(userId)).send(body as object);

beforeEach(() => {
  messageCalls = [];
  eventCalls = [];
  notificationCalls = [];
  readCalls = [];
  messagePage = { items: [message("1", "PUBLIC")], total: 1 };
  eventPage = { items: [event("1")], total: 1 };
  notificationPage = { items: [notification("1")], total: 1 };
  readResult = notification("1", { readAt: NOW });
});

describe("GET /tickets/:id/messages", () => {
  it("không token trả 401, không gọi repository", async () => {
    const response = await request(app()).get("/api/v1/tickets/10/messages");
    expect(response.status).toBe(401);
    expect(messageCalls).toEqual([]);
  });

  it("truyền viewer lấy từ token và phân trang mặc định; trả envelope data + pagination", async () => {
    const response = await get(CUSTOMER, "/tickets/10/messages");

    expect(response.status).toBe(200);
    expect(messageCalls).toEqual([{ ticketId: "10", viewer: { role: "CUSTOMER", userId: CUSTOMER }, query: { page: 1, pageSize: 20 } }]);
    expect(response.body.pagination).toEqual({ page: 1, pageSize: 20, total: 1 });
    expect(response.body.data[0]).toEqual({
      id: "1",
      ticketId: "10",
      body: "Nội dung 1",
      visibility: "PUBLIC",
      createdAt: "2026-12-05T10:00:00.000Z",
      author: { fullName: "Người gửi", role: "AGENT" },
    });
  });

  it("Agent và Admin nhận cả tin INTERNAL; total do repository trả (đã lọc theo quyền)", async () => {
    messagePage = { items: [message("2", "INTERNAL"), message("1", "PUBLIC")], total: 2 };

    for (const user of [AGENT, ADMIN]) {
      const response = await get(user, "/tickets/10/messages?page=1&pageSize=5");
      expect(response.status).toBe(200);
      expect(response.body.data.map((item: { visibility: string }) => item.visibility)).toEqual(["INTERNAL", "PUBLIC"]);
      expect(response.body.pagination).toEqual({ page: 1, pageSize: 5, total: 2 });
    }
  });

  it("phòng thủ nhiều lớp: nếu tin INTERNAL lọt tới Customer thì trả 500, không lộ nội dung", async () => {
    messagePage = { items: [message("2", "INTERNAL")], total: 1 };

    const response = await get(CUSTOMER, "/tickets/10/messages");

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain("Nội dung 2");
  });

  it("ticket ngoài phạm vi đọc (repository trả null) che thành 404", async () => {
    messagePage = null;

    const response = await get(CUSTOMER, "/tickets/10/messages");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("query sai trả 400, ID sai trả 400, không gọi repository", async () => {
    expect((await get(ADMIN, "/tickets/10/messages?pageSize=1000")).status).toBe(400);
    expect((await get(ADMIN, "/tickets/10/messages?sort=x")).status).toBe(400);
    expect((await get(ADMIN, "/tickets/abc/messages")).status).toBe(400);
    expect(messageCalls).toEqual([]);
  });
});

describe("GET /tickets/:id/events", () => {
  it("Customer: chỉ trường cho phép, không lộ before/after data thô", async () => {
    const response = await get(CUSTOMER, "/tickets/10/events");

    expect(response.status).toBe(200);
    expect(eventCalls[0]?.viewer).toEqual({ role: "CUSTOMER", userId: CUSTOMER });
    expect(response.body.data[0]).toEqual({
      id: "1",
      eventType: "STATUS_CHANGED",
      createdAt: "2026-12-05T10:00:00.000Z",
      beforeStatus: "OPEN",
      afterStatus: "IN_PROGRESS",
    });
    expect(JSON.stringify(response.body)).not.toContain("khong-duoc-lo");
  });

  it("relatedMessageId chỉ trả khi người xem được đọc tin đó", async () => {
    eventPage = {
      items: [
        event("1", { eventType: "PUBLIC_REPLY_ADDED", relatedMessageId: "7", relatedMessageVisibility: "PUBLIC" }),
        event("2", { eventType: "PUBLIC_REPLY_ADDED", relatedMessageId: "8", relatedMessageVisibility: "INTERNAL" }),
      ],
      total: 2,
    };

    const customer = await get(CUSTOMER, "/tickets/10/events");
    expect(customer.body.data[0].relatedMessageId).toBe("7");
    expect(customer.body.data[1]).not.toHaveProperty("relatedMessageId");

    const admin = await get(ADMIN, "/tickets/10/events");
    expect(admin.body.data[1].relatedMessageId).toBe("8");
  });

  it("sự kiện STAFF_ONLY lọt tới Customer thì trả 500; Agent và Admin được xem", async () => {
    eventPage = { items: [event("3", { eventType: "INTERNAL_NOTE_ADDED", visibility: "STAFF_ONLY" })], total: 1 };

    expect((await get(CUSTOMER, "/tickets/10/events")).status).toBe(500);
    expect((await get(AGENT, "/tickets/10/events")).status).toBe(200);
    expect((await get(ADMIN, "/tickets/10/events")).status).toBe(200);
  });

  it("ngoài phạm vi: 404", async () => {
    eventPage = null;
    expect((await get(AGENT, "/tickets/10/events")).status).toBe(404);
  });
});

describe("GET /notifications", () => {
  it("chỉ truyền viewer của chính mình, mặc định unreadOnly=false, trang 1/20", async () => {
    const response = await get(CUSTOMER, "/notifications");

    expect(response.status).toBe(200);
    expect(notificationCalls).toEqual([
      { viewer: { role: "CUSTOMER", userId: CUSTOMER }, query: { page: 1, pageSize: 20, unreadOnly: false } },
    ]);
    expect(response.body.pagination).toEqual({ page: 1, pageSize: 20, total: 1 });
    expect(response.body.data[0]).toEqual({
      id: "1",
      eventType: "INTAKE_ACCEPTED",
      title: "Ticket đã được chấp nhận",
      body: "Nội dung thông báo",
      ticketId: "10",
      readAt: null,
      createdAt: "2026-12-05T10:00:00.000Z",
    });
    expect(response.body.data[0]).not.toHaveProperty("payload");
  });

  it("unreadOnly=true được chuyển xuống; giá trị khác true/false trả 400", async () => {
    await get(CUSTOMER, "/notifications?unreadOnly=true&page=2&pageSize=5");
    expect(notificationCalls[0]?.query).toEqual({ page: 2, pageSize: 5, unreadOnly: true });

    expect((await get(CUSTOMER, "/notifications?unreadOnly=yes")).status).toBe(400);
    expect((await get(CUSTOMER, "/notifications?sort=createdAt")).status).toBe(400);
    expect(notificationCalls).toHaveLength(1);
  });

  it("ticketId null được giữ nguyên khi người nhận không còn quyền xem ticket", async () => {
    notificationPage = { items: [notification("2", { ticketId: null })], total: 1 };

    const response = await get(CUSTOMER, "/notifications");

    expect(response.body.data[0].ticketId).toBeNull();
  });

  it("không token trả 401", async () => {
    expect((await request(app()).get("/api/v1/notifications")).status).toBe(401);
  });
});

describe("PUT /notifications/:id/read", () => {
  it("đánh dấu đã đọc: truyền viewer, id và thời điểm backend; trả thông báo", async () => {
    const response = await put(CUSTOMER, "/notifications/1/read");

    expect(response.status).toBe(200);
    expect(readCalls).toEqual([{ viewer: { role: "CUSTOMER", userId: CUSTOMER }, id: "1", at: NOW }]);
    expect(response.body.data.readAt).toBe("2026-12-06T08:00:00.000Z");
  });

  it("không tồn tại hoặc của người khác (repository trả null): 404", async () => {
    readResult = null;
    const response = await put(CUSTOMER, "/notifications/99/read");
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("ID sai trả 400; body có field lạ trả 422; không gọi repository", async () => {
    expect((await put(CUSTOMER, "/notifications/abc/read")).status).toBe(400);
    expect((await put(CUSTOMER, "/notifications/1/read", { readAt: "2020-01-01T00:00:00Z" })).status).toBe(422);
    expect(readCalls).toEqual([]);
  });
});
