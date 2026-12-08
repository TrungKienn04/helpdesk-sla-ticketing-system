import { HttpResponse, http } from "msw";

import type { AdminTicketDetail, AgentTicketDetail, Claim, ClaimStatus, IntakeStatus, Priority, SlaOption, SlaOptions, TicketDetail, TicketRelation } from "../api/types";
import { errorBody } from "./errors";
import { userForToken } from "./fixtures";

// Mô phỏng hợp đồng ticket cho test Node (docs/05 mục 11.2–11.3, theo handler của backend). Không phải backend.
const API = "*/api/v1";

// Mô phỏng công thức của backend để dựng bộ 41 mức cho test (client không tự tính).
export const targetMinutesFor = (base: number, percent: number) => Math.max(1, Math.floor((base * (100 + percent) + 50) / 100));
const buildOptions = (base: number): SlaOption[] => Array.from({ length: 41 }, (_, index) => ({ adjustmentPercent: index - 20, targetMinutes: targetMinutesFor(base, index - 20) }));

export const DEFAULT_TARGETS: Record<Priority, { fr: number; res: number }> = {
  LOW: { fr: 480, res: 2880 },
  MEDIUM: { fr: 240, res: 1440 },
  HIGH: { fr: 60, res: 480 },
  URGENT: { fr: 15, res: 240 },
};

export const slaOptionsFor = (priority: Priority, defaults = DEFAULT_TARGETS[priority]): SlaOptions => ({
  priority,
  defaults: { firstResponseTargetMinutes: defaults.fr, resolutionTargetMinutes: defaults.res },
  options: { firstResponseMinutes: buildOptions(defaults.fr), resolutionMinutes: buildOptions(defaults.res) },
});

export const slaState = { defaults: structuredClone(DEFAULT_TARGETS) as typeof DEFAULT_TARGETS, missing: new Set<Priority>() };

