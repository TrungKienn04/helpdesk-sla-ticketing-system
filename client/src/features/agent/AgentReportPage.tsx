import { Link } from "react-router";

import type { ProcessingStatus } from "../../api/types";
import { PROCESSING_LABEL } from "../../lib/labels";
import { LoadingBlock } from "../../ui/states";
import { CARD, DonutChart, ErrorBanner, INK, MUTED, SlaCard, Tile, type ChartItem, type Tone, useReports } from "../reports/parts";

// Bố cục theo frame agent_my_report (UI_UX_FINAL_14): 4 ô tổng, Processing status (donut), hai thẻ SLA.
const PROCESSING_ROWS: { key: ProcessingStatus; tone: Tone }[] = [
  { key: "OPEN", tone: "open" },
  { key: "IN_PROGRESS", tone: "info" },
  { key: "WAITING_FOR_CUSTOMER", tone: "warning" },
  { key: "RESOLVED", tone: "success" },
  { key: "CLOSED", tone: "neutral" },
];

// Đích là Work queue với đúng bộ lọc backend hỗ trợ: `relation=ASSIGNED_TO_ME` (đúng phạm vi của báo cáo) và, nếu có, `processing`.
const queueHref = (status?: ProcessingStatus) => `/agent/queue?${status ? `processing=${status}&` : ""}relation=ASSIGNED_TO_ME`;

// /agent/report: GET /reports/tickets và /reports/sla. Phạm vi (ticket được giao cho Agent) do server quyết định theo token.
export function AgentReportPage() {
  const { tickets, sla, failed, pending, retry } = useReports();

  let body;
  if (failed) {
    body = <ErrorBanner text="Couldn't load your report." onRetry={retry} />;
  } else if (pending) {
    body = <LoadingBlock label="Loading your report…" />;
  } else {
    const report = tickets.data!;
    const byStatus = report.byProcessingStatus;
    const accepted = report.byIntakeStatus.ACCEPTED;
    const items: ChartItem[] = PROCESSING_ROWS.map((row) => ({ key: row.key, label: PROCESSING_LABEL[row.key], value: byStatus[row.key], tone: row.tone, to: queueHref(row.key) }));
    body = (
      <div className="flex flex-col gap-gutter-lg">
        <section aria-label="Totals" className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-md">
          <Tile label="Assigned tickets" value={report.total} note="Tickets assigned to you" to={queueHref()} />
          <Tile label="In progress" value={byStatus.IN_PROGRESS} note="Being worked on" to={queueHref("IN_PROGRESS")} />
          <Tile label="Waiting for customer" value={byStatus.WAITING_FOR_CUSTOMER} note="Needs a reply from the customer" to={queueHref("WAITING_FOR_CUSTOMER")} />
          <Tile label="Resolved" value={byStatus.RESOLVED} note="Waiting for Admin to close" to={queueHref("RESOLVED")} />
        </section>

        {report.total === 0 ? (
          <div className={`${CARD} p-gutter-lg sm:p-gutter-xl flex flex-col gap-gutter-md`}>
            <h2 className={`text-[16px] leading-[22px] font-semibold ${INK}`}>No tickets assigned to you yet</h2>
            <p className={`font-body text-body-md ${MUTED}`}>Your report fills in once an Admin assigns you a ticket or approves a claim. You can request tickets from the Available tickets list.</p>
            <Link to="/agent/queue" className="inline-flex items-center justify-center self-start min-h-[44px] sm:min-h-[40px] px-gutter-lg rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-hover dark:hover:bg-dark-primary-hover font-button text-button-primary">
              Open my queue
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg items-start">
            <section aria-labelledby="h-proc" className={`${CARD} p-gutter-lg flex flex-col gap-gutter-md`}>
              <div className="flex flex-col gap-[2px]">
                <h2 id="h-proc" className={`text-[16px] leading-[22px] font-semibold ${INK}`}>
                  Processing status
                </h2>
                <p className={`text-[11.5px] ${MUTED}`}>
                  Share of your {accepted} assigned ticket{accepted === 1 ? "" : "s"}.
                </p>
              </div>
              {accepted === 0 ? <p className={`text-[13px] ${MUTED}`}>No assigned tickets yet.</p> : <DonutChart title="Processing status" center="Assigned" items={items} total={accepted} />}
            </section>
            <section aria-labelledby="h-sla" className="flex flex-col gap-gutter-sm">
              <div className="flex flex-col gap-[2px]">
                <h2 id="h-sla" className={`text-[16px] leading-[22px] font-semibold ${INK}`}>
                  SLA report
                </h2>
                <p className={`text-[11.5px] ${MUTED}`}>Your assigned tickets with a recorded outcome for each target.</p>
              </div>
              <div className="grid grid-cols-1 gap-gutter-md">
                <SlaCard label="First response" tally={sla.data!.byType.FIRST_RESPONSE} />
                <SlaCard label="Resolution" tally={sla.data!.byType.RESOLUTION} />
              </div>
            </section>
          </div>
        )}
      </div>
    );
  }

  return (
    <section className="max-w-5xl w-full mx-auto flex flex-col gap-gutter-lg" aria-labelledby="h-my-report">
      <h1 id="h-my-report" className="font-title text-page-title-mobile sm:text-page-title font-bold">
        My report
      </h1>
      {body}
    </section>
  );
}
