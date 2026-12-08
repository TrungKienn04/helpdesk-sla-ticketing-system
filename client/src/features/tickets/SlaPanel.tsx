import type { SlaCycle, SlaStatus } from "../../api/types";
import { formatDateTime } from "../../lib/format";
import { summarizeSla, type SlaTone } from "../../lib/sla";
import { useNow } from "../../lib/useNow";
import { Badge } from "../../ui/badges";
import type { Tone } from "../../lib/labels";

const CARD = "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-lg sm:p-gutter-xl";
const DT = "font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted";
const TYPE_LABEL = { FIRST_RESPONSE: "First response", RESOLUTION: "Resolution" } as const;
const TONE_CLASS: Record<SlaTone, string> = {
  ok: "text-light-on-surface dark:text-dark-on-surface",
  warn: "text-light-on-status-warning dark:text-dark-on-status-warning",
  late: "text-light-on-status-danger dark:text-dark-on-status-danger",
  neutral: "text-light-on-surface-muted dark:text-dark-on-surface-muted",
};
const STATUS: Record<SlaStatus, { label: string; tone: Tone }> = {
  ACTIVE: { label: "Active", tone: "info" },
  PAUSED: { label: "Paused", tone: "warning" },
  MET: { label: "Met", tone: "success" },
  BREACHED: { label: "Breached", tone: "danger" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

// Trạng thái, mốc hạn và kết quả SLA do server tính. Client chỉ hiển thị, không suy ra kết quả từ đồng hồ trình duyệt.
// compact: cột hẹp (rail bên phải) xếp hai chu kỳ theo chiều dọc để không tràn khung.
export function SlaPanel({ sla, compact = false, title = "SLA status" }: { sla: SlaCycle[]; compact?: boolean; title?: string }) {
  const now = useNow();
  if (sla.length === 0) return null;
  return (
    <section aria-labelledby="h-sla" className={`${CARD} flex flex-col gap-gutter-lg`}>
      <h2 id="h-sla" className="font-title text-panel-title">
        {title}
      </h2>
      <div className={`grid grid-cols-1 gap-gutter-lg ${compact ? "" : "sm:grid-cols-2"}`}>
        {sla.map((cycle) => {
          const status = STATUS[cycle.status];
          const summary = summarizeSla(cycle, now);
          return (
            <div key={cycle.type} className="flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <h3 className="font-label text-label-md font-semibold">{TYPE_LABEL[cycle.type]}</h3>
                <Badge tone={status.tone}>{status.label}</Badge>
              </div>
              <p className={`font-label text-label-md ${TONE_CLASS[summary.tone]}`}>{summary.headline}</p>
              <dl className="grid grid-cols-2 gap-gutter-sm">
                <div>
                  <dt className={DT}>Due</dt>
                  <dd className="font-label text-label-md tabular-nums">{formatDateTime(cycle.dueAt)} UTC</dd>
                </div>
                <div>
                  <dt className={DT}>Completed</dt>
                  <dd className="font-label text-label-md tabular-nums">{cycle.completedAt ? `${formatDateTime(cycle.completedAt)} UTC` : "—"}</dd>
                </div>
                {cycle.breachedAt ? (
                  <div>
                    <dt className={DT}>Breached</dt>
                    <dd className="font-label text-label-md tabular-nums">{formatDateTime(cycle.breachedAt)} UTC</dd>
                  </div>
                ) : null}
              </dl>
            </div>
          );
        })}
      </div>
    </section>
  );
}
