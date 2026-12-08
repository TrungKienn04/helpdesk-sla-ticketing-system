import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { getSlaReport, getTicketReport } from "../../api/endpoints/reports";
import type { SlaTally } from "../../api/types";
import { useSession } from "../../session/session";
import { Icon } from "../../ui/primitives";

// Thành phần dùng chung cho My report (Agent) và Overview & reports (Admin), theo hàm vẽ trong mẫu agent_my_report / admin_overview_reports.
// Chỉ hiển thị số do API trả; phần trăm chỉ là tỷ lệ hiển thị.
export const CARD = "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-[14px] shadow-sm";
export const MUTED = "text-light-on-surface-muted dark:text-dark-on-surface-muted";
export const INK = "text-light-on-surface dark:text-dark-on-surface";
const TRACK = "bg-light-surface-secondary dark:bg-dark-surface-hover";
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring";
const HOVER = "hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover";
const noRetryOnStatus = (count: number, error: unknown) => !(error as { status?: number }).status && count < 1;

export type Tone = "info" | "warning" | "success" | "danger" | "neutral" | "open";
export const TONE_BG: Record<Tone, string> = {
  info: "bg-light-on-status-info dark:bg-dark-on-status-info",
  warning: "bg-light-on-status-warning dark:bg-dark-on-status-warning",
  success: "bg-light-on-status-success dark:bg-dark-on-status-success",
  danger: "bg-light-on-status-danger dark:bg-dark-on-status-danger",
  neutral: "bg-light-on-status-neutral dark:bg-dark-on-status-neutral",
  open: "bg-[#7C8798] dark:bg-[#8B93A3]",
};
const TONE_TEXT: Record<Tone, string> = {
  info: "text-light-on-status-info dark:text-dark-on-status-info",
  warning: "text-light-on-status-warning dark:text-dark-on-status-warning",
  success: "text-light-on-status-success dark:text-dark-on-status-success",
  danger: "text-light-on-status-danger dark:text-dark-on-status-danger",
  neutral: "text-light-on-status-neutral dark:text-dark-on-status-neutral",
  open: "text-[#7C8798] dark:text-[#8B93A3]",
};
// Hình marker khác nhau theo thứ tự để không chỉ dựa vào màu (như mẫu).
const SHAPES = ["rounded-full", "rounded-[2px]", "[clip-path:polygon(50%_0,100%_50%,50%_100%,0_50%)]", "rounded-[40%]", "rounded-none"];

export const percent = (value: number, total: number) => (total > 0 ? `${Math.round((value * 100) / total)}%` : "0%");

export interface ChartItem {
  key: string;
  label: string;
  value: number;
  tone: Tone;
  // Đích link: chỉ truyền khi bộ lọc của đích khớp chính xác số đếm.
  to: string;
}

export const Dot = ({ tone, index }: { tone: Tone; index: number }) => <span aria-hidden="true" className={`w-[8px] h-[8px] shrink-0 ${TONE_BG[tone]} ${SHAPES[index % SHAPES.length]}`} />;
export const Bar = ({ tone, share }: { tone: Tone; share: number }) => (
  <span aria-hidden="true" className={`w-[88px] h-[4px] rounded-full shrink-0 overflow-hidden ${TRACK}`}>
    <span className={`block h-full rounded-full ${TONE_BG[tone]}`} style={{ width: `${share.toFixed(1)}%` }} />
  </span>
);

export function Tile({ label, value, note, to, unit }: { label: string; value: number; note: string; to: string; unit?: boolean }) {
  const aria = unit ? `${label}: ${value} ${value === 1 ? "ticket" : "tickets"}` : `${label}: ${value}`;
  return (
    <Link to={to} aria-label={`${aria}. Open list`} className={`${CARD} group flex flex-col gap-[6px] p-gutter-lg ${HOVER} ${FOCUS}`}>
      <span className={`flex items-center justify-between gap-gutter-sm text-[12px] font-medium ${MUTED}`}>
        {label}
        <Icon name="arrow_forward" className="text-[16px] text-light-link dark:text-dark-link" />
      </span>
      <span className={`font-mono text-[26px] leading-[30px] font-semibold tabular-nums ${INK}`}>{value}</span>
      <span className={`text-[11.5px] ${MUTED}`}>{note}</span>
    </Link>
  );
}

