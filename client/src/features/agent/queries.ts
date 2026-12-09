import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { getAgentTicket, listAgentTickets, listMyClaims } from "../../api/endpoints/tickets";
import type { AgentTicketDetail, ClaimListQuery, TicketListQuery } from "../../api/types";
import { useSession } from "../../session/session";

// Mọi khóa có userId: đổi tài khoản không dùng lại dữ liệu của người khác. Danh sách nằm dưới ["tickets", userId] và
// ["claims", userId] nên một lần invalidate theo tiền tố làm mới cả nhóm.
const noRetryOnStatus = (count: number, error: unknown) => !(error as { status?: number }).status && count < 1;

export const agentTicketKey = (userId: string | undefined, id: string) => ["ticket", userId ?? null, id] as const;
export const claimsKey = (userId: string | undefined) => ["claims", userId ?? null] as const;

export function useAgentTicketList(query: TicketListQuery) {
  const userId = useSession().user?.id;
  return useQuery({
    queryKey: ["tickets", userId ?? null, "agent", query],
    queryFn: ({ signal }) => listAgentTickets(query, signal),
    placeholderData: keepPreviousData,
    retry: noRetryOnStatus,
  });
}

export function useAgentTicket(id: string) {
  const userId = useSession().user?.id;
  return useQuery<AgentTicketDetail>({
    queryKey: agentTicketKey(userId, id),
    queryFn: ({ signal }) => getAgentTicket(id, signal).then((result) => result.data),
    // 404 là kết quả cuối cùng (không tồn tại hoặc ngoài phạm vi đọc), không thử lại.
    retry: noRetryOnStatus,
  });
}

export function useMyClaims(query: ClaimListQuery, enabled = true) {
  const userId = useSession().user?.id;
  return useQuery({
    queryKey: [...claimsKey(userId), query],
    queryFn: ({ signal }) => listMyClaims(query, signal),
    placeholderData: keepPreviousData,
    enabled,
    retry: noRetryOnStatus,
  });
}
