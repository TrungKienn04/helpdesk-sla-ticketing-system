// Định dạng chỉ ở lớp hiển thị. Thời điểm từ API là ISO 8601 UTC; hiển thị theo UTC như mẫu (dd/mm/yyyy HH:mm).
const pad = (value: number) => String(value).padStart(2, "0");

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

export function formatDate(iso: string | null | undefined): string {
  const text = formatDateTime(iso);
  return text === "—" ? text : text.slice(0, 10);
}

// 68 → "1 hr 8 min", 60 → "1 hr", 45 → "45 min". Chỉ hiển thị thời lượng, không suy ngược phần trăm.
export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}

export function formatPercent(percent: number): string {
  if (percent === 0) return "Default (0%)";
  return `${percent > 0 ? "+" : "−"}${Math.abs(percent)}%`;
}

// Mã hiển thị của ticket: mẫu không có mã riêng nên dùng #<id> (ID là chuỗi, giữ nguyên).
export const ticketLabel = (id: string): string => `#${id}`;
