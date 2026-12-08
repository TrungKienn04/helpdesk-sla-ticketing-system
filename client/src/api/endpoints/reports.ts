import { request } from "../http";
import type { SlaReport, TicketReport } from "../types";

// GET /reports/tickets và /reports/sla (Admin, Agent). Không có query: phạm vi lấy từ token ở server.
export const getTicketReport = (signal?: AbortSignal) => request<TicketReport>("/reports/tickets", { signal });
export const getSlaReport = (signal?: AbortSignal) => request<SlaReport>("/reports/sla", { signal });
