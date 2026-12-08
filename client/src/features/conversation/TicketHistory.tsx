import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { listTicketEvents } from "../../api/endpoints/workflow";
import type { TicketEvent } from "../../api/types";
import { formatDateTime } from "../../lib/format";
import { PROCESSING_LABEL } from "../../lib/labels";
import { useSession } from "../../session/session";
import { ErrorBlock, LoadingBlock } from "../../ui/states";

const PAGE_SIZE = 20;

// Chỉ các eventType có trong mã backend (ticket.mapper.ts, ticket.repository.ts, ticket.service.ts, sla-decision.ts).
// Loại lạ dùng nhãn chung, không đoán nghĩa.
const EVENT_LABEL: Record<string, string> = {
  TICKET_CREATED: "Request submitted",
  INTAKE_ACCEPTED: "Request accepted",
  INTAKE_ADJUSTED: "Request accepted with adjusted values",
  INTAKE_REJECTED: "Request rejected",
  CLAIM_REQUESTED: "Agent asked to take this ticket",
  CLAIM_APPROVED: "Claim approved",
  CLAIM_REJECTED: "Claim rejected",
  CLAIM_CANCELLED: "Claim cancelled",
  TICKET_ASSIGNED: "Assigned to an agent",
  STATUS_CHANGED: "Status changed",
  PUBLIC_REPLY_ADDED: "Public reply added",
  INTERNAL_NOTE_ADDED: "Internal note added",
  INFO_REQUESTED: "More information requested",
  TICKET_RESOLVED: "Resolved",
  TICKET_CLOSED: "Closed",
  SLA_PAUSED: "SLA paused",
  SLA_RESUMED: "SLA resumed",
  SLA_BREACHED: "SLA breached",
};

// Phòng thủ lớp UI: backend đã lọc CUSTOMER_VISIBLE trong truy vấn (ticket.repository.ts findEventPage) và mapper ném lỗi nếu lọt STAFF_ONLY.
// Chỉ liệt kê loại mà mã BE luôn ghi STAFF_ONLY (đã đối chiếu SHA 1972b89): INTERNAL_NOTE_ADDED (conversation.service), CLAIM_REQUESTED/CLAIM_REJECTED (ticket.repository ghi "STAFF_ONLY" trực tiếp),
// CLAIM_APPROVED/CLAIM_CANCELLED/TICKET_ASSIGNED (writeAssignmentRows trong ticket.repository gán cứng visibility "STAFF_ONLY" cho mọi sự kiện phân công), SLA_BREACHED (breachedEvent).
// SLA_PAUSED/SLA_RESUMED và các loại còn lại do BE ghi CUSTOMER_VISIBLE nên không ẩn thêm.
const STAFF_ONLY_TYPES: ReadonlySet<string> = new Set(["INTERNAL_NOTE_ADDED", "CLAIM_REQUESTED", "CLAIM_APPROVED", "CLAIM_REJECTED", "CLAIM_CANCELLED", "TICKET_ASSIGNED", "SLA_BREACHED"]);

export const eventLabel = (eventType: string) => EVENT_LABEL[eventType] ?? "Ticket updated";

function statusLine(event: TicketEvent): string | null {
  const { beforeStatus, afterStatus } = event;
  if (beforeStatus && afterStatus) return `${PROCESSING_LABEL[beforeStatus]} → ${PROCESSING_LABEL[afterStatus]}`;
  return afterStatus ? PROCESSING_LABEL[afterStatus] : null;
}

export const eventsKey = (userId: string | undefined, ticketId: string) => ["events", userId ?? null, ticketId] as const;

// Nội dung tab History (không có khung riêng: nằm trong card hội thoại). Lịch sử từ GET /tickets/:id/events. Server đã lọc theo vai trò; client không thêm hay suy diễn sự kiện.
// Dùng chung giữa tab (đếm) và nội dung History: cùng khóa nên trang 1 chỉ gọi một lần.
export function useEventsPage(ticketId: string, page: number, refreshToken?: string) {
  const userId = useSession().user?.id;
  return useQuery({
    queryKey: [...eventsKey(userId, ticketId), page, refreshToken ?? null],
    queryFn: ({ signal }) => listTicketEvents(ticketId, { page, pageSize: PAGE_SIZE }, signal),
    placeholderData: keepPreviousData,
    retry: (count, error) => !(error as { status?: number }).status && count < 1,
  });
}

export function HistoryPanel({ ticketId, refreshToken }: { ticketId: string; refreshToken?: string }) {
  const [page, setPage] = useState(1);
  const query = useEventsPage(ticketId, page, refreshToken);
  const total = query.data?.pagination?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const role = useSession().user?.role;
  const items = (query.data?.data ?? []).filter((event) => role !== "CUSTOMER" || !STAFF_ONLY_TYPES.has(event.eventType));

  return (
    <div className="flex flex-col gap-gutter-md">
      {query.isPending ? (
        <LoadingBlock label="Loading history…" />
      ) : query.isError && !query.data ? (
        <ErrorBlock error={query.error} what="the history" onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">No history yet.</p>
      ) : (
        <ol className="flex flex-col gap-gutter-md">
          {items.map((event) => {
            const line = statusLine(event);
            return (
              <li key={event.id} className="flex flex-col">
                <span className="font-label text-label-md">{eventLabel(event.eventType)}</span>
                {line ? <span className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">{line}</span> : null}
                <time dateTime={event.createdAt} className="font-caption text-caption tabular-nums text-light-on-surface-muted dark:text-dark-on-surface-muted">
                  {formatDateTime(event.createdAt)} UTC
                </time>
              </li>
            );
          })}
        </ol>
      )}
      {lastPage > 1 ? (
        <div className="flex items-center justify-between gap-gutter-md">
          <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md disabled:opacity-50">
            Newer
          </button>
          <span className="font-caption text-caption tabular-nums">
            Page {page} of {lastPage}
          </span>
          <button type="button" disabled={page >= lastPage} onClick={() => setPage((value) => value + 1)} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md disabled:opacity-50">
            Older
          </button>
        </div>
      ) : null}
    </div>
  );
}
