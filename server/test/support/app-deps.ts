import type { SlaRepository } from "../../src/modules/sla/sla.repository.js";
import type { TicketRepository } from "../../src/modules/tickets/ticket.repository.js";

// Dành cho test không đụng tới SLA hay ticket: repository luôn rỗng và không cho phép ghi.
export const unusedSlaRepository: SlaRepository = {
  findActivePolicy: async () => null,
};

export const unusedTicketRepository: TicketRepository = {
  inTransaction: async () => {
    throw new Error("Test này không được ghi ticket.");
  },
  inAssignmentTransaction: async () => {
    throw new Error("Test này không được phân công ticket.");
  },
  inClaimTransaction: async () => {
    throw new Error("Test này không được tạo claim.");
  },
  inProcessingTransaction: async () => {
    throw new Error("Test này không được xử lý ticket.");
  },
  findMessagePage: async () => {
    throw new Error("Test này không được đọc tin nhắn.");
  },
  findEventPage: async () => {
    throw new Error("Test này không được đọc sự kiện.");
  },
  findNotificationPage: async () => {
    throw new Error("Test này không được đọc thông báo.");
  },
  markNotificationRead: async () => {
    throw new Error("Test này không được đánh dấu đã đọc thông báo.");
  },
  inClaimDecisionTransaction: async () => {
    throw new Error("Test này không được quyết định claim.");
  },
  findReadableFacts: async () => {
    throw new Error("Test này không được đọc phạm vi claim.");
  },
  findDetail: async () => null,
  findClaimPage: async () => {
    throw new Error("Test này không được đọc danh sách claim.");
  },
  findTicketClaimPage: async () => {
    throw new Error("Test này không được đọc claim của ticket.");
  },
  findPage: async () => {
    throw new Error("Test này không được liệt kê ticket.");
  },
};

export const unusedDeps = {
  slaRepository: unusedSlaRepository,
  ticketRepository: unusedTicketRepository,
};