const baseTicket = (id: string, over: Partial<AdminTicketDetail> = {}): AdminTicketDetail => ({
  id,
  subject: `Ticket ${id}`,
  description: `Description of ticket ${id}`,
  intakeStatus: "PENDING_REVIEW",
  processingStatus: null,
  priority: null,
  createdAt: "2026-12-05T14:00:00.000Z",
  updatedAt: "2026-12-05T14:00:00.000Z",
  acceptedAt: null,
  requesterId: "11",
  assignedAgentId: null,
  project: { code: "PRJ-OK", name: "ERP rollout", handedOverAt: "2026-06-01T00:00:00.000Z" },
  review: {
    proposed: { priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
    confirmed: null,
    reviewedAt: null,
    adjustmentReason: null,
    rejectionReason: null,
    reviewedByUserId: null,
  },
  sla: [],
  ...over,
});

export function seedTickets(): AdminTicketDetail[] {
  return [
    baseTicket("104", { subject: "Cannot export invoices", createdAt: "2026-12-05T14:20:00.000Z", updatedAt: "2026-12-05T14:20:00.000Z" }),
    baseTicket("103", { subject: "Login page is slow", createdAt: "2026-12-05T13:00:00.000Z", updatedAt: "2026-12-05T13:00:00.000Z", review: { ...baseTicket("x").review, proposed: { priority: "MEDIUM", firstResponseTargetMinutes: 300, resolutionTargetMinutes: 1440 } } }),
    baseTicket("102", {
      subject: "Report totals are wrong",
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      priority: "HIGH",
      acceptedAt: "2026-12-04T09:00:00.000Z",
      updatedAt: "2026-12-04T09:00:00.000Z",
      createdAt: "2026-12-04T08:00:00.000Z",
      review: {
        proposed: { priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
        confirmed: { priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
        reviewedAt: "2026-12-04T09:00:00.000Z",
        adjustmentReason: null,
        rejectionReason: null,
        reviewedByUserId: "13",
      },
    }),
    baseTicket("101", {
      subject: "Old request",
      intakeStatus: "REJECTED",
      createdAt: "2026-12-03T08:00:00.000Z",
      updatedAt: "2026-12-03T10:00:00.000Z",
      review: { ...baseTicket("x").review, reviewedAt: "2026-12-03T10:00:00.000Z", rejectionReason: "Out of support scope.", reviewedByUserId: "13" },
    }),
  ];
}

export const store = { tickets: seedTickets(), nextId: 105, createCalls: [] as unknown[], claims: [] as Claim[], nextClaimId: 301, claimCalls: [] as string[] };

export function resetTicketMocks(): void {
  store.tickets = seedTickets();
  store.nextId = 105;
  store.createCalls = [];
  store.claims = [];
  store.nextClaimId = 301;
  store.claimCalls = [];
  slaState.defaults = structuredClone(DEFAULT_TARGETS);
  slaState.missing = new Set();
}

// Ticket cho test Agent (Agent demo có id "12"). Thêm riêng để các test Admin/Customer giữ nguyên bốn ticket mặc định.
export function addAgentFixtures(): void {
  const accepted = (id: string, subject: string, over: Partial<AdminTicketDetail> = {}) =>
    baseTicket(id, {
      subject,
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      priority: "HIGH",
      acceptedAt: "2026-12-05T09:00:00.000Z",
      createdAt: "2026-12-05T08:00:00.000Z",
      updatedAt: "2026-12-05T09:00:00.000Z",
      review: { ...baseTicket("x").review, confirmed: { priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 }, reviewedAt: "2026-12-05T09:00:00.000Z", reviewedByUserId: "13" },
      sla: [
        { type: "FIRST_RESPONSE", status: "ACTIVE", targetMinutes: 60, startedAt: "2026-12-05T09:00:00.000Z", dueAt: "2026-12-05T10:00:00.000Z", completedAt: null, breachedAt: null },
        { type: "RESOLUTION", status: "ACTIVE", targetMinutes: 480, startedAt: "2026-12-05T09:00:00.000Z", dueAt: "2026-12-05T17:00:00.000Z", completedAt: null, breachedAt: null },
      ],
      ...over,
    });
  store.tickets.push(
    accepted("201", "Không in được hóa đơn", { description: "Máy in báo lỗi khi in hóa đơn.\nThử lại vẫn lỗi.", updatedAt: "2026-12-05T11:00:00.000Z" }),
    accepted("202", "Mine in progress", { processingStatus: "IN_PROGRESS", assignedAgentId: "12", updatedAt: "2026-12-05T12:00:00.000Z" }),
    accepted("203", "Other agent ticket", { assignedAgentId: "99" }),
    accepted("204", "Candidate low", { priority: "LOW", updatedAt: "2026-12-04T11:00:00.000Z", createdAt: "2026-12-04T08:00:00.000Z" }),
  );
}

export const relationFor = (ticket: AdminTicketDetail, agentId: string): TicketRelation | null => {
  if (ticket.assignedAgentId === agentId && ticket.intakeStatus === "ACCEPTED") return "ASSIGNED_TO_ME";
  return ticket.intakeStatus === "ACCEPTED" && ticket.processingStatus === "OPEN" && ticket.assignedAgentId === null ? "CANDIDATE" : null;
};

function agentView(ticket: AdminTicketDetail, relation: TicketRelation): AgentTicketDetail {
  if (relation === "CANDIDATE") return { id: ticket.id, subject: ticket.subject, description: ticket.description, priority: ticket.priority!, processingStatus: "OPEN", relation };
  return { ...customerView(ticket), relation };
}

const PRIORITY_SET = new Set(["LOW", "MEDIUM", "HIGH", "URGENT"]);
const forbidden = () => HttpResponse.json(errorBody("FORBIDDEN", "Bạn không có quyền thực hiện thao tác này."), { status: 403 });
const notFound = () => HttpResponse.json(errorBody("NOT_FOUND", "Không tìm thấy ticket."), { status: 404 });
const unauthorized = () => HttpResponse.json(errorBody("INVALID_TOKEN", "Token không hợp lệ."), { status: 401 });

// Customer chỉ nhận dạng không có trường dành cho nhân viên.
export function customerView(ticket: AdminTicketDetail): TicketDetail {
  const { requesterId: _requester, assignedAgentId: _agent, review, ...rest } = ticket;
  const { reviewedByUserId: _reviewer, ...publicReview } = review;
  return { ...rest, review: publicReview };
}

// Dự án mặc định của Customer mock. Test tình huống khác (rỗng, lỗi, dự án hết hợp lệ) ghi đè bằng server.use.
export const eligibleProjects = [
  { id: "10", code: "PRJ-OK", name: "ERP rollout" },
  { id: "11", code: "PRJ-WEB-2026", name: "Booking portal" },
];

export const ticketHandlers = [
  http.get(`${API}/projects/eligible-for-ticket`, ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role !== "CUSTOMER") return forbidden();
    if ([...new URL(request.url).searchParams.keys()].length > 0) return HttpResponse.json(errorBody("INVALID_REQUEST", "x"), { status: 400 });
    return HttpResponse.json({ data: eligibleProjects, pagination: { page: 1, pageSize: 100, total: eligibleProjects.length } });
  }),
  http.get(`${API}/sla-options`, ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role === "AGENT") return forbidden();
    const priority = new URL(request.url).searchParams.get("priority") ?? "";
    if (!PRIORITY_SET.has(priority)) return HttpResponse.json(errorBody("INVALID_REQUEST", "x"), { status: 400 });
    if (slaState.missing.has(priority as Priority)) return HttpResponse.json(errorBody("NOT_FOUND", "Chưa có cấu hình SLA đang hoạt động cho Priority này."), { status: 404 });
    return HttpResponse.json({ data: slaOptionsFor(priority as Priority, slaState.defaults[priority as Priority]) });
  }),

  http.post(`${API}/tickets`, async ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role !== "CUSTOMER") return forbidden();
    const body = (await request.json()) as { projectCode: string; subject: string; description: string; priority: Priority; firstResponseTargetMinutes: number; resolutionTargetMinutes: number };
    store.createCalls.push(body);
    if (body.projectCode === "PRJ-OTHER" || body.projectCode === "PRJ-NONE") return HttpResponse.json(errorBody("PROJECT_CODE_INVALID", "Mã dự án không hợp lệ."), { status: 404 });
    if (body.projectCode === "PRJ-EXPIRED") return HttpResponse.json(errorBody("PROJECT_NOT_ELIGIBLE", "Dự án này hiện không đủ điều kiện hỗ trợ."), { status: 422 });
    const defaults = slaState.defaults[body.priority];
    const frOk = buildOptions(defaults.fr).some((o) => o.targetMinutes === body.firstResponseTargetMinutes);
    const resOk = buildOptions(defaults.res).some((o) => o.targetMinutes === body.resolutionTargetMinutes);
    if (!frOk || !resOk) {
      return HttpResponse.json(
        errorBody("SLA_OPTION_INVALID", "Lựa chọn SLA không còn hợp lệ.", [
          ...(frOk ? [] : [{ field: "firstResponseTargetMinutes", message: "Giá trị không thuộc các lựa chọn hiện hành." }]),
          ...(resOk ? [] : [{ field: "resolutionTargetMinutes", message: "Giá trị không thuộc các lựa chọn hiện hành." }]),
        ]),
        { status: 422 },
      );
    }
    const id = String(store.nextId++);
    const ticket = baseTicket(id, {
      subject: body.subject,
      description: body.description,
      requesterId: user.id,
      project: { code: body.projectCode, name: "ERP rollout", handedOverAt: "2026-06-01T00:00:00.000Z" },
      review: { ...baseTicket("x").review, proposed: { priority: body.priority, firstResponseTargetMinutes: body.firstResponseTargetMinutes, resolutionTargetMinutes: body.resolutionTargetMinutes } },
    });
    store.tickets.unshift(ticket);
    return HttpResponse.json({ data: customerView(ticket) }, { status: 201, headers: { Location: `/api/v1/tickets/${id}` } });
  }),

  http.get(`${API}/tickets`, ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    const params = new URL(request.url).searchParams;
    const relationParam = params.get("relation");
    // Customer: chỉ ticket của chính mình; `relation` chỉ dành cho Agent nên bị 400 như mọi tham số ngoài hợp đồng.
    if (user.role === "CUSTOMER" && relationParam) return HttpResponse.json(errorBody("INVALID_REQUEST", "Tham số yêu cầu không hợp lệ.", [{ field: "relation", message: "Trường không được chấp nhận." }]), { status: 400 });
    if (user.role === "ADMIN" && relationParam) return HttpResponse.json(errorBody("VALIDATION_ERROR", "Tham số không được chấp nhận."), { status: 400 });
    if (user.role === "AGENT" && relationParam && relationParam !== "CANDIDATE" && relationParam !== "ASSIGNED_TO_ME") return HttpResponse.json(errorBody("VALIDATION_ERROR", "Giá trị không hợp lệ."), { status: 400 });
    const page = Number(params.get("page") ?? 1);
    const pageSize = Number(params.get("pageSize") ?? 20);
    const q = (params.get("q") ?? "").toLowerCase();
    const sort = params.get("sort") ?? "createdAt:desc";
    let rows = store.tickets.filter(
      (t) =>
        (user.role !== "CUSTOMER" || t.requesterId === user.id) &&
        (user.role !== "AGENT" || (relationFor(t, user.id) !== null && (!relationParam || relationFor(t, user.id) === relationParam))) &&
        (!q || t.subject.toLowerCase().includes(q)) &&
        (!params.get("intakeStatus") || t.intakeStatus === (params.get("intakeStatus") as IntakeStatus)) &&
        (!params.get("processingStatus") || t.processingStatus === params.get("processingStatus")) &&
        (!params.get("priority") || t.priority === params.get("priority")),
    );
    const [field, dir] = sort.split(":") as ["createdAt" | "updatedAt", "asc" | "desc"];
    rows = [...rows].sort((a, b) => (dir === "asc" ? 1 : -1) * a[field].localeCompare(b[field]));
    const slice = rows
      .slice((page - 1) * pageSize, page * pageSize)
      .map((t) => ({ id: t.id, subject: t.subject, intakeStatus: t.intakeStatus, processingStatus: t.processingStatus, priority: t.priority, createdAt: t.createdAt, updatedAt: t.updatedAt, ...(user.role === "AGENT" ? { relation: relationFor(t, user.id)! } : {}) }));
    return HttpResponse.json({ data: slice, pagination: { page, pageSize, total: rows.length } });
  }),

  // Báo cáo tính từ chính store mock theo phạm vi vai trò (Admin: tất cả, Agent: ticket mình phụ trách); không có số liệu dựng sẵn.
  http.get(`${API}/reports/tickets`, ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role === "CUSTOMER") return forbidden();
    const rows = store.tickets.filter((t) => user.role === "ADMIN" || t.assignedAgentId === user.id);
    const count = <K extends string>(keys: readonly K[], pick: (t: AdminTicketDetail) => string | null) => Object.fromEntries(keys.map((k) => [k, rows.filter((t) => pick(t) === k).length])) as Record<K, number>;
    return HttpResponse.json({
      data: {
        total: rows.length,
        byIntakeStatus: count(["PENDING_REVIEW", "ACCEPTED", "REJECTED"], (t) => t.intakeStatus),
        byProcessingStatus: count(["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "RESOLVED", "CLOSED"], (t) => t.processingStatus),
      },
    });
  }),
  http.get(`${API}/reports/sla`, ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role === "CUSTOMER") return forbidden();
    const cycles = store.tickets.filter((t) => user.role === "ADMIN" || t.assignedAgentId === user.id).flatMap((t) => t.sla);
    const tally = (type: string) => {
      const own = cycles.filter((c) => c.type === type);
      return {
        met: own.filter((c) => c.status === "MET").length,
        breachedCompleted: own.filter((c) => c.status === "BREACHED" && c.completedAt !== null).length,
        breachedIncomplete: own.filter((c) => c.status === "BREACHED" && c.completedAt === null).length,
      };
    };
    return HttpResponse.json({ data: { byType: { FIRST_RESPONSE: tally("FIRST_RESPONSE"), RESOLUTION: tally("RESOLUTION") } } });
  }),

  http.get(`${API}/tickets/:id`, ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role === "AGENT") {
      const found = store.tickets.find((t) => t.id === params.id);
      const relation = found ? relationFor(found, user.id) : null;
      return found && relation ? HttpResponse.json({ data: agentView(found, relation) }) : notFound();
    }
    const ticket = store.tickets.find((t) => t.id === params.id);
    if (!ticket || (user.role === "CUSTOMER" && ticket.requesterId !== user.id)) return notFound();
    return HttpResponse.json({ data: user.role === "ADMIN" ? ticket : customerView(ticket) });
  }),

  http.post(`${API}/tickets/:id/accept`, async ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role !== "ADMIN") return forbidden();
    const ticket = store.tickets.find((t) => t.id === params.id);
    if (!ticket) return notFound();
    const body = (await request.json()) as { priority: Priority; slaDecision: "PROPOSED" | "DEFAULT"; adjustmentReason?: string };
    if (ticket.intakeStatus !== "PENDING_REVIEW") return HttpResponse.json(errorBody("STATE_CONFLICT", "Ticket đã được xét duyệt."), { status: 409 });
    const proposed = ticket.review.proposed;
    const defaults = slaState.defaults[body.priority];
    const keep = body.slaDecision === "PROPOSED" && body.priority === proposed.priority && buildOptions(defaults.fr).some((o) => o.targetMinutes === proposed.firstResponseTargetMinutes) && buildOptions(defaults.res).some((o) => o.targetMinutes === proposed.resolutionTargetMinutes);
    const fr = keep ? proposed.firstResponseTargetMinutes : defaults.fr;
    const res = keep ? proposed.resolutionTargetMinutes : defaults.res;
    const differs = body.priority !== proposed.priority || fr !== proposed.firstResponseTargetMinutes || res !== proposed.resolutionTargetMinutes;
    const hasReason = typeof body.adjustmentReason === "string" && body.adjustmentReason.trim().length > 0;
    if (differs !== hasReason) {
      return HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field: "adjustmentReason", message: differs ? "Cần lý do khi giá trị chính thức khác đề xuất." : "Không được gửi lý do khi không có điều chỉnh." }]), { status: 422 });
    }
    Object.assign(ticket, {
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      priority: body.priority,
      acceptedAt: "2026-12-06T10:00:00.000Z",
      updatedAt: "2026-12-06T10:00:00.000Z",
      review: { ...ticket.review, confirmed: { priority: body.priority, firstResponseTargetMinutes: fr, resolutionTargetMinutes: res }, reviewedAt: "2026-12-06T10:00:00.000Z", reviewedByUserId: user.id, adjustmentReason: differs ? body.adjustmentReason!.trim() : null },
    });
    return HttpResponse.json({ data: ticket });
  }),

  http.post(`${API}/tickets/:id/reject`, async ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role !== "ADMIN") return forbidden();
    const ticket = store.tickets.find((t) => t.id === params.id);
    if (!ticket) return notFound();
    const body = (await request.json()) as { rejectionReason?: string };
    const length = Array.from((body.rejectionReason ?? "").trim()).length;
    if (length < 1 || length > 1000) return HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field: "rejectionReason", message: "Độ dài hoặc giá trị ngoài giới hạn." }]), { status: 422 });
    if (ticket.intakeStatus !== "PENDING_REVIEW") return HttpResponse.json(errorBody("STATE_CONFLICT", "Ticket đã được xét duyệt."), { status: 409 });
    Object.assign(ticket, {
      intakeStatus: "REJECTED",
      updatedAt: "2026-12-06T10:00:00.000Z",
      review: { ...ticket.review, reviewedAt: "2026-12-06T10:00:00.000Z", reviewedByUserId: user.id, rejectionReason: body.rejectionReason!.trim() },
    });
    return HttpResponse.json({ data: ticket });
  }),

  // docs/05 #10: kiểm tra theo đúng thứ tự của service (phạm vi đọc → đã có assignee → trạng thái → claim đang chờ).
  http.post(`${API}/tickets/:id/claim-requests`, ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role !== "AGENT") return forbidden();
    store.claimCalls.push(String(params.id));
    const ticket = store.tickets.find((t) => t.id === params.id);
    if (!ticket || relationFor(ticket, user.id) === null) return notFound();
    if (ticket.assignedAgentId !== null) return HttpResponse.json(errorBody("ALREADY_ASSIGNED", "Ticket đã có người phụ trách."), { status: 409 });
    if (store.claims.some((c) => c.ticketId === ticket.id && c.agentId === user.id && c.status === "PENDING")) return HttpResponse.json(errorBody("CLAIM_ALREADY_PENDING", "Bạn đã có yêu cầu đăng ký nhận ticket này đang chờ."), { status: 409 });
    const claim: Claim = { id: String(store.nextClaimId++), ticketId: ticket.id, agentId: user.id, status: "PENDING", requestedAt: "2026-12-06T08:00:00.000Z", reviewedAt: null, decisionReason: null };
    store.claims.push(claim);
    return HttpResponse.json({ data: claim }, { status: 201 });
  }),

  // docs/05 #11: chỉ claim của chính Agent, mới nhất trước.
  http.get(`${API}/me/claim-requests`, ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role !== "AGENT") return forbidden();
    const params = new URL(request.url).searchParams;
    const page = Number(params.get("page") ?? 1);
    const pageSize = Number(params.get("pageSize") ?? 20);
    const status = params.get("status") as ClaimStatus | null;
    const ticketId = params.get("ticketId");
    const rows = store.claims
      .filter((c) => c.agentId === user.id && (!status || c.status === status) && (!ticketId || c.ticketId === ticketId))
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt) || Number(BigInt(b.id) - BigInt(a.id)));
    return HttpResponse.json({ data: rows.slice((page - 1) * pageSize, page * pageSize), pagination: { page, pageSize, total: rows.length } });
  }),
];
