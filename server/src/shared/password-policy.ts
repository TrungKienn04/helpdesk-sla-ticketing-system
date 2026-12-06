import { z } from "zod";

export const NEW_PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

// Độ dài tính theo code point. Mật khẩu được giữ nguyên chuỗi, không trim hay chuẩn hóa.
const length = (value: string) => [...value].length;

// Mật khẩu mới: chỉ ràng buộc độ dài, không thêm quy tắc thành phần.
export const newPasswordSchema = z.string().refine(
  (value) => length(value) >= NEW_PASSWORD_MIN_LENGTH && length(value) <= PASSWORD_MAX_LENGTH,
  { error: `Mật khẩu mới phải dài từ ${NEW_PASSWORD_MIN_LENGTH} đến ${PASSWORD_MAX_LENGTH} ký tự.` },
);

// Mật khẩu đăng nhập hoặc mật khẩu hiện tại: không rỗng, giới hạn trên để tránh ép Argon2 xử lý chuỗi quá dài.
export const existingPasswordSchema = z.string().refine(
  (value) => length(value) >= 1 && length(value) <= PASSWORD_MAX_LENGTH,
  { error: `Mật khẩu phải dài từ 1 đến ${PASSWORD_MAX_LENGTH} ký tự.` },
);
