import type { RequestHandler } from "express";
import type { z } from "zod";

import { AppError, type ErrorDetail } from "./errors.js";

const KEY_NAME = /^[\w.-]{1,64}$/;

// Thông điệp lỗi chỉ lấy từ mã lỗi hoặc từ thông điệp tự đặt trong schema,
// không bao giờ chứa giá trị client đã gửi (docs/05, mục đổi mật khẩu).
function toDetails(issues: z.core.$ZodIssue[], root: string): ErrorDetail[] {
  const fieldOf = (path: PropertyKey[]) => (path.length > 0 ? path.map(String).join(".") : root);
  return issues.flatMap((issue): ErrorDetail[] => {
    switch (issue.code) {
      case "unrecognized_keys":
        return issue.keys.map((key) => ({
          field: KEY_NAME.test(key) ? key : "(không xác định)",
          message: "Trường không được chấp nhận.",
        }));
      case "custom":
        return [{ field: fieldOf(issue.path), message: issue.message }];
      case "invalid_type":
        return [{ field: fieldOf(issue.path), message: "Trường bắt buộc hoặc sai kiểu dữ liệu." }];
      case "too_small":
      case "too_big":
        return [{ field: fieldOf(issue.path), message: "Độ dài hoặc giá trị ngoài giới hạn." }];
      case "invalid_format":
        return [{ field: fieldOf(issue.path), message: "Định dạng không hợp lệ." }];
      default:
        return [{ field: fieldOf(issue.path), message: "Giá trị không hợp lệ." }];
    }
  });
}

// Kiểm body theo schema, nên dùng z.strictObject để từ chối trường ngoài hợp đồng.
// Body hợp lệ được thay bằng dữ liệu đã chuẩn hóa.
export function validateBody(schema: z.ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      next(new AppError(422, "VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", toDetails(result.error.issues, "body")));
      return;
    }
    req.body = result.data;
    next();
  };
}

// Express 5 chỉ cho đọc req.query và req.params, nên dữ liệu đã chuẩn hóa nằm ở res.locals.
function validateInput(source: "query" | "params", schema: z.ZodType): RequestHandler {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      next(new AppError(400, "INVALID_REQUEST", "Tham số yêu cầu không hợp lệ.", toDetails(result.error.issues, source)));
      return;
    }
    res.locals[source] = result.data;
    next();
  };
}

// Query sai trả 400 INVALID_REQUEST. Dùng z.strictObject để từ chối tham số ngoài hợp đồng.
export const validateQuery = (schema: z.ZodType): RequestHandler => validateInput("query", schema);
export const validateParams = (schema: z.ZodType): RequestHandler => validateInput("params", schema);
