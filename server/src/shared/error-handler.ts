import type { ErrorRequestHandler, RequestHandler } from "express";

import { AppError } from "./errors.js";

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, "NOT_FOUND", "Không tìm thấy tài nguyên."));
};

// Chỉ ánh xạ các lỗi parser đã biết. Lỗi khác được coi là lỗi bất ngờ.
function fromParserError(error: unknown): AppError | null {
  if (typeof error !== "object" || error === null || !("type" in error))
    return null;

  switch (error.type) {
    case "entity.parse.failed":
      return new AppError(
        400,
        "INVALID_REQUEST",
        "Nội dung JSON không hợp lệ.",
      );
    case "charset.unsupported":
    case "encoding.unsupported":
      return new AppError(
        400,
        "INVALID_REQUEST",
        "Bộ ký tự hoặc kiểu mã hóa không được hỗ trợ.",
      );
    case "entity.too.large":
      return new AppError(
        413,
        "PAYLOAD_TOO_LARGE",
        "Nội dung gửi lên vượt giới hạn.",
      );
    default:
      return null;
  }
}

// Chỉ ghi tên lỗi và vị trí trong mã. Thông điệp và dữ liệu kèm theo có thể chứa nội dung nhạy cảm.
function logUnexpected(requestId: string, error: unknown): void {
  const name = error instanceof Error ? error.name : typeof error;
  const frames =
    error instanceof Error
      ? (error.stack ?? "")
          .split("\n")
          .filter((line) => line.startsWith("    at "))
      : [];
  console.error([`[${requestId}] Lỗi bất ngờ: ${name}`, ...frames].join("\n"));
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const requestId = String(res.locals.requestId);
  let appError = error instanceof AppError ? error : fromParserError(error);

  if (appError === null) {
    logUnexpected(requestId, error);
    appError = new AppError(
      500,
      "INTERNAL_ERROR",
      "Đã xảy ra lỗi. Vui lòng thử lại sau.",
    );
  }

  res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      requestId,
      ...(appError.details ? { details: appError.details } : {}),
    },
  });
};
