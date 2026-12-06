import type { RequestHandler } from "express";

import { getAuth } from "../../shared/auth/authenticate.js";
import { toAdminTicketDetail, toTicketDetail } from "./ticket.mapper.js";
import type { CreateTicketInput, TicketService } from "./ticket.service.js";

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

  return { create, get };
}
