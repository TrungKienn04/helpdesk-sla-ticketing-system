import type { RequestHandler } from "express";

import { getAuth } from "../../shared/auth/authenticate.js";
import { toAdminTicketDetail, toTicketDetail, toTicketSummary } from "./ticket.mapper.js";
import type { TicketListQuery } from "./ticket.repository.js";
import type { AcceptTicketInput, AssignTicketInput, CreateTicketInput, TicketService } from "./ticket.service.js";

export function createTicketController(service: TicketService) {
  const create: RequestHandler = async (req, res) => {
    // Body đã qua validateBody: chuỗi đã trim, số phút là số nguyên dương.
    const record = await service.createTicket(getAuth(res).userId, req.body as CreateTicketInput);
    res.status(201).set("Location", `/api/v1/tickets/${record.id}`).json({ data: toTicketDetail(record) });
  };

  const get: RequestHandler = async (_req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    const record = await service.getTicket(auth, ticketId);
    res.status(200).json({ data: auth.role === "ADMIN" ? toAdminTicketDetail(record) : toTicketDetail(record) });
  };

  const list: RequestHandler = async (_req, res) => {
    const auth = getAuth(res);
    const query = res.locals.query as TicketListQuery;
    const { items, total } = await service.listTickets(auth, query);
    res.status(200).json({
      data: items.map(toTicketSummary),
      pagination: { page: query.page, pageSize: query.pageSize, total },
    });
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

  return { create, get, list, reject, accept, assign };
}
