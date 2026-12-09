import { Link, useLocation, useParams } from "react-router";

import type { TicketDetail } from "../../api/types";
import { formatDate, formatDateTime, formatDuration, ticketLabel } from "../../lib/format";
import { IntakeBadge, PriorityBadge, ProcessingBadge } from "../../ui/badges";
import { Banner, Icon } from "../../ui/primitives";
import { ErrorBlock, LoadingBlock, NotFoundBlock, isNotFound } from "../../ui/states";
import { ResolutionSummary } from "../conversation/ResolutionSummary";
import { TicketConversation } from "../conversation/TicketConversation";
import { useTicket } from "./queries";
import { SlaPanel } from "./SlaPanel";

const CARD = "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-lg sm:p-gutter-xl";
const DT = "font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted";

function Targets({ title, priority, first, resolution }: { title: string; priority: TicketDetail["priority"]; first: number; resolution: number }) {
  return (
    <div className="flex flex-col gap-gutter-sm">
      <h3 className="font-label text-label-md font-semibold">{title}</h3>
      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
        <div>
          <dt className={DT}>Priority</dt>
          <dd className="mt-gutter-xs">
            <PriorityBadge value={priority} />
          </dd>
        </div>
        <div>
          <dt className={DT}>First response</dt>
          <dd className="font-label text-label-md tabular-nums mt-gutter-xs">{formatDuration(first)}</dd>
        </div>
        <div>
          <dt className={DT}>Resolution</dt>
          <dd className="font-label text-label-md tabular-nums mt-gutter-xs">{formatDuration(resolution)}</dd>
        </div>
      </dl>
    </div>
  );
}