// Donut + chú giải. Cung chỉ vẽ cho nhóm > 0; chú giải liệt kê mọi nhóm (kể cả 0) và là bản văn bản tương đương của biểu đồ.
export function DonutChart({ title, center, items, total }: { title: string; center: string; items: ChartItem[]; total: number }) {
  const R = 44;
  const C = 2 * Math.PI * R;
  const shown = items.filter((item) => item.value > 0);
  let offset = 0;
  const summary = items.map((item) => `${item.label} ${item.value}`).join(", ");
  return (
    <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center gap-gutter-xl">
      <div className="relative w-[132px] h-[132px] shrink-0">
        <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90" role="img" aria-label={`${title}: ${summary} (${total} in total)`}>
          <circle cx="60" cy="60" r={R} fill="none" stroke="currentColor" strokeWidth="12" className="text-light-surface-secondary dark:text-dark-surface-hover" />
          {shown.map((item) => {
            const length = (item.value / total) * C;
            const dash = Math.max(0.5, length - (shown.length > 1 ? 2 : 0));
            const circle = <circle key={item.key} data-key={item.key} cx="60" cy="60" r={R} fill="none" stroke="currentColor" strokeWidth="12" className={TONE_TEXT[item.tone]} strokeDasharray={`${dash.toFixed(2)} ${(C - dash).toFixed(2)}`} strokeDashoffset={(-offset).toFixed(2)} />;
            offset += length;
            return circle;
          })}
        </svg>
        <div aria-hidden="true" className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className={`font-mono text-[22px] leading-[26px] font-semibold tabular-nums ${INK}`}>{total}</span>
          <span className={`text-[11.5px] ${MUTED}`}>{center}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 flex flex-col">
        {items.map((item, index) => (
          <li key={item.key}>
            <Link to={item.to} aria-label={`${item.label}: ${item.value} of ${total}. Open list`} className={`flex items-center gap-gutter-sm min-h-[34px] px-gutter-sm -mx-gutter-sm rounded-sm ${HOVER} ${FOCUS}`}>
              <Dot tone={item.tone} index={index} />
              <span className={`flex-1 min-w-0 truncate font-body text-[13px] ${item.value ? INK : MUTED}`}>{item.label}</span>
              <span className={`font-mono text-[13px] tabular-nums ${item.value ? INK : MUTED}`}>{item.value}</span>
              <span className={`w-[38px] text-right font-mono text-[11.5px] tabular-nums ${MUTED}`}>{percent(item.value, total)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Danh sách gọn có thanh tỷ lệ (procList trong mẫu admin_overview_reports).
export function BarList({ items, total }: { items: ChartItem[]; total: number }) {
  return (
    <ul className="flex flex-col">
      {items.map((item, index) => (
        <li key={item.key}>
          <Link to={item.to} aria-label={`${item.label}: ${item.value} of ${total}. Open list`} className={`flex items-center gap-gutter-sm min-h-[34px] px-gutter-sm -mx-gutter-sm rounded-sm ${HOVER} ${FOCUS}`}>
            <Dot tone={item.tone} index={index} />
            <span className={`flex-1 min-w-0 truncate font-body text-[13px] ${item.value ? INK : MUTED}`}>{item.label}</span>
            <Bar tone={item.tone} share={item.value ? Math.max(6, (item.value * 100) / total) : 0} />
            <span className={`w-[22px] text-right font-mono text-[13px] tabular-nums ${item.value ? INK : MUTED}`}>{item.value}</span>
            <span className={`w-[38px] text-right font-mono text-[11.5px] tabular-nums ${MUTED}`}>{percent(item.value, total)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function SlaCard({ label, tally }: { label: string; tally: SlaTally }) {
  const { met, breachedCompleted: late, breachedIncomplete: over } = tally;
  const n = met + late + over;
  const allMet = n > 0 && met === n;
  const head = (
    <div className="flex items-center justify-between gap-gutter-sm">
      <p className={`text-[12px] font-semibold uppercase tracking-[0.04em] ${MUTED}`}>{label}</p>
      {allMet ? <span className="text-[11.5px] font-semibold px-gutter-sm py-[1px] rounded-full bg-light-status-success dark:bg-dark-status-success text-light-on-status-success dark:text-dark-on-status-success">All met</span> : null}
    </div>
  );
  if (n === 0) {
    return (
      <div role="group" aria-label={`${label}: no outcome yet`} className={`${CARD} p-gutter-lg flex flex-col gap-gutter-sm`}>
        {head}
        <p className={`font-mono text-[22px] leading-[28px] font-semibold ${MUTED}`}>No outcome yet</p>
        <p className={`text-[11.5px] ${MUTED}`}>Counts appear once a target is met or missed. Tickets still within target are not counted.</p>
      </div>
    );
  }
  const rows: { name: string; value: number; tone: Tone }[] = [
    { name: "Met", value: met, tone: "success" },
    { name: "Completed late", value: late, tone: "warning" },
    { name: "Overdue, incomplete", value: over, tone: "danger" },
  ];
  return (
    <div role="group" aria-label={`${label}: Met ${met} of ${n} with an outcome, completed late ${late}, overdue ${over}`} className={`${CARD} p-gutter-lg flex flex-col gap-gutter-sm`}>
      {head}
      <p className="flex items-baseline gap-gutter-sm">
        <span className={`text-[13px] ${MUTED}`}>Met</span>
        <span className={`font-mono text-[26px] leading-[30px] font-semibold tabular-nums ${INK}`}>
          {met}/{n}
        </span>
        <span className={`text-[11.5px] ${MUTED}`}>{percent(met, n)} of tickets with an outcome</span>
      </p>
      {allMet ? null : (
        <div className="flex flex-col mt-gutter-xs">
          {rows.map((row, index) => (
            <div key={row.name} className="flex items-center gap-gutter-sm min-h-[28px]">
              <Dot tone={row.tone} index={index} />
              <span className={`flex-1 min-w-0 truncate text-[13px] ${row.value ? INK : MUTED}`}>{row.name}</span>
              <Bar tone={row.tone} share={row.value ? Math.max(6, (row.value * 100) / n) : 0} />
              <span className={`w-[22px] text-right font-mono text-[13px] tabular-nums ${row.value ? INK : MUTED}`}>{row.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ErrorBanner({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-sm bg-light-status-danger dark:bg-dark-status-danger text-light-on-status-danger dark:text-dark-on-status-danger px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
      <span className="font-body text-body-md">{text}</span>
      <button type="button" onClick={onRetry} className="min-h-[40px] px-gutter-md rounded-sm border border-current font-label text-label-md font-semibold">
        Try again
      </button>
    </div>
  );
}

// Hai request báo cáo thật (không query: phạm vi do server quyết định theo token). Khóa có userId để không dùng lại dữ liệu của tài khoản khác.
export function useReports() {
  const userId = useSession().user?.id ?? null;
  const tickets = useQuery({ queryKey: ["reports", userId, "tickets"], queryFn: ({ signal }) => getTicketReport(signal).then((r) => r.data), retry: noRetryOnStatus });
  const sla = useQuery({ queryKey: ["reports", userId, "sla"], queryFn: ({ signal }) => getSlaReport(signal).then((r) => r.data), retry: noRetryOnStatus });
  const retry = () => {
    if (tickets.isError) void tickets.refetch();
    if (sla.isError) void sla.refetch();
  };
  return { tickets, sla, failed: tickets.isError || sla.isError, pending: tickets.isPending || sla.isPending, retry };
}
