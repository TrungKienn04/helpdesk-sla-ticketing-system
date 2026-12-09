import { z } from "zod";

export const EMAIL_MAX_LENGTH = 254;

// Email đăng nhập được chuẩn hóa bằng trim và lowercase trước khi kiểm định dạng.
export const emailSchema = z.string().trim().toLowerCase().max(EMAIL_MAX_LENGTH).pipe(z.email());
