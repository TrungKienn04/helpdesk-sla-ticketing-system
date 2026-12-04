// Mã lỗi theo docs/05-api-design.md mục 3.
export type ErrorCode =
  | "INVALID_REQUEST"
  | "AUTH_REQUIRED"
  | "INVALID_TOKEN"
  | "INVALID_CREDENTIALS"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "PROJECT_CODE_INVALID"
  | "STATE_CONFLICT"
  | "ALREADY_ASSIGNED"
  | "CLAIM_ALREADY_PENDING"
  | "DUPLICATE_VALUE"
  | "PAYLOAD_TOO_LARGE"
  | "VALIDATION_ERROR"
  | "PROJECT_NOT_ELIGIBLE"
  | "SLA_OPTION_INVALID"
  | "INVALID_AGENT"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

export type ErrorDetail = { field: string; message: string };

export class AppError extends Error {
  override name = "AppError";

  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: ErrorDetail[],
  ) {
    super(message);
  }
}
