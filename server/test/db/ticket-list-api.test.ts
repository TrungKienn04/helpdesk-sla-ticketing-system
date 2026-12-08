// Mức kiểm: GET /api/v1/tickets (hàng đợi Admin) qua createApp thật trên MySQL thật, đích helpdesk_test.
// Fixture và ticket được COMMIT thật rồi dọn theo ID (cùng cơ chế với tickets-api.test.ts). Không xóa theo tiền tố.
// Mọi assert về total dùng token duy nhất của lượt chạy trong q, nên đúng cả khi DB còn dòng khác.
// Giới hạn: một connection pool, không có ca ghi đồng thời, nên chưa chứng minh gì về snapshot RepeatableRead.
import { randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createSlaRepository } from "../../src/modules/sla/sla.repository.js";
import { createTicketRepository } from "../../src/modules/tickets/ticket.repository.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { connectTestDatabase } from "./helpers.js";
import {
  type Fixtures,
  type Registry,
  NOW,
  assertCleanSlate,
  cleanupFixtures,
  createFixtures,
  emptyRegistry,
} from "./ticket-fixtures.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});

const RUN = randomUUID().slice(0, 8);
const TOKEN = `g7-${RUN}`;
const MINUTE_MS = 60_000;
const BASE_TIME = NOW.getTime() - 24 * 60 * MINUTE_MS;

let client: PrismaClient;
let fx: Fixtures;
const registry: Registry = emptyRegistry();

interface Seeded {
  id: string;
  subject: string;
  kind: "PENDING" | "ACCEPTED" | "REJECTED";
  createdAt: Date;
  updatedAt: Date;
}
const seeded: Seeded[] = [];

const at = (minutes: number) => new Date(BASE_TIME + minutes * MINUTE_MS);

async function insertTicket(kind: Seeded["kind"], suffix: string, createdAt: Date, updatedAt: Date) {
  const subject = `${TOKEN} ${suffix}`;
  const accepted = kind === "ACCEPTED";
  const decided = kind !== "PENDING";
  const ticket = await client.ticket.create({
    data: {
      projectId: fx.projects.ok.id,
      requesterId: fx.customerA.id,
      createdByUserId: fx.customerA.id,
      subject,
      description: "Mô tả giả cho test danh sách.",
      intakeStatus: kind === "PENDING" ? "PENDING_REVIEW" : kind,
      createdAt,
      updatedAt,
      ...(accepted && {
        processingStatus: "OPEN" as const,
        priority: "HIGH" as const,
        slaPolicyId: fx.highPolicy.id,
        firstResponseTargetMinutes: 60,
        resolutionTargetMinutes: 480,
        acceptedAt: createdAt,
      }),
    },
  });
  registry.tickets.push(ticket.id);
  await client.ticketIntakeReview.create({
    data: {
      ticketId: ticket.id,
      proposedPriority: "HIGH",
      proposedSlaPolicyId: fx.highPolicy.id,
      proposedFirstResponseTargetMinutes: 60,
      proposedResolutionTargetMinutes: 480,
      ...(decided && { reviewedByUserId: fx.admin.id, reviewedAt: createdAt }),
      ...(kind === "REJECTED" && { rejectionReason: "Ngoài phạm vi hỗ trợ." }),
    },
  });
  const record: Seeded = { id: String(ticket.id), subject, kind, createdAt, updatedAt };
  seeded.push(record);
  return record;
}

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  await assertCleanSlate(client);
  fx = await createFixtures(client, registry);

  // Hai cặp trùng createdAt để kiểm phá hòa theo id. updatedAt đi ngược createdAt để sort hai cột khác nhau.
  await insertTicket("PENDING", "p1", at(10), at(90));
  await insertTicket("PENDING", "p2", at(10), at(80));
  await insertTicket("ACCEPTED", "a1", at(20), at(70));
  await insertTicket("ACCEPTED", "a2", at(30), at(60));
  await insertTicket("REJECTED", "r1", at(30), at(50));
  await insertTicket("REJECTED", "r2", at(40), at(40));
  await insertTicket("PENDING", "p3", at(50), at(30));
  // Chuỗi có ký tự wildcard của LIKE. 1000 và axb chỉ khớp nếu % và _ bị hiểu là wildcard.
  await insertTicket("PENDING", "tăng 100% xong", at(60), at(20));
  await insertTicket("PENDING", "tăng 1000 xong", at(61), at(19));
  await insertTicket("PENDING", "mã a_b", at(62), at(18));
  await insertTicket("PENDING", "mã axb", at(63), at(17));
  // Cặp đối chứng cho dấu \: chỉ subject có \ thật mới được khớp khi q chứa \.
  await insertTicket("PENDING", "đường dẫn c:\\temp", at(64), at(16));
  await insertTicket("PENDING", "đường dẫn c:temp", at(65), at(15));
});

