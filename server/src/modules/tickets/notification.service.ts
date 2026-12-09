import type { AuthContext } from "../../shared/auth/authenticate.js";
import { AppError } from "../../shared/errors.js";
import type { NotificationListQuery, NotificationPage, NotificationRecord, TicketRepository } from "./ticket.repository.js";

export interface NotificationService {
  // Chỉ thông báo của chính người dùng, mới nhất trước. Người nhận lấy từ danh tính đã xác thực.
  list(auth: AuthContext, query: NotificationListQuery): Promise<NotificationPage>;
  // Lần đầu ghi readAt, gọi lại giữ nguyên. Không tồn tại hoặc của người khác: 404.
  markRead(auth: AuthContext, notificationId: string): Promise<NotificationRecord>;
}

export function createNotificationService(deps: { repository: TicketRepository; now?: () => Date }): NotificationService {
  const { repository } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    list: (auth, query) => repository.findNotificationPage({ role: auth.role, userId: auth.userId }, query),

    async markRead(auth, notificationId) {
      const record = await repository.markNotificationRead({ role: auth.role, userId: auth.userId }, notificationId, now());
      if (!record) throw new AppError(404, "NOT_FOUND", "Không tìm thấy thông báo.");
      return record;
    },
  };
}
