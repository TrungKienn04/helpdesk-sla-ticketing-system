import type { SlaCycle } from "../api/types";
import { formatDuration } from "./format";

// Hiển thị SLA từ dữ liệu server (status, dueAt, completedAt, startedAt, targetMinutes). Trạng thái và kết quả do server tính;
// ở đây chỉ đổi khoảng thời gian sang chữ. "Còn lại / quá hạn" của chu kỳ đang chạy so dueAt với đồng hồ trình duyệt và chỉ là
// thông tin hiển thị, không thay đổi trạng thái.
export type SlaTone = "ok" | "warn" | "late" | "neutral";
export interface SlaSummary {
  headline: string;
  tone: SlaTone;
}

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const value = new Date(iso).getTime();
  return Number.isNaN(value) ? null : value;
};

// Làm tròn lên phút để chu kỳ còn vài giây không hiện "0 min left".
const span = (milliseconds: number): string => formatDuration(Math.max(1, Math.ceil(milliseconds / 60_000)));

export function summarizeSla(cycle: SlaCycle, nowMs: number): SlaSummary {
  const target = formatDuration(cycle.targetMinutes);
  const due = ms(cycle.dueAt);
  const completed = ms(cycle.completedAt);
  const started = ms(cycle.startedAt);

  switch (cycle.status) {
    case "MET":
      return { headline: completed !== null && started !== null ? `${span(Math.max(0, completed - started))} / ${target}` : `Met (${target} target)`, tone: "ok" };
    case "BREACHED":
      if (completed !== null && started !== null) return { headline: `Completed late: ${span(completed - started)} / ${target}`, tone: "late" };
      return { headline: due !== null ? `Overdue by ${span(nowMs - due)} (${target} target)` : `Overdue (${target} target)`, tone: "late" };
    case "PAUSED":
      return { headline: `Paused while waiting for the customer (${target} target)`, tone: "neutral" };
    case "CANCELLED":
      return { headline: "Cancelled", tone: "neutral" };
    case "ACTIVE":
    default: {
      if (due === null) return { headline: `No due time (${target} target)`, tone: "neutral" };
      const left = due - nowMs;
      if (left < 0) return { headline: `Past due by ${span(-left)} (${target} target)`, tone: "late" };
      return { headline: `${span(left)} left (${target} target)`, tone: left <= cycle.targetMinutes * 60_000 * 0.25 ? "warn" : "ok" };
    }
  }
}
