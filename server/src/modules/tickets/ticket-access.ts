// Điều kiện nhận diện ticket ứng viên và phạm vi đọc của Agent. Là nơi duy nhất định nghĩa các điều kiện này:
// list, detail và (sau này) claim cùng dùng, nên không chỗ nào tự viết lại.
// Mỗi điều kiện có hai dạng phải luôn khớp nhau: điều kiện Prisma (lọc trong DB) và hàm kiểm một bản ghi.
//
// Quyền đọc KHÔNG phải điều kiện được claim. Thấy một ticket chưa đủ để claim: claim còn cần Agent đang ACTIVE,
// chưa có claim PENDING của chính mình và phải kiểm lại `isClaimable` sau khi khóa hàng.
import type { Prisma } from "../../generated/prisma/client.js";
import type { IntakeStatus, ProcessingStatus } from "./ticket.mapper.js";

export const TICKET_RELATIONS = ["CANDIDATE", "ASSIGNED_TO_ME"] as const;
export type TicketRelation = (typeof TICKET_RELATIONS)[number];

// Các dữ kiện đủ để xét ứng viên và quan hệ. Cả TicketRecord lẫn TicketSummaryRecord đều thỏa.
export interface AccessFacts {
  intakeStatus: IntakeStatus;
  processingStatus: ProcessingStatus | null;
  assignedAgentId: string | null;
}

// Ứng viên: ACCEPTED/OPEN và chưa có người phụ trách (docs/05 TicketCandidate, docs/02 mục 4.3).
export const claimableWhere = {
  intakeStatus: "ACCEPTED",
  processingStatus: "OPEN",
  assignedAgentId: null,
} as const satisfies Prisma.TicketWhereInput;

export function isClaimable(facts: AccessFacts): boolean {
  return facts.intakeStatus === "ACCEPTED" && facts.processingStatus === "OPEN" && facts.assignedAgentId === null;
}

// Ticket giao cho chính Agent, mọi trạng thái xử lý. Người phụ trách chỉ có khi ticket đã ACCEPTED (CHECK tickets_intake_refs_chk).
export const assignedToWhere = (agentId: string): Prisma.TicketWhereInput => ({
  assignedAgentId: BigInt(agentId),
  intakeStatus: "ACCEPTED",
});

// Phạm vi đọc của Agent: ticket của mình hoặc ứng viên. Ticket của Agent khác, PENDING_REVIEW, REJECTED và
// ACCEPTED chưa giao nhưng không còn OPEN nằm ngoài phạm vi.
export const agentReadWhere = (agentId: string): Prisma.TicketWhereInput => ({
  OR: [assignedToWhere(agentId), claimableWhere],
});

// Bộ lọc `relation` chỉ thu hẹp phạm vi đọc, luôn dùng cùng với agentReadWhere.
export const relationWhere = (agentId: string, relation: TicketRelation): Prisma.TicketWhereInput =>
  relation === "CANDIDATE" ? claimableWhere : assignedToWhere(agentId);

// null nghĩa là bản ghi nằm ngoài phạm vi đọc của Agent.
export function relationOf(facts: AccessFacts, agentId: string): TicketRelation | null {
  if (facts.assignedAgentId === agentId && facts.intakeStatus === "ACCEPTED") return "ASSIGNED_TO_ME";
  return isClaimable(facts) ? "CANDIDATE" : null;
}
