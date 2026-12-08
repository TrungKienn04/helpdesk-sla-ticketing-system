import { HttpResponse, http } from "msw";

import type { AdminTicketDetail, Message, Notification, ProcessingStatus, SlaCycle, TicketEvent, User } from "../api/types";
import { errorBody } from "./errors";
import { USERS, userForToken } from "./fixtures";
import { store } from "./tickets";

// Mô phỏng hợp đồng docs/05 mục 11.3–11.6 cho test Node. Các endpoint này CHƯA có handler trên backend ở SHA FE;
// mock theo hợp đồng để dựng UI, không thay cho nghiệm thu API thật.
const API = "*/api/v1";
const NOW = "2026-12-06T09:00:00.000Z";

export const wf = {
  messages: [] as (Message & { authorId: string })[],
  notifications: [] as (Notification & { userId: string })[],
  events: [] as (TicketEvent & { ticketId: string; visibility: "CUSTOMER_VISIBLE" | "STAFF_ONLY" })[],
  nextId: 900,
  calls: [] as string[],
};

export function resetWorkflowMocks(): void {
  wf.messages = [];
  wf.notifications = [];
  wf.events = [];
  wf.nextId = 900;
  wf.calls = [];
}

const unauthorized = () => HttpResponse.json(errorBody("INVALID_TOKEN", "Token không hợp lệ."), { status: 401 });
const forbidden = () => HttpResponse.json(errorBody("FORBIDDEN", "Bạn không có quyền thực hiện thao tác này."), { status: 403 });
const notFound = () => HttpResponse.json(errorBody("NOT_FOUND", "Không tìm thấy ticket."), { status: 404 });
const conflict = (code = "STATE_CONFLICT") => HttpResponse.json(errorBody(code, "Trạng thái ticket đã thay đổi."), { status: 409 });
const invalid = (field: string) => HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field, message: "Không được để trống và tối đa 4000 ký tự." }]), { status: 422 });
const nextId = () => String(wf.nextId++);
const page = (url: string) => {
  const p = new URL(url).searchParams;
  return { page: Number(p.get("page") ?? 1), pageSize: Number(p.get("pageSize") ?? 20) };
};
const text = (value: unknown, max = 4000): string | null => {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed && Array.from(trimmed).length <= max ? trimmed : null;
};
const authorOf = (user: User) => ({ fullName: user.fullName, role: user.role });

function notify(userId: string, eventType: string, title: string, body: string, ticketId: string): void {
  wf.notifications.unshift({ id: nextId(), userId, eventType, title, body, ticketId, readAt: null, createdAt: NOW });
}

function record(ticketId: string, eventType: string, visibility: "CUSTOMER_VISIBLE" | "STAFF_ONLY", extra: Partial<TicketEvent> = {}): void {
  wf.events.push({ id: nextId(), ticketId, eventType, createdAt: NOW, visibility, ...extra });
}

function addMessage(ticketId: string, user: User, body: string, visibility: Message["visibility"]): Message {
  const message = { id: nextId(), ticketId, body, visibility, createdAt: NOW, author: authorOf(user), authorId: user.id };
  wf.messages.push(message);
  const { authorId: _author, ...publicMessage } = message;
  return publicMessage;
}

function findTicket(id: string | readonly string[] | undefined): AdminTicketDetail | undefined {
  return store.tickets.find((t) => t.id === id);
}

// Agent chỉ thao tác trên ticket được giao cho mình; Agent thấy ticket nhưng không phụ trách nhận 403, ngoài phạm vi nhận 404.
function agentTarget(user: User, ticket: AdminTicketDetail | undefined) {
  if (user.role !== "AGENT") return { error: forbidden() };
  if (!ticket || ticket.intakeStatus !== "ACCEPTED") return { error: notFound() };
  if (ticket.assignedAgentId !== user.id) return ticket.assignedAgentId === null && ticket.processingStatus === "OPEN" ? { error: forbidden() } : { error: notFound() };
  return { ticket };
}

function transition(ticket: AdminTicketDetail, to: ProcessingStatus, sla?: SlaCycle[]) {
  ticket.processingStatus = to;
  ticket.updatedAt = NOW;
  return { ticketId: ticket.id, processingStatus: to, occurredAt: NOW, ...(sla ? { sla } : {}) };
}