// Chi tiết tối thiểu cho Customer: chỉ dữ liệu Customer được phép thấy. Không có ID người yêu cầu/Agent, ghi chú nội bộ hay audit.
export function CustomerTicketDetailPage() {
  const { id = "" } = useParams();
  const location = useLocation();
  const justCreated = (location.state as { justCreated?: boolean } | null)?.justCreated === true;
  const query = useTicket<TicketDetail>(id);

  if (query.isPending) return <LoadingBlock label="Loading request…" />;
  if (query.isError) {
    return (
      <div className="max-w-4xl mx-auto w-full">
        <Link to="/customer/requests" className="inline-flex items-center gap-gutter-xs font-label text-label-md text-light-link dark:text-dark-link hover:underline">
          <Icon name="arrow_back" className="text-[18px]" />
          <span>Back to My requests</span>
        </Link>
        {isNotFound(query.error) ? <NotFoundBlock /> : <ErrorBlock error={query.error} what="this request" onRetry={() => void query.refetch()} />}
      </div>
    );
  }

  const ticket = query.data;
  const { review } = ticket;
  return (
    <div className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-xl">
      <div>
        <Link to="/customer/requests" className="inline-flex items-center gap-gutter-xs font-label text-label-md text-light-link dark:text-dark-link hover:underline mb-gutter-sm">
          <Icon name="arrow_back" className="text-[18px]" />
          <span>Back to My requests</span>
        </Link>
        <div className="flex flex-wrap items-center gap-gutter-sm mb-gutter-xs">
          <span className={`${DT} tabular-nums`}>{ticketLabel(ticket.id)}</span>
          <IntakeBadge value={ticket.intakeStatus} />
          {ticket.processingStatus ? <ProcessingBadge value={ticket.processingStatus} /> : null}
          {ticket.priority ? <PriorityBadge value={ticket.priority} /> : null}
        </div>
        <h1 className="font-title text-page-title-mobile sm:text-ticket-title text-balance">{ticket.subject}</h1>
        <p className={`${DT} tabular-nums mt-gutter-xs`}>
          Submitted {formatDateTime(ticket.createdAt)} UTC · Updated {formatDateTime(ticket.updatedAt)} UTC
        </p>
      </div>

      {justCreated ? <Banner tone="success">Your request was submitted and is now Pending review. We&apos;ll notify you when it&apos;s reviewed.</Banner> : null}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-gutter-xl items-start">
        <div className="flex flex-col gap-gutter-xl min-w-0">
      <section aria-labelledby="h-desc" className={CARD}>
        <h2 id="h-desc" className="font-title text-panel-title mb-gutter-md">
          Description
        </h2>
        <p className="font-body text-body-lg whitespace-pre-wrap text-pretty break-words">{ticket.description}</p>
      </section>

      {ticket.intakeStatus === "ACCEPTED" ? (
        <>
          {ticket.processingStatus === "WAITING_FOR_CUSTOMER" ? <Banner tone="warning">The support agent is waiting for your reply. Send a message below so work can continue.</Banner> : null}
          {ticket.processingStatus === "RESOLVED" ? <Banner tone="success">This request was resolved. See the conversation below for the latest messages.</Banner> : null}
          {ticket.processingStatus === "RESOLVED" || ticket.processingStatus === "CLOSED" ? <ResolutionSummary ticketId={ticket.id} refreshToken={`${ticket.processingStatus}|${ticket.updatedAt}`} /> : null}
          <TicketConversation key={ticket.id} ticketId={ticket.id} canReply={ticket.processingStatus === "OPEN" || ticket.processingStatus === "IN_PROGRESS" || ticket.processingStatus === "WAITING_FOR_CUSTOMER"} onChanged={() => void query.refetch()} refreshToken={`${ticket.processingStatus}|${ticket.updatedAt}`} />
        </>
      ) : null}
        </div>
        <div className="flex flex-col gap-gutter-xl min-w-0">
      <section aria-labelledby="h-project" className={CARD}>
        <h2 id="h-project" className="font-title text-panel-title mb-gutter-md">
          Project
        </h2>
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-lg">
          <div>
            <dt className={DT}>Project code</dt>
            <dd className="font-label text-label-md mt-gutter-xs break-all">{ticket.project.code}</dd>
          </div>
          <div>
            <dt className={DT}>Project name</dt>
            <dd className="font-body text-body-md mt-gutter-xs text-pretty">{ticket.project.name}</dd>
          </div>
          <div>
            <dt className={DT}>Handover date</dt>
            <dd className="font-label text-label-md tabular-nums mt-gutter-xs">{formatDate(ticket.project.handedOverAt)}</dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="h-review" className={`${CARD} flex flex-col gap-gutter-lg`}>
        <h2 id="h-review" className="font-title text-panel-title">
          Official values
        </h2>
        <Targets title="Proposed" priority={review.proposed.priority} first={review.proposed.firstResponseTargetMinutes} resolution={review.proposed.resolutionTargetMinutes} />
        {ticket.intakeStatus === "PENDING_REVIEW" ? (
          <>
            <div>
              <h3 className="font-label text-label-md font-semibold">Applied</h3>
              <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted mt-gutter-xs">Not applied yet. SLA starts on acceptance.</p>
            </div>
            <Banner tone="warning">Waiting for review. An administrator will accept or reject this request.</Banner>
          </>
        ) : null}
        {ticket.intakeStatus === "ACCEPTED" && review.confirmed ? (
          <>
            <Targets title="Applied" priority={review.confirmed.priority} first={review.confirmed.firstResponseTargetMinutes} resolution={review.confirmed.resolutionTargetMinutes} />
            {review.adjustmentReason ? (
              <div>
                <h3 className="font-label text-label-md font-semibold">Reason for adjustment</h3>
                <p className="font-body text-body-md whitespace-pre-wrap break-words mt-gutter-xs">{review.adjustmentReason}</p>
              </div>
            ) : null}
          </>
        ) : null}
        {ticket.intakeStatus === "REJECTED" ? (
          <div>
            <Banner tone="danger">This request was rejected.</Banner>
            <h3 className="font-label text-label-md font-semibold mt-gutter-md">Reason for rejection</h3>
            <p className="font-body text-body-md whitespace-pre-wrap break-words mt-gutter-xs">{review.rejectionReason ?? "—"}</p>
          </div>
        ) : null}
      </section>

          {ticket.intakeStatus === "ACCEPTED" ? <SlaPanel sla={ticket.sla} compact /> : null}
        </div>
      </div>
    </div>
  );
}
