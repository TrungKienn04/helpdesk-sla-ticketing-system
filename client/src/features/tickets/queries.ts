import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { getTicket, listTickets } from "../../api/endpoints/tickets";
import type { AdminTicketDetail, TicketDetail, TicketListQuery } from "../../api/types";
import { useSession } from "../../session/session";

// Khóa query luôn gồm userId: đổi tài khoản không dùng lại dữ liệu của người khác (cache còn bị xóa khi phiên kết thúc).
export const ticketKey = (userId: string | undefined, id: string) => ["ticket", userId ?? null, id] as const;

export function useTicket<T extends TicketDetail | AdminTicketDetail>(id: string, enabled = true) {
  const userId = useSession().user?.id;
  return useQuery({
    queryKey: ticketKey(userId, id),
    enabled,
    queryFn: ({ signal }) => getTicket<T>(id, signal).then((result) => result.data),
    // 404 là kết quả cuối cùng (không tồn tại hoặc ngoài phạm vi), không thử lại.
    retry: (count, error) => !(error as { status?: number }).status && count < 1,
  });
}

// Bộ lọc nằm trong khóa nên đổi bộ lọc hủy request cũ và response cũ không ghi đè kết quả mới.
export function useTicketList(query: TicketListQuery) {
  const userId = useSession().user?.id;
  return useQuery({
    queryKey: ["tickets", userId ?? null, query],
    queryFn: ({ signal }) => listTickets(query, signal),
    placeholderData: keepPreviousData,
    retry: (count, error) => !(error as { status?: number }).status && count < 1,
  });
}