export const workflowHandlers = [
  // ---- Agent xử lý ----
  http.post(`${API}/tickets/:id/start`, ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    wf.calls.push(`start:${String(params.id)}`);
    const target = agentTarget(user, findTicket(params.id));
    if (target.error) return target.error;
    if (target.ticket.processingStatus !== "OPEN") return conflict();
    record(target.ticket.id, "STATUS_CHANGED", "CUSTOMER_VISIBLE", { beforeStatus: "OPEN", afterStatus: "IN_PROGRESS" });
    return HttpResponse.json({ data: transition(target.ticket, "IN_PROGRESS") });
  }),
  http.post(`${API}/tickets/:id/wait-for-customer`, async ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    wf.calls.push(`wait:${String(params.id)}`);
    const target = agentTarget(user, findTicket(params.id));
    if (target.error) return target.error;
    const body = (await request.json()) as { message?: unknown };
    if (target.ticket.processingStatus !== "IN_PROGRESS") return conflict();
    const message = text(body.message);
    if (!message) return invalid("message");
    const created = addMessage(target.ticket.id, user, message, "PUBLIC");
    notify(target.ticket.requesterId, "INFO_REQUESTED", "Yêu cầu hỗ trợ cần bổ sung thông tin", `Ticket #${target.ticket.id} cần bạn bổ sung thông tin. Vui lòng xem lời nhắn trên ticket.`, target.ticket.id);
    record(target.ticket.id, "INFO_REQUESTED", "CUSTOMER_VISIBLE");
    record(target.ticket.id, "STATUS_CHANGED", "CUSTOMER_VISIBLE", { beforeStatus: "IN_PROGRESS", afterStatus: "WAITING_FOR_CUSTOMER" });
    return HttpResponse.json({ data: { ...transition(target.ticket, "WAITING_FOR_CUSTOMER"), messageId: created.id } });
  }),
  http.post(`${API}/tickets/:id/resume`, ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    wf.calls.push(`resume:${String(params.id)}`);
    const target = agentTarget(user, findTicket(params.id));
    if (target.error) return target.error;
    if (target.ticket.processingStatus !== "WAITING_FOR_CUSTOMER") return conflict();
    record(target.ticket.id, "STATUS_CHANGED", "CUSTOMER_VISIBLE", { beforeStatus: "WAITING_FOR_CUSTOMER", afterStatus: "IN_PROGRESS" });
    return HttpResponse.json({ data: transition(target.ticket, "IN_PROGRESS") });
  }),
  http.post(`${API}/tickets/:id/resolve`, async ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    wf.calls.push(`resolve:${String(params.id)}`);
    const target = agentTarget(user, findTicket(params.id));
    if (target.error) return target.error;
    const body = (await request.json()) as { summary?: unknown };
    if (target.ticket.processingStatus !== "IN_PROGRESS") return conflict();
    const summary = text(body.summary);
    if (!summary) return invalid("summary");
    const created = addMessage(target.ticket.id, user, summary, "PUBLIC");
    record(target.ticket.id, "TICKET_RESOLVED", "CUSTOMER_VISIBLE", { relatedMessageId: created.id, beforeStatus: "IN_PROGRESS", afterStatus: "RESOLVED" });
    return HttpResponse.json({ data: { ...transition(target.ticket, "RESOLVED"), messageId: created.id } });
  }),
  http.post(`${API}/tickets/:id/close`, ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    wf.calls.push(`close:${String(params.id)}`);
    if (user.role !== "ADMIN") return forbidden();
    const ticket = findTicket(params.id);
    if (!ticket) return notFound();
    if (ticket.processingStatus !== "RESOLVED") return conflict();
    notify(ticket.requesterId, "TICKET_CLOSED", "Ticket đã đóng", `Ticket #${ticket.id} đã được xử lý xong. Xem tóm tắt trong ticket.`, ticket.id);
    record(ticket.id, "TICKET_CLOSED", "CUSTOMER_VISIBLE", { beforeStatus: "RESOLVED", afterStatus: "CLOSED" });
    return HttpResponse.json({ data: transition(ticket, "CLOSED") });
  }),

  // ---- Trao đổi ----
  http.get(`${API}/tickets/:id/messages`, ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    const ticket = findTicket(params.id);
    if (!ticket || (user.role === "CUSTOMER" && ticket.requesterId !== user.id) || (user.role === "AGENT" && ticket.assignedAgentId !== user.id)) return notFound();
    const rows = wf.messages.filter((m) => m.ticketId === ticket.id && (user.role !== "CUSTOMER" || m.visibility === "PUBLIC")).map(({ authorId: _author, ...rest }) => rest);
    const { page: pageNo, pageSize } = page(request.url);
    return HttpResponse.json({ data: rows.slice((pageNo - 1) * pageSize, pageNo * pageSize), pagination: { page: pageNo, pageSize, total: rows.length } });
  }),
  http.post(`${API}/tickets/:id/messages`, async ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    wf.calls.push(`message:${String(params.id)}`);
    const ticket = findTicket(params.id);
    if (!ticket || (user.role === "CUSTOMER" && ticket.requesterId !== user.id) || (user.role === "AGENT" && ticket.assignedAgentId !== user.id)) return notFound();
    if (ticket.processingStatus === null || ticket.processingStatus === "CLOSED" || ticket.processingStatus === "RESOLVED") return conflict();
    const body = text(((await request.json()) as { body?: unknown }).body);
    if (!body) return invalid("body");
    const created = addMessage(ticket.id, user, body, "PUBLIC");
    record(ticket.id, "PUBLIC_REPLY_ADDED", "CUSTOMER_VISIBLE", { relatedMessageId: created.id });
    return HttpResponse.json({ data: created }, { status: 201 });
  }),
  http.post(`${API}/tickets/:id/internal-notes`, async ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    wf.calls.push(`note:${String(params.id)}`);
    if (user.role === "CUSTOMER") return forbidden();
    const ticket = findTicket(params.id);
    if (!ticket || (user.role === "AGENT" && ticket.assignedAgentId !== user.id)) return notFound();
    const body = text(((await request.json()) as { body?: unknown }).body);
    if (!body) return invalid("body");
    const created = addMessage(ticket.id, user, body, "INTERNAL");
    record(ticket.id, "INTERNAL_NOTE_ADDED", "STAFF_ONLY", { relatedMessageId: created.id });
    return HttpResponse.json({ data: created }, { status: 201 });
  }),

  // GET /tickets/:id/events: Customer sở hữu chỉ thấy CUSTOMER_VISIBLE; Agent chỉ ticket mình phụ trách; ngoài phạm vi 404. Trả đúng các trường của hợp đồng.
  http.get(`${API}/tickets/:id/events`, ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    const ticket = findTicket(params.id);
    if (!ticket || (user.role === "CUSTOMER" && ticket.requesterId !== user.id) || (user.role === "AGENT" && ticket.assignedAgentId !== user.id)) return notFound();
    const rows = wf.events.filter((e) => e.ticketId === ticket.id && (user.role !== "CUSTOMER" || e.visibility === "CUSTOMER_VISIBLE")).map(({ ticketId: _t, visibility: _v, ...rest }) => rest);
    const { page: pageNo, pageSize } = page(request.url);
    return HttpResponse.json({ data: rows.slice((pageNo - 1) * pageSize, pageNo * pageSize), pagination: { page: pageNo, pageSize, total: rows.length } });
  }),

  // ---- Admin: claim, phân công, người dùng ----
  http.get(`${API}/tickets/:id/claim-requests`, ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role !== "ADMIN") return forbidden();
    if (!findTicket(params.id)) return notFound();
    const rows = store.claims.filter((c) => c.ticketId === params.id).sort((a, b) => b.requestedAt.localeCompare(a.requestedAt) || Number(BigInt(b.id) - BigInt(a.id)));
    const { page: pageNo, pageSize } = page(request.url);
    return HttpResponse.json({ data: rows.slice((pageNo - 1) * pageSize, pageNo * pageSize), pagination: { page: pageNo, pageSize, total: rows.length } });
  }),
  http.post(`${API}/tickets/:id/claim-requests/:claimId/approve`, ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role !== "ADMIN") return forbidden();
    wf.calls.push(`approve:${String(params.claimId)}`);
    const ticket = findTicket(params.id);
    const claim = store.claims.find((c) => c.id === params.claimId && c.ticketId === params.id);
    if (!ticket || !claim) return notFound();
    if (ticket.assignedAgentId !== null) return conflict("ALREADY_ASSIGNED");
    if (claim.status !== "PENDING" || ticket.processingStatus !== "OPEN") return conflict();
    claim.status = "APPROVED";
    claim.reviewedAt = NOW;
    for (const other of store.claims) {
      if (other.ticketId === ticket.id && other.status === "PENDING") Object.assign(other, { status: "CANCELLED", reviewedAt: NOW, decisionReason: "Ticket đã được phân công cho Agent khác." });
    }
    ticket.assignedAgentId = claim.agentId;
    ticket.updatedAt = NOW;
    notify(claim.agentId, "TICKET_ASSIGNED", "Ticket assigned", "A ticket was assigned to you.", ticket.id);
    return HttpResponse.json({ data: { claim, assignment: { ticketId: ticket.id, assignedAgentId: claim.agentId, assignedAt: NOW } } });
  }),
  http.post(`${API}/tickets/:id/claim-requests/:claimId/reject`, async ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role !== "ADMIN") return forbidden();
    wf.calls.push(`reject-claim:${String(params.claimId)}`);
    const claim = store.claims.find((c) => c.id === params.claimId && c.ticketId === params.id);
    if (!findTicket(params.id) || !claim) return notFound();
    if (claim.status !== "PENDING") return conflict();
    const reason = text(((await request.json()) as { decisionReason?: unknown }).decisionReason);
    if (!reason) return invalid("decisionReason");
    Object.assign(claim, { status: "REJECTED", reviewedAt: NOW, decisionReason: reason });
    return HttpResponse.json({ data: claim });
  }),
  http.post(`${API}/tickets/:id/assignment`, async ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    if (user.role !== "ADMIN") return forbidden();
    wf.calls.push(`assign:${String(params.id)}`);
    const ticket = findTicket(params.id);
    if (!ticket) return notFound();
    const body = (await request.json()) as { agentId?: string };
    if (ticket.assignedAgentId !== null) return conflict("ALREADY_ASSIGNED");
    if (ticket.intakeStatus !== "ACCEPTED" || ticket.processingStatus !== "OPEN") return conflict();
    if (body.agentId !== USERS.AGENT.id) return HttpResponse.json(errorBody("INVALID_AGENT", "Agent không hợp lệ."), { status: 422 });
    ticket.assignedAgentId = body.agentId;
    ticket.updatedAt = NOW;
    notify(body.agentId, "TICKET_ASSIGNED", "Ticket assigned", "A ticket was assigned to you.", ticket.id);
    return HttpResponse.json({ data: { ticketId: ticket.id, assignedAgentId: body.agentId, assignedAt: NOW } }, { status: 201 });
  }),
  // ---- Thông báo ----
  http.get(`${API}/notifications`, ({ request }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    const unreadOnly = new URL(request.url).searchParams.get("unreadOnly") === "true";
    const rows = wf.notifications.filter((n) => n.userId === user.id && (!unreadOnly || n.readAt === null)).map(({ userId: _user, ...rest }) => rest);
    const { page: pageNo, pageSize } = page(request.url);
    return HttpResponse.json({ data: rows.slice((pageNo - 1) * pageSize, pageNo * pageSize), pagination: { page: pageNo, pageSize, total: rows.length } });
  }),
  http.put(`${API}/notifications/:id/read`, ({ request, params }) => {
    const user = userForToken(request.headers.get("Authorization"));
    if (!user) return unauthorized();
    wf.calls.push(`read:${String(params.id)}`);
    const item = wf.notifications.find((n) => n.id === params.id && n.userId === user.id);
    if (!item) return notFound();
    item.readAt ??= NOW;
    const { userId: _user, ...rest } = item;
    return HttpResponse.json({ data: rest });
  }),
];
