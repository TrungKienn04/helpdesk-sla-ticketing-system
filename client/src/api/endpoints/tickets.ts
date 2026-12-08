import { request } from "../http";
import type { AcceptTicketBody, AdminTicketDetail, AgentTicketDetail, AgentTicketSummary, Claim, ClaimListQuery, CreateTicketBody, EligibleProject, Priority, SlaOptions, TicketDetail, TicketListQuery, TicketSummary } from "../types";

// docs/05 mục 11.2 (sla-options, tickets) và 11.3 (accept, reject). ID luôn là chuỗi và được mã hóa khi đưa vào đường dẫn.
const ticketPath = (id: string) => `/tickets/${encodeURIComponent(id)}`;

export function getSlaOptions(priority: Priority, signal?: AbortSignal) {
  return request<SlaOptions>("/sla-options", { query: { priority }, signal });
}

// Không nhận query (customerId, page, q đều bị 400); phạm vi lấy từ token. POST /tickets vẫn kiểm lại quyền sở hữu và điều kiện.
export function listEligibleProjects(signal?: AbortSignal) {
  return request<EligibleProject[]>("/projects/eligible-for-ticket", { signal });
}

export function createTicket(body: CreateTicketBody) {
  return request<TicketDetail>("/tickets", { method: "POST", body });
}

export function listTickets(query: TicketListQuery, signal?: AbortSignal) {
  return request<TicketSummary[]>("/tickets", { query: { ...query }, signal });
}

export function getTicket<T = TicketDetail | AdminTicketDetail>(id: string, signal?: AbortSignal) {
  return request<T>(ticketPath(id), { signal });
}

export function acceptTicket(id: string, body: AcceptTicketBody) {
  return request<AdminTicketDetail>(`${ticketPath(id)}/accept`, { method: "POST", body });
}

export function rejectTicket(id: string, rejectionReason: string) {
  return request<AdminTicketDetail>(`${ticketPath(id)}/reject`, { method: "POST", body: { rejectionReason } });
}

// Agent: danh tính luôn lấy từ token, không gửi agentId. docs/05 #10–11.
export function listAgentTickets(query: TicketListQuery, signal?: AbortSignal) {
  return request<AgentTicketSummary[]>("/tickets", { query: { ...query }, signal });
}

export function getAgentTicket(id: string, signal?: AbortSignal) {
  return request<AgentTicketDetail>(ticketPath(id), { signal });
}

// Body trống. Không tự gửi lại khi lỗi: người gọi kiểm lại trạng thái claim trước.
export function requestClaim(ticketId: string) {
  return request<Claim>(`${ticketPath(ticketId)}/claim-requests`, { method: "POST" });
}

export function listMyClaims(query: ClaimListQuery, signal?: AbortSignal) {
  return request<Claim[]>("/me/claim-requests", { query: { ...query }, signal });
}
