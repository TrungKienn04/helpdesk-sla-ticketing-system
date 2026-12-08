import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useRef, useState } from "react";

import { approveClaim, assignTicket, closeTicket, listAdminUsers, listTicketClaims, rejectClaim } from "../../api/endpoints/workflow";
import { ApiError, NetworkError, isIgnorable } from "../../api/errors";
import type { AdminTicketDetail, Claim } from "../../api/types";
import { codePointLength } from "../../lib/codepoints";
import { formatDateTime } from "../../lib/format";
import { digitsOnly, isValidId } from "../../lib/ids";
import { useSession } from "../../session/session";
import { ClaimBadge } from "../../ui/badges";
import { Banner } from "../../ui/primitives";
import { ErrorBlock, LoadingBlock } from "../../ui/states";
import { ResolutionSummary } from "../conversation/ResolutionSummary";
import { TicketConversation } from "../conversation/TicketConversation";
import { SlaPanel } from "./SlaPanel";

const CARD = "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-lg sm:p-gutter-xl";
const DT = "font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted";
const BTN = "min-h-[40px] px-gutter-lg rounded-sm font-button text-button-primary disabled:opacity-60";
const PRIMARY = `${BTN} bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary`;
const SECONDARY = `${BTN} border border-light-outline dark:border-dark-outline hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover`;
const INPUT = "w-full rounded-sm border border-light-outline-input dark:border-dark-outline-input bg-light-surface dark:bg-dark-surface-input p-gutter-md font-body text-body-md";
const REASON_MAX = 4000;
// docs/05 #22–23 và handler conversation.service.ts: chỉ nhận tin nhắn/ghi chú ở OPEN, IN_PROGRESS, WAITING_FOR_CUSTOMER.
const CONVERSATION_OPEN: (string | null)[] = ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER"];

type Notice = { tone: "success" | "danger" | "warning"; text: string } | null;

// Lỗi chung của các thao tác phân công. Với ALREADY_ASSIGNED, STATE_CONFLICT: dữ liệu màn hình đã cũ, tải lại và không gửi lại.
function describeFailure(failure: unknown, what: string): { text: string; reload: boolean; tone: "danger" | "warning" } {
  if (failure instanceof ApiError) {
    if (failure.code === "ALREADY_ASSIGNED") return { text: "This ticket already has an assigned agent. The latest state has been loaded.", reload: true, tone: "warning" };
    if (failure.code === "STATE_CONFLICT") return { text: "This ticket or request changed in the meantime, so nothing was applied. The latest state has been loaded.", reload: true, tone: "warning" };
    if (failure.code === "INVALID_AGENT") return { text: "This agent isn't active, so they can't be assigned.", reload: false, tone: "danger" };
    if (failure.status === 404) return { text: "This ticket or request is no longer available.", reload: true, tone: "danger" };
    if (failure.code === "RATE_LIMITED") return { text: "Too many attempts. Wait a moment, then try again.", reload: false, tone: "danger" };
    return { text: `Something went wrong on our side. ${what} wasn't saved. Try again.`, reload: false, tone: "danger" };
  }
  return { text: failure instanceof NetworkError ? `Can't reach the server, so we couldn't confirm ${what.toLowerCase()}. Check the ticket before trying again.` : `We couldn't confirm ${what.toLowerCase()}. Check the ticket before trying again.`, reload: true, tone: "warning" };
}