afterAll(async () => {
  try {
    const report = await cleanupFixtures(client, registry);
    const leftovers = Object.entries(report.residual).filter(([, count]) => count > 0);
    if (report.failures.length > 0 || leftovers.length > 0) {
      throw new Error(
        `Dọn fixture chưa sạch. Lỗi: [${report.failures.join("; ")}]. Còn sót theo ID đã ghi: ${JSON.stringify(report.residual)}.`,
      );
    }
  } finally {
    await client?.$disconnect();
  }
});

const app = () =>
  createApp({
    authConfig: config,
    authRepository: createAuthRepository(client),
    slaRepository: createSlaRepository(client),
    ticketRepository: createTicketRepository(client),
    now: () => NOW,
  });

const tokenOf = async (userId: bigint) =>
  `Bearer ${await signAccessToken({ userId: String(userId), authVersion: 0 }, config, NOW)}`;

async function list(userId: bigint, query: Record<string, string | number>) {
  const params = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]));
  return request(app()).get(`/api/v1/tickets?${params.toString()}`).set("Authorization", await tokenOf(userId));
}

// Chỉ các ticket của lượt chạy này.
const mine = (extra: Record<string, string | number> = {}) => ({ q: TOKEN, pageSize: 100, ...extra });

const idsOf = (body: { data: { id: string }[] }) => body.data.map((item) => item.id);
const bySortKey = (field: "createdAt" | "updatedAt", direction: "asc" | "desc") =>
  [...seeded]
    .sort((a, b) => {
      const diff = a[field].getTime() - b[field].getTime();
      if (diff !== 0) return direction === "asc" ? diff : -diff;
      const idDiff = BigInt(a.id) < BigInt(b.id) ? -1 : 1;
      return direction === "asc" ? idDiff : -idDiff;
    })
    .map((item) => item.id);

