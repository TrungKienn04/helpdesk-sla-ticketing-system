import type { FieldIssue } from "./types";

// Lỗi do server trả (envelope error.code / error.details).
export class ApiError extends Error {
  override name = "ApiError";

  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: FieldIssue[] = [],
    readonly requestId?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }

  // Lỗi theo trường: field đầu tiên khớp thắng. Dùng để hiện lỗi dưới đúng ô.
  fieldMessage(field: string): string | undefined {
    return this.details.find((issue) => issue.field === field)?.message;
  }
}

// Không kết nối được tới server hoặc phản hồi không đọc được.
export class NetworkError extends Error {
  override name = "NetworkError";

  constructor() {
    super("Can't reach the server.");
  }
}

// Response thuộc phiên đã kết thúc (epoch khác lúc gửi). Không được áp dụng vào UI, cache hay phiên hiện tại.
export class StaleSessionError extends Error {
  override name = "StaleSessionError";

  constructor() {
    super("Response belongs to an earlier session.");
  }
}

export const isAbortError = (error: unknown): boolean => error instanceof DOMException && error.name === "AbortError";

// Lỗi mà UI không cần hiện (phiên cũ hoặc đã hủy).
export const isIgnorable = (error: unknown): boolean => error instanceof StaleSessionError || isAbortError(error);
