// ID của API là chuỗi số thập phân dương trong phạm vi BIGINT UNSIGNED (docs/05, server/src/shared/ids.ts).
// Kiểm bằng chuỗi: không chuyển qua Number, nên không mất độ chính xác với số lớn.
const MAX_ID = "18446744073709551615";

// Chỉ giữ chữ số thập phân ASCII (bỏ khoảng trắng, dấu, chữ số của hệ khác).
export const digitsOnly = (value: string): string => value.replace(/[^0-9]/g, "");

export function isValidId(value: string): boolean {
  if (!/^[1-9][0-9]{0,19}$/.test(value)) return false;
  return value.length < MAX_ID.length || value <= MAX_ID;
}
