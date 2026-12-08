import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router";

import { requestClaim } from "../../api/endpoints/tickets";
import { ApiError, NetworkError, isIgnorable } from "../../api/errors";
import type { AgentAssignedTicketDetail, Claim, TicketCandidate } from "../../api/types";
import { formatDate, formatDateTime, formatDuration, ticketLabel } from "../../lib/format";
import { PriorityBadge, ProcessingBadge, RelationBadge } from "../../ui/badges";
import { Banner, Icon, PrimaryButton } from "../../ui/primitives";
import { ErrorBlock, LoadingBlock } from "../../ui/states";
import { useSession } from "../../session/session";
import { agentTicketKey, claimsKey, useAgentTicket, useMyClaims } from "./queries";
import { TicketConversation } from "../conversation/TicketConversation";
import { SlaPanel } from "../tickets/SlaPanel";
import { ProcessingActions } from "./ProcessingActions";

const CARD = "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-lg sm:p-gutter-xl";
const DT = "font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted";
const LINK = "font-label text-label-md text-light-link dark:text-dark-link hover:underline";
const BACK = "inline-flex items-center gap-gutter-xs font-label text-label-md text-light-link dark:text-dark-link hover:underline";

// docs/05 #22–23 và handler conversation.service.ts: chỉ nhận tin nhắn/ghi chú ở OPEN, IN_PROGRESS, WAITING_FOR_CUSTOMER.
const CONVERSATION_OPEN: (string | null)[] = ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER"];

const CONFLICT_TEXT = "This ticket was assigned or is no longer open for claims.";

function BackLink() {
  return (
    <Link to="/agent/queue" className={BACK}>
      <Icon name="arrow_back" className="text-[18px]" />
      <span>Back to Work queue</span>
    </Link>
  );
}

