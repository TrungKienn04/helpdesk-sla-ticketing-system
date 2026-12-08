import type { IntakeStatus, ProcessingStatus } from "../../api/types";
import { INTAKE_LABEL, PROCESSING_LABEL } from "../../lib/labels";
import { LoadingBlock } from "../../ui/states";
import { BarList, CARD, DonutChart, ErrorBanner, INK, MUTED, SlaCard, Tile, type ChartItem, type Tone, useReports } from "./parts";

// Bố cục theo frame admin_overview_reports (UI_UX_FINAL_14): 4 ô tổng, Review status (donut), Processing status (danh sách có thanh), hai thẻ SLA.
// Dữ liệu: GET /reports/tickets và /reports/sla (Admin: toàn workspace). Đích link là danh sách Admin với bộ lọc backend hỗ trợ (intakeStatus, processingStatus).
const INTAKE_ROWS: { key: IntakeStatus; tone: Tone }[] = [
  { key: "PENDING_REVIEW", tone: "warning" },
  { key: "ACCEPTED", tone: "success" },
  { key: "REJECTED", tone: "danger" },
];
const PROCESSING_ROWS: { key: ProcessingStatus; tone: Tone }[] = [
  { key: "OPEN", tone: "open" },
  { key: "IN_PROGRESS", tone: "info" },
  { key: "WAITING_FOR_CUSTOMER", tone: "warning" },
  { key: "RESOLVED", tone: "success" },
  { key: "CLOSED", tone: "neutral" },
];
const intakeHref = (status: IntakeStatus) => (status === "PENDING_REVIEW" ? "/admin/review" : `/admin/tickets?intakeStatus=${status}`);
const processingHref = (status: ProcessingStatus) => `/admin/tickets?processingStatus=${status}`;

export function AdminOverviewPage() {
  const { tickets, sla, failed, pending, retry } = useReports();

  let body;
  if (failed) {
    body = <ErrorBanner text="Couldn't load the report." onRetry={retry} />;
  } else if (pending) {
    body = <LoadingBlock label="Loading the report…" />;
  } else {
    const report = tickets.data!;
    const byIntake = report.byIntakeStatus;
    const byProcessing = report.byProcessingStatus;
    const accepted = byIntake.ACCEPTED;
    const intakeItems: ChartItem[] = INTAKE_ROWS.map((row) => ({ key: row.key, label: INTAKE_LABEL[row.key], value: byIntake[row.key], tone: row.tone, to: intakeHref(row.key) }));
    const processingItems: ChartItem[] = PROCESSING_ROWS.map((row) => ({ key: row.key, label: PROCESSING_LABEL[row.key], value: byProcessing[row.key], tone: row.tone, to: processingHref(row.key) }));
    body = (
      <div className="flex flex-col gap-gutter-lg">
        <section aria-label="Totals" className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-md">
          <Tile unit label="Total tickets" value={report.total} note="All tickets in the system" to="/admin/tickets" />
          <Tile unit label="Pending review" value={byIntake.PENDING_REVIEW} note="Waiting for Accept or Reject" to="/admin/review" />
          <Tile unit label="Accepted" value={byIntake.ACCEPTED} note="Accepted by an Admin" to={intakeHref("ACCEPTED")} />
          <Tile unit label="Ready to close" value={byProcessing.RESOLVED} note="Resolved, waiting for Admin to close" to="/admin/ready-to-close" />
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
          <section aria-labelledby="h-review" className={`${CARD} p-gutter-lg flex flex-col gap-gutter-md`}>
            <div className="flex flex-col gap-[2px]">
              <h2 id="h-review" className={`text-[16px] leading-[22px] font-semibold ${INK}`}>
                Review status
              </h2>
              <p className={`text-[11.5px] ${MUTED}`}>Every ticket is counted once, by review decision.</p>
            </div>
            <DonutChart title="Review status" center="tickets" items={intakeItems} total={report.total} />
          </section>
          <section aria-labelledby="h-proc" className={`${CARD} p-gutter-lg flex flex-col gap-gutter-md`}>
            <div className="flex flex-col gap-[2px]">
              <h2 id="h-proc" className={`text-[16px] leading-[22px] font-semibold ${INK}`}>
                Processing status
              </h2>
              <p className={`text-[11.5px] ${MUTED}`}>
                Share of the {accepted} accepted ticket{accepted === 1 ? "" : "s"}. Pending and rejected tickets have no processing status.
              </p>
            </div>
            {accepted === 0 ? <p className={`text-[13px] ${MUTED}`}>No accepted tickets yet. Processing status appears once a ticket is accepted.</p> : <BarList items={processingItems} total={accepted} />}
          </section>
        </div>

        <section aria-labelledby="h-sla" className="flex flex-col gap-gutter-sm">
          <div className="flex flex-col gap-[2px]">
            <h2 id="h-sla" className={`text-[16px] leading-[22px] font-semibold ${INK}`}>
              SLA report
            </h2>
            <p className={`text-[11.5px] ${MUTED}`}>Accepted tickets with a recorded outcome for each target. Review and processing counts above are separate and never added together.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
            <SlaCard label="First response" tally={sla.data!.byType.FIRST_RESPONSE} />
            <SlaCard label="Resolution" tally={sla.data!.byType.RESOLUTION} />
          </div>
        </section>
      </div>
    );
  }

  return (
    <section className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-lg" aria-labelledby="h-overview">
      <h1 id="h-overview" className="font-title text-page-title-mobile sm:text-page-title font-bold">
        Overview &amp; reports
      </h1>
      {body}
    </section>
  );
}