function ClaimRow({ claim, agentName, canDecide, busy, onApprove, onReject }: { claim: Claim; agentName: string | undefined; canDecide: boolean; busy: boolean; onApprove: () => void; onReject: (reason: string) => Promise<string | null> }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = reason.trim();
    const length = codePointLength(value);
    if (length < 1) {
      setError("Reason is required.");
      return ref.current?.focus();
    }
    if (length > REASON_MAX) {
      setError(`Reason must be ${REASON_MAX.toLocaleString("en-US")} characters or fewer.`);
      return ref.current?.focus();
    }
    const failure = await onReject(value);
    if (failure) {
      setError(failure);
      ref.current?.focus();
    }
  }

  return (
    <li className="rounded-sm border border-light-outline dark:border-dark-outline p-gutter-md flex flex-col gap-gutter-sm">
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <div>
          <span className="font-label text-label-md break-words">{agentName ?? `Agent #${claim.agentId}`}</span>
          <span className={`${DT} tabular-nums ml-gutter-sm`}>Requested {formatDateTime(claim.requestedAt)} UTC</span>
        </div>
        <ClaimBadge value={claim.status} />
      </div>
      {claim.decisionReason ? <p className="font-body text-body-md whitespace-pre-wrap break-words">{claim.decisionReason}</p> : null}
      {canDecide && claim.status === "PENDING" && !rejecting ? (
        <div className="flex flex-wrap gap-gutter-md">
          <button type="button" disabled={busy} onClick={onApprove} className={PRIMARY} aria-label={`Approve claim from ${agentName ?? `Agent #${claim.agentId}`}`}>
            Approve
          </button>
          <button type="button" disabled={busy} onClick={() => setRejecting(true)} className={SECONDARY} aria-label={`Reject claim from ${agentName ?? `Agent #${claim.agentId}`}`}>
            Reject
          </button>
        </div>
      ) : null}
      {rejecting && claim.status === "PENDING" ? (
        <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-gutter-sm">
          <label htmlFor={`reject-claim-${claim.id}`} className="font-label text-label-md">
            Reason for rejection
          </label>
          <textarea id={`reject-claim-${claim.id}`} ref={ref} autoFocus rows={3} value={reason} onChange={(event) => setReason(event.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? `reject-claim-error-${claim.id}` : undefined} className={INPUT} />
          {error ? <p id={`reject-claim-error-${claim.id}`} className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">{error}</p> : null}
          <div className="flex gap-gutter-md">
            <button type="submit" disabled={busy} className={PRIMARY}>Reject request</button>
            <button type="button" disabled={busy} onClick={() => { setRejecting(false); setError(""); }} className={SECONDARY}>Cancel</button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

// Phần vận hành của Admin cho ticket đã chấp nhận: SLA, phân công (duyệt claim hoặc gán trực tiếp), đóng ticket, trao đổi.
// Bố cục hai cột theo frame admin_ticket_assignment_claims / admin_resolved_ticket_close: cột trái nội dung và trao đổi,
// cột phải phân công, đóng ticket và quyết định xét duyệt.
export function AdminTicketOps({ ticket, intro, decision, onChanged }: { ticket: AdminTicketDetail; intro: ReactNode; decision: ReactNode; onChanged: () => void }) {
  const userId = useSession().user?.id;
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<Notice>(null);
  // Một khóa chung cho mọi thao tác ghi của ticket (duyệt claim, từ chối, gán trực tiếp, đóng): không có hai thao tác cùng bay.
  const inFlight = useRef(false);
  const [assigning, setAssigning] = useState(false);
  const unassigned = ticket.processingStatus === "OPEN" && ticket.assignedAgentId === null;

  const claims = useQuery({
    queryKey: ["claims", userId ?? null, "ticket", ticket.id],
    queryFn: ({ signal }) => listTicketClaims(ticket.id, { page: 1, pageSize: 50 }, signal),
    placeholderData: keepPreviousData,
    retry: (count, failure) => !(failure as { status?: number }).status && count < 1,
  });
  // Tên Agent chỉ để hiển thị; nếu endpoint chưa có hoặc lỗi, UI dùng ID.
  const agents = useQuery({
    queryKey: ["admin-users", userId ?? null, "agents"],
    queryFn: ({ signal }) => listAdminUsers({ page: 1, pageSize: 100, role: "AGENT", status: "ACTIVE" }, signal),
    retry: false,
    staleTime: 60_000,
  });
  const nameOf = (id: string | null) => agents.data?.data.find((user) => user.id === id)?.fullName;

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["claims", userId ?? null] });
    void queryClient.invalidateQueries({ queryKey: ["tickets", userId ?? null] });
    onChanged();
  }

  function onFailure(failure: unknown, what: string) {
    if (isIgnorable(failure)) return;
    const info = describeFailure(failure, what);
    setNotice({ tone: info.tone, text: info.text });
    if (info.reload) refresh();
  }

  const approve = useMutation({
    mutationFn: (claimId: string) => approveClaim(ticket.id, claimId),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Claim approved. The agent has been assigned." });
      refresh();
    },
    onError: (failure) => onFailure(failure, "The approval"),
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const reject = useMutation({
    mutationFn: ({ claimId, reason }: { claimId: string; reason: string }) => rejectClaim(ticket.id, claimId, reason),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Claim rejected." });
      refresh();
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const close = useMutation({
    mutationFn: () => closeTicket(ticket.id),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Ticket closed. The customer has been notified." });
      refresh();
    },
    onError: (failure) => onFailure(failure, "Closing the ticket"),
    onSettled: () => {
      inFlight.current = false;
    },
  });

  async function rejectClaimWith(claimId: string, reason: string): Promise<string | null> {
    if (inFlight.current) return null;
    inFlight.current = true;
    setNotice(null);
    try {
      await reject.mutateAsync({ claimId, reason });
      return null;
    } catch (failure) {
      if (isIgnorable(failure)) return null;
      if (failure instanceof ApiError && failure.code === "VALIDATION_ERROR") return failure.fieldMessage("decisionReason") ?? "Check the reason and try again.";
      onFailure(failure, "The rejection");
      return null;
    }
  }

  const busy = approve.isPending || reject.isPending || close.isPending || assigning;

  return (
    <div className="flex flex-col gap-gutter-xl">
      {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_400px] gap-gutter-xl items-start">
      <div className="flex flex-col gap-gutter-xl min-w-0 order-2 lg:order-1">
        {intro}
        {ticket.processingStatus === "RESOLVED" || ticket.processingStatus === "CLOSED" ? <ResolutionSummary ticketId={ticket.id} refreshToken={`${ticket.processingStatus}|${ticket.updatedAt}`} /> : null}
        <SlaPanel sla={ticket.sla} title={ticket.processingStatus === "RESOLVED" || ticket.processingStatus === "CLOSED" ? "SLA outcomes" : "SLA status"} />
        <TicketConversation ticketId={ticket.id} canReply={CONVERSATION_OPEN.includes(ticket.processingStatus)} canNote={CONVERSATION_OPEN.includes(ticket.processingStatus)} onChanged={onChanged} refreshToken={`${ticket.processingStatus}|${ticket.updatedAt}`} />
      </div>
      <div className="flex flex-col gap-gutter-xl min-w-0 order-1 lg:order-2">
      <section aria-labelledby="h-assignment" className={`${CARD} flex flex-col gap-gutter-lg`}>
        <h2 id="h-assignment" className="font-title text-panel-title">
          Assignment
        </h2>
        {ticket.assignedAgentId ? (
          <p className="font-body text-body-md">
            Assigned to <span className="font-label text-label-md">{nameOf(ticket.assignedAgentId) ?? `Agent #${ticket.assignedAgentId}`}</span>
          </p>
        ) : unassigned ? (
          <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">No agent is assigned yet. Approve a claim or assign an agent directly.</p>
        ) : null}

        <div className="flex flex-col gap-gutter-sm">
          <h3 className="font-label text-label-md font-semibold">Claim requests</h3>
          {claims.isPending ? (
            <LoadingBlock label="Loading claims…" />
          ) : claims.isError && !claims.data ? (
            <ErrorBlock error={claims.error} what="the claim requests" onRetry={() => void claims.refetch()} />
          ) : claims.data!.data.length === 0 ? (
            <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">No claim requests.</p>
          ) : (
            <ul aria-label="Claim requests" className="flex flex-col gap-gutter-sm">
              {claims.data!.data.map((claim) => (
                <ClaimRow
                  key={claim.id}
                  claim={claim}
                  agentName={nameOf(claim.agentId)}
                  canDecide={unassigned}
                  busy={busy}
                  onApprove={() => {
                    if (inFlight.current) return;
                    inFlight.current = true;
                    setNotice(null);
                    approve.mutate(claim.id);
                  }}
                  onReject={(reason) => rejectClaimWith(claim.id, reason)}
                />
              ))}
            </ul>
          )}
        </div>

        {unassigned ? <DirectAssignment lock={inFlight} busy={busy} onBusy={setAssigning} ticketId={ticket.id} agents={agents.data?.data ?? null} agentsLoading={agents.isPending} onDone={(text) => { setNotice({ tone: "success", text }); refresh(); }} onFailure={onFailure} /> : null}
      </section>

      {ticket.processingStatus === "RESOLVED" ? (
        <section aria-labelledby="h-close" className={`${CARD} flex flex-col gap-gutter-md`}>
          <h2 id="h-close" className="font-title text-panel-title">
            Close ticket
          </h2>
          <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">The agent resolved this ticket. Closing it is final and notifies the customer.</p>
          <div>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (inFlight.current) return;
                inFlight.current = true;
                setNotice(null);
                close.mutate();
              }}
              className={PRIMARY}
            >
              {close.isPending ? "Closing…" : "Close ticket"}
            </button>
          </div>
        </section>
      ) : null}

      {decision}
      </div>
      </div>
    </div>
  );
}

function DirectAssignment({ lock, busy, onBusy, ticketId, agents, agentsLoading, onDone, onFailure }: { lock: { current: boolean }; busy: boolean; onBusy: (busy: boolean) => void; ticketId: string; agents: { id: string; fullName: string; email: string }[] | null; agentsLoading: boolean; onDone: (text: string) => void; onFailure: (failure: unknown, what: string) => void }) {
  const [agentId, setAgentId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const ref = useRef<HTMLElement | null>(null);

  const mutation = useMutation({
    mutationFn: (body: { agentId: string; reason?: string }) => assignTicket(ticketId, body),
    onSuccess: () => onDone("Agent assigned."),
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      if (failure instanceof ApiError && failure.code === "VALIDATION_ERROR") {
        setError(failure.fieldMessage("agentId") ?? failure.fieldMessage("reason") ?? "Check the values and try again.");
        return ref.current?.focus();
      }
      onFailure(failure, "The assignment");
    },
    onSettled: () => {
      lock.current = false;
      onBusy(false);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    const id = agentId.trim();
    if (!id) {
      setError("Choose an agent.");
      return ref.current?.focus();
    }
    if (!isValidId(id)) {
      setError("Enter a valid agent ID.");
      return ref.current?.focus();
    }
    const note = reason.trim();
    if (codePointLength(note) > REASON_MAX) {
      setError(`Reason must be ${REASON_MAX.toLocaleString("en-US")} characters or fewer.`);
      return;
    }
    setError("");
    lock.current = true;
    onBusy(true);
    mutation.mutate(note ? { agentId: id, reason: note } : { agentId: id });
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-gutter-sm border-t border-light-outline dark:border-dark-outline pt-gutter-lg">
      <h3 className="font-label text-label-md font-semibold">Assign directly</h3>
      <label htmlFor="assign-agent" className="font-label text-label-md">
        Agent
      </label>
      {agents && agents.length > 0 ? (
        <select id="assign-agent" ref={(element) => { ref.current = element; }} value={agentId} onChange={(event) => setAgentId(event.target.value)} aria-invalid={error ? true : undefined} className={INPUT}>
          <option value="">{agentsLoading ? "Loading agents…" : "Choose an agent"}</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.fullName} (#{agent.id})
            </option>
          ))}
        </select>
      ) : (
        <>
          <input id="assign-agent" ref={(element) => { ref.current = element; }} inputMode="numeric" autoComplete="off" value={agentId} onChange={(event) => setAgentId(digitsOnly(event.target.value))} aria-invalid={error ? true : undefined} aria-describedby="assign-agent-hint" className={INPUT} />
          <p id="assign-agent-hint" className={DT}>{agentsLoading ? "Loading agents…" : "The agent list isn't available, so enter the agent's ID."}</p>
        </>
      )}
      <label htmlFor="assign-reason" className="font-label text-label-md">
        Reason (optional)
      </label>
      <textarea id="assign-reason" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} className={INPUT} />
      {error ? <p role="alert" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">{error}</p> : null}
      <div>
        <button type="submit" disabled={mutation.isPending || busy} className={PRIMARY}>
          {mutation.isPending ? "Assigning…" : "Assign agent"}
        </button>
      </div>
    </form>
  );
}
