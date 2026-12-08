import type { RequestHandler } from "express";

import { getAuth } from "../../shared/auth/authenticate.js";
import {
  toAdminTicketDetail,
  toAgentTicketDetail,
  toAgentTicketSummary,
  toTicketDetail,
  toTicketSummary,
  toTransitionResult,
} from "./ticket.mapper.js";
import type { ClaimListQuery, ClaimRecord, TicketClaimListQuery, TicketListQuery } from "./ticket.repository.js";
import type { AcceptTicketInput, AssignTicketInput, CreateTicketInput, TicketService } from "./ticket.service.js";

// docs/05 mục 1: Claim. Chọn trường theo danh sách cho phép, dùng chung cho 201 (tạo) và 200 (danh sách).
function toClaim(claim: ClaimRecord) {
  return {
    id: claim.id,
    ticketId: claim.ticketId,
    agentId: claim.agentId,
    status: claim.status,
    requestedAt: claim.requestedAt.toISOString(),
    reviewedAt: claim.reviewedAt?.toISOString() ?? null,
    decisionReason: claim.decisionReason,
  };
}

export function createTicketController(service: TicketService, now: () => Date = () => new Date()) {
  const create: RequestHandler = async (req, res) => {
    // Body đã qua validateBody: chuỗi đã trim, số phút là số nguyên dương.
    const record = await service.createTicket(getAuth(res).userId, req.body as CreateTicketInput);
    res.status(201).set("Location", `/api/v1/tickets/${record.id}`).json({ data: toTicketDetail(record) });
  };

  const get: RequestHandler = async (_req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    const record = await service.getTicket(auth, ticketId);
    const effectiveAt = now();
    // Mapper theo vai trò chọn trường theo danh sách cho phép. Chỉ Agent nhận `relation`.
    const data =
      auth.role === "ADMIN"
        ? toAdminTicketDetail(record, effectiveAt)
        : auth.role === "AGENT"
          ? toAgentTicketDetail(record, auth.userId, effectiveAt)
          : toTicketDetail(record, effectiveAt);
    res.status(200).json({ data });
  };

  const list: RequestHandler = async (_req, res) => {
    const auth = getAuth(res);
    const query = res.locals.query as TicketListQuery;
    const { items, total } = await service.listTickets(auth, query);
    // Chỉ Agent nhận `relation`. Admin giữ nguyên bộ 7 trường.
    const data =
      auth.role === "AGENT" ? items.map((item) => toAgentTicketSummary(item, auth.userId)) : items.map(toTicketSummary);
    res.status(200).json({ data, pagination: { page: query.page, pageSize: query.pageSize, total } });
  };

  const reject: RequestHandler = async (req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    // Body đã qua validateBody: strict, đã trim, 1 đến 1000 code point.
    const { rejectionReason } = req.body as { rejectionReason: string };
    const record = await service.rejectTicket(auth, ticketId, rejectionReason);
    res.status(200).json({ data: toAdminTicketDetail(record) });
  };

  const accept: RequestHandler = async (req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    // Body đã qua validateBody: strict, lý do (nếu có) đã trim và tối đa 4000 code point.
    const record = await service.acceptTicket(auth, ticketId, req.body as AcceptTicketInput);
    res.status(200).json({ data: toAdminTicketDetail(record) });
  };

  const assign: RequestHandler = async (req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    // Body đã qua validateBody: strict, agentId là ID hợp lệ, lý do (nếu có) đã trim và tối đa 4000 code point.
    const assignment = await service.assignTicket(auth, ticketId, req.body as AssignTicketInput);
    res.status(201).json({
      data: {
        ticketId: assignment.ticketId,
        assignedAgentId: assignment.assignedAgentId,
        assignedAt: assignment.assignedAt.toISOString(),
      },
    });
  };

  const requestClaim: RequestHandler = async (_req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    // Body đã qua validateBody: không có hoặc {}. Agent ID chỉ lấy từ danh tính đã xác thực.
    const claim = await service.requestClaim(auth, ticketId);
    res.status(201).json({ data: toClaim(claim) });
  };

  const listMyClaims: RequestHandler = async (_req, res) => {
    const auth = getAuth(res);
    const query = res.locals.query as ClaimListQuery;
    const { items, total } = await service.listMyClaims(auth, query);
    res.status(200).json({ data: items.map(toClaim), pagination: { page: query.page, pageSize: query.pageSize, total } });
  };

  const listTicketClaims: RequestHandler = async (_req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    const query = res.locals.query as TicketClaimListQuery;
    const { items, total } = await service.listTicketClaims(auth, ticketId, query);
    res.status(200).json({ data: items.map(toClaim), pagination: { page: query.page, pageSize: query.pageSize, total } });
  };

  const rejectClaim: RequestHandler = async (req, res) => {
    const auth = getAuth(res);
    const { ticketId, claimId } = res.locals.params as { ticketId: string; claimId: string };
    // Body đã qua validateBody: strict, lý do đã trim và có từ 1 đến 4000 code point.
    const { decisionReason } = req.body as { decisionReason: string };
    const claim = await service.rejectClaim(auth, ticketId, claimId, decisionReason);
    res.status(200).json({ data: toClaim(claim) });
  };

  const approveClaim: RequestHandler = async (_req, res) => {
    const auth = getAuth(res);
    const { ticketId, claimId } = res.locals.params as { ticketId: string; claimId: string };
    // Body đã qua validateBody: không có hoặc {}. Agent được giao luôn là Agent đã gửi claim, không lấy từ request.
    const { claim, assignment } = await service.approveClaim(auth, ticketId, claimId);
    res.status(200).json({
      data: {
        claim: toClaim(claim),
        assignment: {
          ticketId: assignment.ticketId,
          assignedAgentId: assignment.assignedAgentId,
          assignedAt: assignment.assignedAt.toISOString(),
        },
      },
    });
  };

  // docs/05 #16, #18: body trống, Agent lấy từ danh tính đã xác thực.
  const start: RequestHandler = async (_req, res) => {
    const { ticketId } = res.locals.params as { ticketId: string };
    const result = await service.startTicket(getAuth(res), ticketId);
    res.status(200).json({ data: toTransitionResult(result) });
  };

  // docs/05 #17. Body đã qua validateBody: strict, lời nhắn đã trim và có từ 1 đến 4000 code point.
  const waitForCustomer: RequestHandler = async (req, res) => {
    const { ticketId } = res.locals.params as { ticketId: string };
    const { message } = req.body as { message: string };
    const result = await service.waitForCustomer(getAuth(res), ticketId, message);
    res.status(200).json({ data: toTransitionResult(result) });
  };

  // docs/05 #20: body trống, chỉ Admin.
  const close: RequestHandler = async (_req, res) => {
    const { ticketId } = res.locals.params as { ticketId: string };
    const result = await service.closeTicket(getAuth(res), ticketId);
    res.status(200).json({ data: toTransitionResult(result) });
  };

  const resume: RequestHandler = async (_req, res) => {
    const { ticketId } = res.locals.params as { ticketId: string };
    const result = await service.resumeTicket(getAuth(res), ticketId);
    res.status(200).json({ data: toTransitionResult(result) });
  };

  // docs/05 #19. Body đã qua validateBody: strict, tóm tắt đã trim và có từ 1 đến 4000 code point.
  const resolve: RequestHandler = async (req, res) => {
    const { ticketId } = res.locals.params as { ticketId: string };
    const { summary } = req.body as { summary: string };
    const result = await service.resolveTicket(getAuth(res), ticketId, summary);
    res.status(200).json({ data: toTransitionResult(result) });
  };

  return {
    create,
    get,
    list,
    reject,
    accept,
    assign,
    requestClaim,
    listMyClaims,
    listTicketClaims,
    rejectClaim,
    approveClaim,
    start,
    waitForCustomer,
    close,
    resume,
    resolve,
  };
}
