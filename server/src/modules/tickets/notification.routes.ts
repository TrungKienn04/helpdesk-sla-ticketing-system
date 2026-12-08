import express, { type Router } from "express";
import { z } from "zod";

import type { AuthConfig } from "../../config/auth-env.js";
import { type FindAccount, createAuthenticate } from "../../shared/auth/authenticate.js";
import { parseId } from "../../shared/ids.js";
import { validateBody, validateParams, validateQuery } from "../../shared/validate.js";
import { createNotificationController } from "./notification.controller.js";
import { createNotificationService } from "./notification.service.js";
import type { NotificationListQuery, TicketRepository } from "./ticket.repository.js";
import { DEFAULT_PAGE_SIZE, checkPaging, emptyBody, queryNumber } from "./ticket.routes.js";

// docs/05 #25. Query chỉ nhận "true" hoặc "false"; mặc định false. Không có sort: thứ tự cố định mới nhất trước.
const notificationsQuery = z
  .strictObject({
    page: queryNumber.optional(),
    pageSize: queryNumber.optional(),
    unreadOnly: z.enum(["true", "false"]).optional(),
  })
  .superRefine(checkPaging)
  .transform(
    (value): NotificationListQuery => ({
      page: value.page ?? 1,
      pageSize: value.pageSize ?? DEFAULT_PAGE_SIZE,
      unreadOnly: value.unreadOnly === "true",
    }),
  );

const notificationParams = z.strictObject({
  notificationId: z.string().refine((value) => parseId(value) !== null, { error: "ID không hợp lệ." }),
});

export interface NotificationRouterDeps {
  config: AuthConfig;
  findAccount: FindAccount;
  repository: TicketRepository;
  now?: () => Date;
}

// Mount tại /api/v1/notifications. Mọi vai trò đã xác thực chỉ thao tác trên thông báo của chính mình.
export function createNotificationRouter(deps: NotificationRouterDeps): Router {
  const { config, findAccount, repository, now } = deps;
  const controller = createNotificationController(createNotificationService({ repository, ...(now && { now }) }));
  const authenticate = createAuthenticate({ config, findAccount, ...(now && { now }) });

  const router = express.Router();
  router.get("/", authenticate, validateQuery(notificationsQuery), controller.list);
  router.put(
    "/:notificationId/read",
    authenticate,
    validateParams(notificationParams),
    validateBody(emptyBody),
    controller.markRead,
  );
  return router;
}
