import type { RequestHandler } from "express";

import type { Priority } from "./sla-options.js";
import type { SlaService } from "./sla.service.js";

export function createSlaController(service: SlaService) {
  const getOptions: RequestHandler = async (_req, res) => {
    // Query đã qua validateQuery: chỉ còn priority hợp lệ.
    const { priority } = res.locals.query as { priority: Priority };
    res.status(200).json({ data: await service.getOptions(priority) });
  };

  return { getOptions };
}
