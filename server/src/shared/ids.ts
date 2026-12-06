// ID trong API là chuỗi số thập phân dương, nằm trong phạm vi BIGINT UNSIGNED (docs/05 mục 1).
const MAX_BIGINT_UNSIGNED = 18_446_744_073_709_551_615n;
const DECIMAL_ID = /^[1-9]\d{0,19}$/;

// Trả về chính chuỗi đó nếu hợp lệ. Kiểm phạm vi trước khi chuyển kiểu để không mất độ chính xác.
export function parseId(value: unknown): string | null {
  if (typeof value !== "string" || !DECIMAL_ID.test(value)) return null;
  return BigInt(value) <= MAX_BIGINT_UNSIGNED ? value : null;
}
