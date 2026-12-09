import type { AuthContext } from "../../shared/auth/authenticate.js";
import { relationOf } from "./ticket-access.js";
import type { ProcessingEventInput, EventPage, MessagePage, MessageRecord, MessageVisibility, PageQuery, TicketRepository } from "./ticket.repository.js";
import { breachedEvent, completeFirstResponse, forbidden, notFound, wrongState } from "./ticket.service.js";

// Trao đổi chỉ mở khi ticket đã ACCEPTED và còn mở (docs/05 mục 6). RESOLVED và CLOSED chỉ xem lịch sử.
const OPEN_FOR_CONVERSATION: readonly string[] = ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER"];

export interface ConversationService {
  // Customer sở hữu (chỉ PUBLIC), Agent đang phụ trách hoặc Admin. Ngoài phạm vi đọc: 404.
  listMessages(auth: AuthContext, ticketId: string, query: PageQuery): Promise<MessagePage>;
  listEvents(auth: AuthContext, ticketId: string, query: PageQuery): Promise<EventPage>;
  // Tin nhắn PUBLIC của Customer sở hữu, Agent đang phụ trách hoặc Admin. Chỉ tin của Agent đang phụ trách mới hoàn tất First Response.
  addMessage(auth: AuthContext, ticketId: string, body: string): Promise<MessageRecord>;
  // Ghi chú INTERNAL của Agent đang phụ trách hoặc Admin. Customer nhận 403.
  addInternalNote(auth: AuthContext, ticketId: string, body: string): Promise<MessageRecord>;
}

export function createConversationService(deps: { repository: TicketRepository; now?: () => Date }): ConversationService {
  const { repository } = deps;
  const now = deps.now ?? (() => new Date());

  // Thứ tự: vai trò → phạm vi đọc (404) → khóa ticket (404) → khóa Agent (403) → trạng thái (409) → ghi.
  // Mọi lỗi kiểm tra xảy ra trước lần ghi đầu. Customer lấy danh tính từ token, không từ body.
  async function write(auth: AuthContext, ticketId: string, visibility: MessageVisibility, body: string) {
    if (visibility === "INTERNAL" && auth.role === "CUSTOMER") throw forbidden();
    if (auth.role === "AGENT") {
      // Phạm vi đọc kiểm ngoài giao dịch: ngoài phạm vi 404; thấy ticket nhưng không phụ trách 403 sau khi khóa.
      const facts = await repository.findReadableFacts(ticketId, auth.userId);
      if (!facts || relationOf(facts, auth.userId) === null) throw notFound();
    }

    return repository.inProcessingTransaction(async (ops) => {
      const locked = await ops.lockTicketForProcessing(ticketId);
      if (!locked) throw notFound();
      // Customer không sở hữu ticket: che sự tồn tại như ticket không tồn tại.
      if (auth.role === "CUSTOMER" && locked.requesterId !== auth.userId) throw notFound();
      if (auth.role === "AGENT") {
        const agent = await ops.lockAgentForProcessing(auth.userId);
        if (!agent || agent.role !== "AGENT" || agent.status !== "ACTIVE" || locked.assignedAgentId !== auth.userId) {
          throw forbidden();
        }
      }
      if (locked.intakeStatus !== "ACCEPTED" || !OPEN_FOR_CONVERSATION.includes(locked.processingStatus ?? "")) {
        throw wrongState();
      }

      // at lấy đúng một lần, sau khi giữ khóa và qua mọi kiểm tra.
      const at = now();
      const message = await ops.insertMessage({ ticketId, authorId: auth.userId, visibility, body, at });
      const events: ProcessingEventInput[] = [
        {
          eventType: visibility === "PUBLIC" ? "PUBLIC_REPLY_ADDED" : "INTERNAL_NOTE_ADDED",
          visibility: visibility === "PUBLIC" ? "CUSTOMER_VISIBLE" : "STAFF_ONLY",
          relatedMessageId: message.id,
          beforeData: {},
          afterData: { messageVisibility: visibility },
        },
      ];

      // Chỉ phản hồi công khai của Agent đang phụ trách hoàn tất First Response (docs/03 mục 8.5).
      // Tin nhắn Customer, Admin và ghi chú nội bộ không bao giờ hoàn tất.
      if (visibility === "PUBLIC" && auth.role === "AGENT") {
        const firstResponse = await ops.lockSlaCycle(ticketId, "FIRST_RESPONSE");
        if (!firstResponse) throw new Error("Thiếu chu kỳ First Response của ticket đã chấp nhận.");
        const breached = await completeFirstResponse(ops, firstResponse, message.id, at);
        if (breached) events.push(breachedEvent(breached));
      }

      await ops.recordEvents({ ticketId, actorId: auth.userId, at, events });
      return message;
    });
  }

  return {
    async listMessages(auth, ticketId, query) {
      const page = await repository.findMessagePage(ticketId, { role: auth.role, userId: auth.userId }, query);
      if (!page) throw notFound();
      return page;
    },

    async listEvents(auth, ticketId, query) {
      const page = await repository.findEventPage(ticketId, { role: auth.role, userId: auth.userId }, query);
      if (!page) throw notFound();
      return page;
    },

    addMessage: (auth, ticketId, body) => write(auth, ticketId, "PUBLIC", body),
    addInternalNote: (auth, ticketId, body) => write(auth, ticketId, "INTERNAL", body),
  };
}