describe("GET /tickets trên MySQL thật: Admin", () => {
  it("mặc định createdAt:desc, id giảm dần khi trùng createdAt, total khớp số ticket của lượt chạy", async () => {
    const response = await list(fx.admin.id, mine());

    expect(response.status).toBe(200);
    expect(response.body.pagination).toEqual({ page: 1, pageSize: 100, total: seeded.length });
    expect(idsOf(response.body)).toEqual(bySortKey("createdAt", "desc"));
  });

  it("mỗi mục có đúng 7 trường TicketSummary và ID là chuỗi", async () => {
    const response = await list(fx.admin.id, mine({ pageSize: 3 }));

    for (const item of response.body.data) {
      expect(Object.keys(item).sort()).toEqual(
        ["createdAt", "id", "intakeStatus", "priority", "processingStatus", "subject", "updatedAt"],
      );
      expect(typeof item.id).toBe("string");
      expect(item.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    }
    expect(JSON.stringify(response.body)).not.toMatch(/description|requesterId|assignedAgentId|Mô tả giả/);
  });

  it("ticket PENDING_REVIEW có priority và processingStatus là null, ticket ACCEPTED có giá trị chính thức", async () => {
    const pending = await list(fx.admin.id, mine({ intakeStatus: "PENDING_REVIEW" }));
    const accepted = await list(fx.admin.id, mine({ intakeStatus: "ACCEPTED" }));

    for (const item of pending.body.data) {
      expect(item).toMatchObject({ intakeStatus: "PENDING_REVIEW", processingStatus: null, priority: null });
    }
    for (const item of accepted.body.data) {
      expect(item).toMatchObject({ intakeStatus: "ACCEPTED", processingStatus: "OPEN", priority: "HIGH" });
    }
  });

  it.each(["createdAt:asc", "updatedAt:desc", "updatedAt:asc"] as const)("sort %s đúng thứ tự và phá hòa theo id", async (sort) => {
    const [field, direction] = sort.split(":") as ["createdAt" | "updatedAt", "asc" | "desc"];

    const response = await list(fx.admin.id, mine({ sort }));

    expect(response.status).toBe(200);
    expect(idsOf(response.body)).toEqual(bySortKey(field, direction));
  });

  it("lọc intakeStatus: total và danh sách cùng một điều kiện", async () => {
    for (const kind of ["PENDING", "ACCEPTED", "REJECTED"] as const) {
      const intakeStatus = kind === "PENDING" ? "PENDING_REVIEW" : kind;
      const expected = seeded.filter((item) => item.kind === kind).length;

      const response = await list(fx.admin.id, mine({ intakeStatus }));

      expect(response.body.pagination.total).toBe(expected);
      expect(response.body.data).toHaveLength(expected);
      expect(response.body.data.every((item: { intakeStatus: string }) => item.intakeStatus === intakeStatus)).toBe(true);
    }
  });

  it("kết hợp processingStatus và priority; bộ lọc không có kết quả trả total 0", async () => {
    const hit = await list(fx.admin.id, mine({ processingStatus: "OPEN", priority: "HIGH" }));
    expect(hit.body.pagination.total).toBe(seeded.filter((item) => item.kind === "ACCEPTED").length);

    const miss = await list(fx.admin.id, mine({ processingStatus: "CLOSED" }));
    expect(miss.status).toBe(200);
    expect(miss.body.data).toEqual([]);
    expect(miss.body.pagination.total).toBe(0);

    const none = await list(fx.admin.id, mine({ priority: "LOW" }));
    expect(none.body.pagination.total).toBe(0);
  });

  it("phân trang: ghép các trang bằng đúng danh sách đầy đủ, total không đổi giữa các trang, trang quá cuối rỗng", async () => {
    const expected = bySortKey("createdAt", "desc");
    const collected: string[] = [];
    const lastPage = Math.ceil(seeded.length / 3);
    for (let page = 1; page <= lastPage; page += 1) {
      const response = await list(fx.admin.id, mine({ pageSize: 3, page }));
      expect(response.body.pagination).toEqual({ page, pageSize: 3, total: seeded.length });
      collected.push(...idsOf(response.body));
    }
    expect(collected).toEqual(expected);

    const beyond = await list(fx.admin.id, mine({ pageSize: 3, page: lastPage + 1 }));
    expect(beyond.status).toBe(200);
    expect(beyond.body.data).toEqual([]);
    expect(beyond.body.pagination.total).toBe(seeded.length);
  });

  it("page đủ lớn để offset vượt phạm vi kỹ thuật bị 400 trước khi tới MySQL", async () => {
    const response = await list(fx.admin.id, mine({ pageSize: 100, page: 21474838 }));

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
  });

  it("offset lớn nhất được nhận vẫn chạy được trên MySQL và trả trang rỗng", async () => {
    // Kiểm giả định MAX_OFFSET = 2^31 - 1 có được Prisma và MySQL nhận. Nếu ca này lỗi, báo trước khi đổi ngưỡng.
    const response = await list(fx.admin.id, mine({ pageSize: 100, page: 21474837 }));

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([]);
    expect(response.body.pagination.total).toBe(seeded.length);
  });
});

describe("GET /tickets trên MySQL thật: tìm q theo chuỗi con của subject", () => {
  it("tìm theo chuỗi con, không phân biệt hoa thường", async () => {
    const response = await list(fx.admin.id, { q: `${TOKEN.toUpperCase()} P1`, pageSize: 100 });

    expect(response.status).toBe(200);
    expect(response.body.data.map((item: { subject: string }) => item.subject)).toEqual([`${TOKEN} p1`]);
  });

  it("ký tự % trong q được tìm như ký tự thường: '100%' chỉ khớp subject chứa đúng '100%'", async () => {
    const response = await list(fx.admin.id, { q: `${TOKEN} tăng 100%`, pageSize: 100 });

    expect(response.status).toBe(200);
    // Nếu Prisma diễn giải % là wildcard, kết quả sẽ có thêm '... 1000 xong'.
    expect(response.body.data.map((item: { subject: string }) => item.subject)).toEqual([`${TOKEN} tăng 100% xong`]);
    expect(response.body.pagination.total).toBe(1);
  });

  it("ký tự _ trong q được tìm như ký tự thường: 'a_b' không khớp 'axb'", async () => {
    const response = await list(fx.admin.id, { q: `${TOKEN} mã a_b`, pageSize: 100 });

    expect(response.status).toBe(200);
    // Nếu Prisma diễn giải _ là wildcard một ký tự, kết quả sẽ có thêm '... mã axb'.
    expect(response.body.data.map((item: { subject: string }) => item.subject)).toEqual([`${TOKEN} mã a_b`]);
    expect(response.body.pagination.total).toBe(1);
  });

  it("q chỉ gồm % không khớp mọi ticket của lượt chạy như wildcard", async () => {
    const response = await list(fx.admin.id, { q: `${TOKEN} %`, pageSize: 100 });

    expect(response.status).toBe(200);
    // Subject nào cũng có 'TOKEN ' nhưng không subject nào có '% ' ngay sau đó.
    expect(response.body.pagination.total).toBe(0);
  });

  it("ký tự \\ trong q được tìm như ký tự thường: 'c:\\temp' chỉ khớp subject có dấu \\ thật", async () => {
    const response = await list(fx.admin.id, { q: `${TOKEN} đường dẫn c:\\temp`, pageSize: 100 });

    expect(response.status).toBe(200);
    expect(response.body.data.map((item: { subject: string }) => item.subject)).toEqual([
      `${TOKEN} đường dẫn c:\\temp`,
    ]);
    expect(response.body.pagination.total).toBe(1);
  });

  it("q không có dấu \\ vẫn khớp cả hai subject đối chứng khi tìm phần chung", async () => {
    const response = await list(fx.admin.id, { q: `${TOKEN} đường dẫn c:`, pageSize: 100 });

    expect(response.status).toBe(200);
    expect(response.body.pagination.total).toBe(2);
  });
});

describe("GET /tickets trên MySQL thật: vai trò", () => {
  // Danh sách của Agent có suite riêng: ticket-agent-read-api.test.ts. Customer chỉ thấy ticket do chính mình gửi.
  it("Customer sở hữu thấy đúng ticket của mình; Customer khác nhận danh sách rỗng", async () => {
    const owner = await list(fx.customerA.id, mine());
    expect(owner.status).toBe(200);
    expect(owner.body.pagination.total).toBe(seeded.length);
    expect(idsOf(owner.body).sort()).toEqual(seeded.map((item) => item.id).sort());

    const other = await list(fx.customerB.id, mine());
    expect(other.status).toBe(200);
    expect(other.body.pagination.total).toBe(0);
    expect(other.body.data).toEqual([]);
    expect(JSON.stringify(other.body)).not.toContain(TOKEN);
  });

  it("Customer gửi relation hoặc query sai nhận 400 INVALID_REQUEST", async () => {
    for (const user of [fx.customerA, fx.customerB]) {
      for (const query of [{ relation: "CANDIDATE" }, { page: 0, sort: "bad" }] as Record<string, string | number>[]) {
        const response = await list(user.id, mine(query));
        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe("INVALID_REQUEST");
      }
    }
  });

  it("không có token trả 401", async () => {
    const response = await request(app()).get("/api/v1/tickets");

    expect(response.status).toBe(401);
  });
});

describe("GET /tickets trên MySQL thật: không ghi dữ liệu", () => {
  it("gọi danh sách không đổi số dòng ticket, review, event và thông báo", async () => {
    const counts = async () => ({
      tickets: await client.ticket.count(),
      reviews: await client.ticketIntakeReview.count(),
      events: await client.ticketEvent.count(),
      notifications: await client.userNotification.count(),
    });
    const before = await counts();

    await list(fx.admin.id, mine());
    await list(fx.admin.id, mine({ intakeStatus: "REJECTED", sort: "updatedAt:asc" }));

    expect(await counts()).toEqual(before);
  });
});