// Ticket có thể đăng ký nhận (TicketCandidate): chỉ hiện các trường API trả về. Claim đang chờ kiểm bằng GET /me/claim-requests.
function CandidateView({ ticket, onConflict, conflict }: { ticket: TicketCandidate; conflict: boolean; onConflict: () => void }) {
  const userId = useSession().user?.id;
  const queryClient = useQueryClient();
  const inFlight = useRef(false);
  const [notice, setNotice] = useState<{ tone: "success" | "warning" | "danger"; text: string } | null>(null);
  const pendingQuery = useMyClaims({ page: 1, pageSize: 1, ticketId: ticket.id, status: "PENDING" });
  const hasPending = (pendingQuery.data?.pagination?.total ?? 0) > 0;

  const claim = useMutation({
    mutationFn: () => requestClaim(ticket.id),
    onSuccess: (result) => {
      setNotice({ tone: "success", text: "Assignment requested. An admin will review it." });
      // Hiện ngay trạng thái chờ từ response đã được xác nhận, rồi làm mới các danh sách liên quan.
      queryClient.setQueryData(
        [...claimsKey(userId), { page: 1, pageSize: 1, ticketId: ticket.id, status: "PENDING" }],
        { data: [result.data as Claim], pagination: { page: 1, pageSize: 1, total: 1 } },
      );
      void queryClient.invalidateQueries({ queryKey: claimsKey(userId) });
    },
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      // Không tự gửi lại: luôn tải lại trạng thái thật rồi để Agent tự quyết định.
      void queryClient.invalidateQueries({ queryKey: claimsKey(userId) });
      if (failure instanceof ApiError) {
        if (failure.code === "CLAIM_ALREADY_PENDING") return setNotice(null);
        if (failure.code === "ALREADY_ASSIGNED" || failure.code === "STATE_CONFLICT") {
          void queryClient.invalidateQueries({ queryKey: ["tickets", userId ?? null] });
          void queryClient.invalidateQueries({ queryKey: agentTicketKey(userId, ticket.id) });
          return onConflict();
        }
        if (failure.status === 404) {
          void queryClient.invalidateQueries({ queryKey: agentTicketKey(userId, ticket.id) });
          return onConflict();
        }
        if (failure.status === 403) return setNotice({ tone: "danger", text: "You can't request assignment right now. Check that your account is active." });
        if (failure.code === "RATE_LIMITED") return setNotice({ tone: "danger", text: "Too many attempts. Wait a moment, then try again." });
        return setNotice({ tone: "warning", text: "We couldn't confirm the request. Check My claims before trying again." });
      }
      setNotice({ tone: "warning", text: failure instanceof NetworkError ? "Can't reach the server, so we couldn't confirm the request. Check My claims before trying again." : "We couldn't confirm the request. Check My claims before trying again." });
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  function onRequest() {
    if (inFlight.current || claim.isPending) return;
    setNotice(null);
    inFlight.current = true;
    claim.mutate();
  }

  return (
    <div className="max-w-4xl mx-auto w-full flex flex-col gap-gutter-lg">
      <BackLink />
      <div>
        <div className="flex flex-wrap items-center gap-gutter-sm mb-gutter-sm">
          <span className={`${DT} tabular-nums`}>{ticketLabel(ticket.id)}</span>
          <RelationBadge value={ticket.relation} />
          <ProcessingBadge value={ticket.processingStatus} />
          <PriorityBadge value={ticket.priority} />
        </div>
        <h1 className="font-title text-ticket-title text-balance break-words">{ticket.subject}</h1>
      </div>

      <section className={`${CARD} flex flex-col gap-gutter-lg`} aria-labelledby="h-description">
        <div>
          <h2 id="h-description" className="font-title text-panel-title mb-gutter-sm">
            Description
          </h2>
          <p className="font-body text-body-lg text-pretty whitespace-pre-line break-words">{ticket.description}</p>
        </div>

        {conflict ? (
          <div role="alert" className="pt-gutter-lg border-t border-light-outline dark:border-dark-outline">
            <div className="flex flex-wrap items-center justify-between gap-gutter-md rounded-sm bg-light-status-danger dark:bg-dark-status-danger text-light-on-status-danger dark:text-dark-on-status-danger p-gutter-md">
              <span className="font-body text-body-md">{CONFLICT_TEXT}</span>
              <Link to="/agent/queue" className="font-label text-label-md underline">
                Back to Work queue
              </Link>
            </div>
          </div>
        ) : (
          <div className="pt-gutter-lg border-t border-light-outline dark:border-dark-outline flex flex-col gap-gutter-md">
            {notice ? (
              <Banner tone={notice.tone} role={notice.tone === "success" ? "status" : "alert"}>
                {notice.text}
              </Banner>
            ) : null}
            {pendingQuery.isPending ? (
              <LoadingBlock label="Checking your claims…" />
            ) : pendingQuery.isError && !pendingQuery.data ? (
              <ErrorBlock error={pendingQuery.error} what="your claim status" onRetry={() => void pendingQuery.refetch()} />
            ) : hasPending ? (
              <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                <div className="flex items-center gap-gutter-sm">
                  <span className="inline-flex px-gutter-sm py-gutter-xs rounded-sm font-badge text-badge bg-light-status-warning dark:bg-dark-status-warning text-light-on-status-warning dark:text-dark-on-status-warning">Pending approval</span>
                  <span className={DT}>Claim already pending for this ticket.</span>
                </div>
                <Link to="/agent/claims" className={LINK}>
                  View in My claims
                </Link>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-end gap-gutter-sm">
                <PrimaryButton type="button" disabled={claim.isPending} onClick={onRequest}>
                  {claim.isPending ? "Requesting…" : "Request assignment"}
                </PrimaryButton>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

// Ticket giao cho chính Agent: chỉ đọc. Các thao tác xử lý (Start, Wait, Resume, Resolve) thuộc nhóm sau.
function AssignedView({ ticket, onChanged }: { ticket: AgentAssignedTicketDetail; onChanged: () => void }) {
  const confirmed = ticket.review.confirmed;
  return (
    <div className="max-w-6xl mx-auto w-full flex flex-col gap-gutter-lg">
      <BackLink />
      <div>
        <div className="flex flex-wrap items-center gap-gutter-sm mb-gutter-sm">
          <span className={`${DT} tabular-nums`}>{ticketLabel(ticket.id)}</span>
          <RelationBadge value={ticket.relation} />
          <ProcessingBadge value={ticket.processingStatus} />
          <PriorityBadge value={ticket.priority} />
        </div>
        <h1 className="font-title text-ticket-title text-balance break-words">{ticket.subject}</h1>
        <p className={`${DT} mt-gutter-xs`}>
          Created {formatDateTime(ticket.createdAt)} UTC · Updated {formatDateTime(ticket.updatedAt)} UTC
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-gutter-lg items-start">
        <div className="flex flex-col gap-gutter-lg min-w-0 order-2 lg:order-1">
      <section className={CARD} aria-labelledby="h-description">
        <h2 id="h-description" className="font-title text-panel-title mb-gutter-sm">
          Description
        </h2>
        <p className="font-body text-body-lg text-pretty whitespace-pre-line break-words">{ticket.description}</p>
      </section>
          <TicketConversation key={ticket.id} ticketId={ticket.id} canReply={CONVERSATION_OPEN.includes(ticket.processingStatus)} canNote={CONVERSATION_OPEN.includes(ticket.processingStatus)} onChanged={onChanged} refreshToken={`${ticket.processingStatus}|${ticket.updatedAt}`} />
        </div>
        <div className="flex flex-col gap-gutter-lg min-w-0 order-1 lg:order-2">
          <ProcessingActions key={ticket.id} ticket={ticket} onChanged={onChanged} />
      <section className={CARD} aria-labelledby="h-project">
        <h2 id="h-project" className="font-title text-panel-title mb-gutter-md">
          Project
        </h2>
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
          <div>
            <dt className={DT}>Project code</dt>
            <dd className="font-label text-label-md mt-gutter-xs">{ticket.project.code}</dd>
          </div>
          <div>
            <dt className={DT}>Project name</dt>
            <dd className="font-label text-label-md mt-gutter-xs break-words">{ticket.project.name}</dd>
          </div>
          <div>
            <dt className={DT}>Handover date</dt>
            <dd className="font-label text-label-md mt-gutter-xs tabular-nums">{formatDate(ticket.project.handedOverAt)}</dd>
          </div>
        </dl>
      </section>
      {confirmed ? (
        <section className={CARD} aria-labelledby="h-targets">
          <h2 id="h-targets" className="font-title text-panel-title mb-gutter-md">
            Service targets
          </h2>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
            <div>
              <dt className={DT}>Priority</dt>
              <dd className="mt-gutter-xs">
                <PriorityBadge value={confirmed.priority} />
              </dd>
            </div>
            <div>
              <dt className={DT}>First response</dt>
              <dd className="font-label text-label-md tabular-nums mt-gutter-xs">{formatDuration(confirmed.firstResponseTargetMinutes)}</dd>
            </div>
            <div>
              <dt className={DT}>Resolution</dt>
              <dd className="font-label text-label-md tabular-nums mt-gutter-xs">{formatDuration(confirmed.resolutionTargetMinutes)}</dd>
            </div>
          </dl>
        </section>
      ) : null}
          <SlaPanel sla={ticket.sla} compact />
        </div>
      </div>
    </div>
  );
}

export function AgentTicketPage() {
  const { id = "" } = useParams();
  const location = useLocation();
  const query = useAgentTicket(id);
  const [conflict, setConflict] = useState(false);

  if (query.isPending) return <LoadingBlock label="Loading ticket…" />;
  const notFound = query.error instanceof ApiError && query.error.status === 404;
  if (query.isError && !query.data) {
    if (notFound) {
      return (
        <section role="status" className="max-w-4xl mx-auto w-full bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-xl flex flex-col items-start gap-gutter-md">
          <h1 className="font-title text-ticket-title">Ticket not found</h1>
          <p className="font-body text-body-lg text-light-on-surface-muted dark:text-dark-on-surface-muted">This ticket does not exist or is not available to you.</p>
          <Link to={(location.state as { backTo?: string } | null)?.backTo === "/agent/claims" ? "/agent/claims" : "/agent/queue"} className="min-h-[44px] sm:min-h-[40px] inline-flex items-center px-gutter-xl rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-hover font-button text-button-primary">
            {(location.state as { backTo?: string } | null)?.backTo === "/agent/claims" ? "Back to My claims" : "Back to Work queue"}
          </Link>
        </section>
      );
    }
    return (
      <div className="max-w-4xl mx-auto w-full flex flex-col gap-gutter-md">
        <BackLink />
        <ErrorBlock error={query.error} what="this ticket" onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const ticket = query.data!;
  return ticket.relation === "CANDIDATE" ? <CandidateView ticket={ticket} conflict={conflict} onConflict={() => setConflict(true)} /> : <AssignedView ticket={ticket} onChanged={() => void query.refetch()} />;
}
