// Quy tắc độ dài theo backend (server/src/modules/auth/auth.routes.ts, server/src/shared/password-policy.ts).
// Độ dài tính theo Unicode code point, không theo đơn vị UTF-16 và không dùng thuộc tính HTML maxlength.
export const FULL_NAME_MAX = 150;
export const NEW_PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export const codePointLength = (value: string): number => Array.from(value).length;

export type Validation = { ok: true; value: string } | { ok: false; message: string };

// Tên: cắt khoảng trắng hai đầu, không gộp khoảng trắng giữa tên. Giá trị trả về là chuỗi đã cắt.
export function validateFullName(raw: string): Validation {
  const value = raw.trim();
  const length = codePointLength(value);
  if (length < 1) return { ok: false, message: "Enter a display name." };
  if (length > FULL_NAME_MAX) return { ok: false, message: `Display name must be ${FULL_NAME_MAX} characters or fewer.` };
  return { ok: true, value };
}

// Mật khẩu hiện tại: giữ nguyên chuỗi, 1 đến 128 code point.
export function validateCurrentPassword(raw: string): Validation {
  const length = codePointLength(raw);
  if (length < 1) return { ok: false, message: "Enter your current password." };
  if (length > PASSWORD_MAX) return { ok: false, message: `Password must be 1 to ${PASSWORD_MAX} characters.` };
  return { ok: true, value: raw };
}

// Mật khẩu mới: giữ nguyên chuỗi (không cắt, không chuẩn hóa), 12 đến 128 code point.
export function validateNewPassword(raw: string): Validation {
  const length = codePointLength(raw);
  if (length < 1) return { ok: false, message: "Enter a new password." };
  if (length < NEW_PASSWORD_MIN) return { ok: false, message: `New password must be at least ${NEW_PASSWORD_MIN} characters.` };
  if (length > PASSWORD_MAX) return { ok: false, message: `New password must be ${PASSWORD_MAX} characters or fewer.` };
  return { ok: true, value: raw };
}

// Chữ viết tắt cho avatar: ký tự đầu của từ đầu và từ cuối.
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ? (Array.from(parts[0])[0] ?? "") : "";
  const last = parts.length > 1 ? (Array.from(parts[parts.length - 1] ?? "")[0] ?? "") : "";
  return (first + last).toUpperCase();
}
