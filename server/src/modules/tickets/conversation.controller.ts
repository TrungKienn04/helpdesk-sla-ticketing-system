import type { RequestHandler } from "express";

import { getAuth } from "../../shared/auth/authenticate.js";
import { toEventView, toMessageView } from "./ticket.mapper.js";
import type { PageQuery } from "./ticket.repository.js";
import type { ConversationService } from "./conversation.service.js";

export function createConversationController(service: ConversationService) {
  const listMessages: RequestHandler = async (_req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    const query = res.locals.query as PageQuery;
    const { items, total } = await service.listMessages(auth, ticketId, query);
    res.status(200).json({
      data: items.map((item) => toMessageView(item, auth.role)),
      pagination: { page: query.page, pageSize: query.pageSize, total },
    });
  };

  const listEvents: RequestHandler = async (_req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    const query = res.locals.query as PageQuery;
    const { items, total } = await service.listEvents(auth, ticketId, query);
    res.status(200).json({
      data: items.map((item) => toEventView(item, auth.role)),
      pagination: { page: query.page, pageSize: query.pageSize, total },
    });
  };

  // Body đã qua validateBody: strict, đã trim, 1 đến 4000 code point. Tác giả luôn là người gọi.
  const addMessage: RequestHandler = async (req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    const { body } = req.body as { body: string };
    const message = await service.addMessage(auth, ticketId, body);
    res.status(201).json({ data: toMessageView(message, auth.role) });
  };

  const addInternalNote: RequestHandler = async (req, res) => {
    const auth = getAuth(res);
    const { ticketId } = res.locals.params as { ticketId: string };
    const { body } = req.body as { body: string };
    const message = await service.addInternalNote(auth, ticketId, body);
    res.status(201).json({ data: toMessageView(message, auth.role) });
  };

  return { listMessages, listEvents, addMessage, addInternalNote };
}
