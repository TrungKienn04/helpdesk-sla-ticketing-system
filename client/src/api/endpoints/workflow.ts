import { request } from "../http";
import type { AdminUser, Assignment, Claim, ClaimApproval, Message, Notification, PageQuery, TicketEvent, TransitionResult } from "../types";

// docs/05 mục 11.3 (phân công), 11.4 (xử lý, trao đổi), 11.5 (thông báo), 11.6 (danh sách người dùng).
// Mutation không tự gửi lại: người gọi tải lại tài nguyên khi gặp STATE_CONFLICT hoặc ALREADY_ASSIGNED.
const ticketPath = (id: string) => `/tickets/${encodeURIComponent(id)}`;

// ---- Admin: claim và phân công ----
export function listTicketClaims(ticketId: string, query: PageQuery, signal?: AbortSignal) {
  return request<Claim[]>(`${ticketPath(ticketId)}/claim-requests`, { query: { ...query }, signal });
}
export function approveClaim(ticketId: string, claimId: string) {
  return request<ClaimApproval>(`${ticketPath(ticketId)}/claim-requests/${encodeURIComponent(claimId)}/approve`, { method: "POST" });
}
export function rejectClaim(ticketId: string, claimId: string, decisionReason: string) {
  return request<Claim>(`${ticketPath(ticketId)}/claim-requests/${encodeURIComponent(claimId)}/reject`, { method: "POST", body: { decisionReason } });
}
export function assignTicket(ticketId: string, body: { agentId: string; reason?: string }) {
  return request<Assignment>(`${ticketPath(ticketId)}/assignment`, { method: "POST", body });
}
export function listAdminUsers(query: PageQuery & { role?: string; status?: string }, signal?: AbortSignal) {
  return request<AdminUser[]>("/admin/users", { query: { ...query }, signal });
}

// ---- Xử lý ticket ----
export const startTicket = (id: string) => request<TransitionResult>(`${ticketPath(id)}/start`, { method: "POST" });
export const waitForCustomer = (id: string, message: string) => request<TransitionResult>(`${ticketPath(id)}/wait-for-customer`, { method: "POST", body: { message } });
export const resumeTicket = (id: string) => request<TransitionResult>(`${ticketPath(id)}/resume`, { method: "POST" });
export const resolveTicket = (id: string, summary: string) => request<TransitionResult>(`${ticketPath(id)}/resolve`, { method: "POST", body: { summary } });
export const closeTicket = (id: string) => request<TransitionResult>(`${ticketPath(id)}/close`, { method: "POST" });

// ---- Trao đổi ----
export function listMessages(ticketId: string, query: PageQuery, signal?: AbortSignal) {
  return request<Message[]>(`${ticketPath(ticketId)}/messages`, { query: { ...query }, signal });
}
export const postMessage = (ticketId: string, body: string) => request<Message>(`${ticketPath(ticketId)}/messages`, { method: "POST", body: { body } });
export const postInternalNote = (ticketId: string, body: string) => request<Message>(`${ticketPath(ticketId)}/internal-notes`, { method: "POST", body: { body } });

export function listTicketEvents(ticketId: string, query: PageQuery, signal?: AbortSignal) {
  return request<TicketEvent[]>(`${ticketPath(ticketId)}/events`, { query: { ...query }, signal });
}

// ---- Thông báo ----
export function listNotifications(query: PageQuery & { unreadOnly?: boolean }, signal?: AbortSignal) {
  return request<Notification[]>("/notifications", { query: { ...query }, signal });
}
export const markNotificationRead = (id: string) => request<Notification>(`/notifications/${encodeURIComponent(id)}/read`, { method: "PUT" });
