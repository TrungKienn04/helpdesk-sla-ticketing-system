import type { RequestHandler } from "express";

import { getAuth } from "../../shared/auth/authenticate.js";
import { toNotificationView } from "./ticket.mapper.js";
import type { NotificationListQuery } from "./ticket.repository.js";
import type { NotificationService } from "./notification.service.js";

export function createNotificationController(service: NotificationService) {
  const list: RequestHandler = async (_req, res) => {
    const query = res.locals.query as NotificationListQuery;
    const { items, total } = await service.list(getAuth(res), query);
    res.status(200).json({
      data: items.map(toNotificationView),
      pagination: { page: query.page, pageSize: query.pageSize, total },
    });
  };

  const markRead: RequestHandler = async (_req, res) => {
    const { notificationId } = res.locals.params as { notificationId: string };
    const record = await service.markRead(getAuth(res), notificationId);
    res.status(200).json({ data: toNotificationView(record) });
  };

  return { list, markRead };
}
