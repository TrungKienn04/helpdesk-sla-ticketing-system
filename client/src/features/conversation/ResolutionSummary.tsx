import { useQuery } from "@tanstack/react-query";

import { listMessages, listTicketEvents } from "../../api/endpoints/workflow";
import type { Message } from "../../api/types";
import { formatDateTime } from "../../lib/format";
import { useSession } from "../../session/session";

const CARD = "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-lg sm:p-gutter-xl";
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

// BE không có field summary trên ticket: resolve lưu summary thành message PUBLIC và event TICKET_RESOLVED mang relatedMessageId
// (docs/04 §4.9, ticket.service.ts). Lấy ID từ events rồi tìm đúng message; không đoán bằng tin nhắn mới nhất.
// Thiếu event, thiếu relatedMessageId hoặc không thấy message thì không hiển thị gì.
async function fetchResolutionSummary(ticketId: string, signal: AbortSignal): Promise<Message | null> {
  let messageId: string | undefined;
  for (let page = 1; page <= MAX_PAGES && !messageId; page++) {
    const result = await listTicketEvents(ticketId, { page, pageSize: PAGE_SIZE }, signal);
    messageId = result.data.find((event) => event.eventType === "TICKET_RESOLVED" && event.relatedMessageId)?.relatedMessageId;
    if (page * PAGE_SIZE >= (result.pagination?.total ?? 0)) break;
  }
  if (!messageId) return null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await listMessages(ticketId, { page, pageSize: PAGE_SIZE }, signal);
    const found = result.data.find((message) => message.id === messageId && message.visibility === "PUBLIC");
    if (found) return found;
    if (page * PAGE_SIZE >= (result.pagination?.total ?? 0)) break;
  }
  return null;
}

export function ResolutionSummary({ ticketId, refreshToken }: { ticketId: string; refreshToken?: string }) {
  const userId = useSession().user?.id;
  const query = useQuery({
    queryKey: ["resolution-summary", userId ?? null, ticketId, refreshToken ?? null],
    queryFn: ({ signal }) => fetchResolutionSummary(ticketId, signal),
    retry: false,
  });
  const message = query.data;
  if (!message) return null;
  return (
    <section aria-labelledby="h-resolution-summary" className={`${CARD} flex flex-col gap-gutter-sm`}>
      <h2 id="h-resolution-summary" className="font-title text-panel-title">
        Resolution summary
      </h2>
      <p className="font-body text-body-lg whitespace-pre-wrap text-pretty break-words">{message.body}</p>
      <p className="font-caption text-caption tabular-nums text-light-on-surface-muted dark:text-dark-on-surface-muted">
        {message.author.fullName} · {formatDateTime(message.createdAt)} UTC
      </p>
    </section>
  );
}
