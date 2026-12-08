import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";

import { acceptTicket, getSlaOptions, rejectTicket } from "../../api/endpoints/tickets";
import { ApiError, NetworkError, isIgnorable } from "../../api/errors";
import { GENERIC_DECISION_MESSAGE } from "../../api/messages";
import { type AdminTicketDetail, PRIORITIES, type Priority, type SlaOptions } from "../../api/types";
import { codePointLength } from "../../lib/codepoints";
import { formatDate, formatDateTime, formatDuration, ticketLabel } from "../../lib/format";
import { PRIORITY_LABEL } from "../../lib/labels";
import { useSession } from "../../session/session";
import { IntakeBadge, PriorityBadge, ProcessingBadge } from "../../ui/badges";
import { Modal } from "../../ui/Modal";
import { useIsMobile } from "../../lib/useIsMobile";
import { Banner, Icon, PrimaryButton } from "../../ui/primitives";
import { ErrorBlock, LoadingBlock, NotFoundBlock, isNotFound } from "../../ui/states";
import { ticketKey, useTicket } from "./queries";
import { AdminTicketOps } from "./AdminTicketOps";

const CARD = "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-lg sm:p-gutter-xl";
const DT = "font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted";
const TEXTAREA =
  "w-full p-gutter-md rounded-sm border text-body-md outline-none bg-light-surface dark:bg-dark-surface-input border-light-outline-input dark:border-dark-outline-input focus:border-light-focus-ring focus:ring-2 focus:ring-light-focus-ring";
const REASON_MAX = 4000;
const REJECT_MAX = 1000;

const hasMinutes = (list: { targetMinutes: number }[], minutes: number) => list.some((option) => option.targetMinutes === minutes);

// Ticket đã được quyết định (hoặc không còn ở PENDING_REVIEW): chỉ đọc.
function DecidedPanel({ ticket }: { ticket: AdminTicketDetail }) {
  const { review } = ticket;
  const rejected = ticket.intakeStatus === "REJECTED";
  return (
    <aside aria-labelledby="h-decision" className={`${CARD} flex flex-col gap-gutter-lg`}>
      <div className="flex items-center justify-between gap-gutter-sm">
        <h2 id="h-decision" className="font-title text-panel-title">
          Review decision
        </h2>
        <IntakeBadge value={ticket.intakeStatus} />
      </div>
      <dl className="flex flex-col gap-gutter-md">
        <div>
          <dt className={DT}>Reviewed by</dt>
          <dd className="font-body text-body-md mt-gutter-xs tabular-nums">{review.reviewedByUserId ? `User #${review.reviewedByUserId}` : "—"}</dd>
        </div>
        <div>
          <dt className={DT}>Decided at</dt>
          <dd className="font-body text-body-md mt-gutter-xs tabular-nums">{review.reviewedAt ? `${formatDateTime(review.reviewedAt)} UTC` : "—"}</dd>
        </div>
        {review.confirmed ? (
          <>
            <div>
              <dt className={DT}>Priority</dt>
              <dd className="mt-gutter-xs">
                <PriorityBadge value={review.confirmed.priority} />
              </dd>
            </div>
            <div>
              <dt className={DT}>First response</dt>
              <dd className="font-label text-label-md tabular-nums mt-gutter-xs">{formatDuration(review.confirmed.firstResponseTargetMinutes)}</dd>
            </div>
            <div>
              <dt className={DT}>Resolution</dt>
              <dd className="font-label text-label-md tabular-nums mt-gutter-xs">{formatDuration(review.confirmed.resolutionTargetMinutes)}</dd>
            </div>
          </>
        ) : null}
        {rejected || review.adjustmentReason ? (
          <div>
            <dt className={DT}>{rejected ? "Reason for rejection" : "Reason for adjustment"}</dt>
            <dd className="font-body text-body-md whitespace-pre-wrap break-words mt-gutter-xs">{(rejected ? review.rejectionReason : review.adjustmentReason) ?? "—"}</dd>
          </div>
        ) : null}
      </dl>
      <Link to="/admin/tickets" className="font-label text-label-md text-light-link dark:text-dark-link underline">
        Back to all tickets
      </Link>
    </aside>
  );
}

type Notice = { tone: "success" | "danger" | "warning"; text: string } | null;

function RejectDialog({ ticketId, inline = false, onClose, onRejected, onConflict }: { ticketId: string; inline?: boolean; onClose: () => void; onRejected: (ticket: AdminTicketDetail) => void; onConflict: () => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [banner, setBanner] = useState("");
  const inFlight = useRef(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const mutation = useMutation({
    mutationFn: (value: string) => rejectTicket(ticketId, value),
    onSuccess: (result) => onRejected(result.data),
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      if (failure instanceof ApiError) {
        if (failure.code === "STATE_CONFLICT") return onConflict();
        const message = failure.code === "VALIDATION_ERROR" ? failure.fieldMessage("rejectionReason") : undefined;
        if (message) {
          setError(message);
          return textRef.current?.focus();
        }
        return setBanner(failure.code === "RATE_LIMITED" ? "Too many attempts. Wait a moment, then try again." : "Something went wrong on our side. The ticket was not rejected. Try again.");
      }
      setBanner(failure instanceof NetworkError ? "Can't reach the server. The ticket was not rejected. Try again." : "Something went wrong. The ticket was not rejected. Try again.");
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (inFlight.current) return;
    setBanner("");
    const trimmed = reason.trim();
    const length = codePointLength(trimmed);
    if (length < 1) {
      setError("Reason for rejection is required.");
      return textRef.current?.focus();
    }
    if (length > REJECT_MAX) {
      setError(`Reason for rejection must be ${REJECT_MAX} characters or fewer.`);
      return textRef.current?.focus();
    }
    setError("");
    inFlight.current = true;
    mutation.mutate(trimmed);
  }

  // Mobile (frame 13): hộp inline thay cho modal. Focus vào ô lý do khi mở, Escape trong ô = Cancel, lỗi và banner dùng role=alert.
  useEffect(() => {
    if (inline) textRef.current?.focus();
  }, [inline]);

  if (inline) {
    return (
      <form
        id="reject-box"
        aria-label="Reject ticket"
        onSubmit={submit}
        noValidate
        onKeyDown={(event) => {
          if (event.key === "Escape" && !mutation.isPending) {
            event.stopPropagation();
            onClose();
          }
        }}
        className="bg-light-surface dark:bg-dark-surface border border-light-status-danger dark:border-[#8B3038] rounded-md p-gutter-lg flex flex-col gap-gutter-sm"
      >
        {banner ? <Banner tone="danger">{banner}</Banner> : null}
        <div className="flex flex-col gap-gutter-xs">
          <label htmlFor="reject-reason" className="font-label text-label-md text-light-on-status-danger dark:text-dark-on-status-danger">
            Reason for rejection (Required)
          </label>
          <textarea
            id="reject-reason"
            ref={textRef}
            rows={2}
            value={reason}
            disabled={mutation.isPending}
            placeholder="Explain why this request cannot be accepted..."
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "reject-error" : "reject-hint"}
            onChange={(event) => {
              setReason(event.target.value);
              setError("");
            }}
            className={TEXTAREA}
          />
          <span id="reject-hint" className={DT}>
            The customer will see this reason.
          </span>
          {error ? (
            <span id="reject-error" role="alert" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">
              {error}
            </span>
          ) : null}
        </div>
        <div className="flex gap-gutter-sm">
          <button type="submit" disabled={mutation.isPending} className="flex-1 min-h-[44px] px-gutter-md rounded-sm bg-light-danger dark:bg-dark-danger text-light-on-danger dark:text-dark-on-danger font-button text-button-primary disabled:opacity-60">
            {mutation.isPending ? "Rejecting…" : "Confirm reject"}
          </button>
          <button type="button" onClick={onClose} disabled={mutation.isPending} className="px-gutter-md min-h-[44px] rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md disabled:opacity-60">
            Cancel
          </button>
        </div>
      </form>
    );
  }

  return (
    <Modal
      title="Reject ticket"
      onClose={onClose}
      busy={mutation.isPending}
      initialFocusRef={textRef}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={mutation.isPending} className="min-h-[40px] px-gutter-lg rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md">
            Cancel
          </button>
          <button type="submit" form="reject-form" disabled={mutation.isPending} className="min-h-[40px] px-gutter-lg rounded-sm bg-light-danger dark:bg-dark-danger text-light-on-danger dark:text-dark-on-danger font-button text-button-primary disabled:opacity-60">
            {mutation.isPending ? "Rejecting…" : "Reject ticket"}
          </button>
        </>
      }
    >
      <form id="reject-form" onSubmit={submit} noValidate className="flex flex-col gap-gutter-md">
        {banner ? <Banner tone="danger">{banner}</Banner> : null}
        <div className="flex flex-col gap-gutter-xs">
          <label htmlFor="reject-reason" className="font-label text-label-md">
            Reason for rejection <span aria-hidden="true">*</span>
          </label>
          <textarea
            id="reject-reason"
            ref={textRef}
            rows={4}
            value={reason}
            placeholder="Enter the reason for rejection..."
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "reject-error" : "reject-hint"}
            onChange={(event) => {
              setReason(event.target.value);
              setError("");
            }}
            className={TEXTAREA}
          />
          <span id="reject-hint" className={DT}>
            The customer will see this reason.
          </span>
          {error ? (
            <span id="reject-error" role="alert" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">
              {error}
            </span>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}

function ReviewDecision({ ticket, onDecided, onConflict }: { ticket: AdminTicketDetail; onDecided: (ticket: AdminTicketDetail, text: string) => void; onConflict: () => void }) {
  const userId = useSession().user?.id;
  const queryClient = useQueryClient();
  const { proposed } = ticket.review;
  const [priority, setPriority] = useState<Priority>(proposed.priority);
  const [mode, setMode] = useState<"keep" | "default">("keep");
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const [banner, setBanner] = useState<Notice>(null);
  const [rejecting, setRejecting] = useState(false);
  const inFlight = useRef(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [focusReason, setFocusReason] = useState(0);
  const isMobile = useIsMobile();
  const rejectOpener = useRef<HTMLButtonElement>(null);

  // Lựa chọn SLA của Priority sẽ áp dụng (Admin được gọi). Không tính công thức ở client.
  const optionsQuery = useQuery<SlaOptions>({
    queryKey: ["sla-options", userId ?? null, priority],
    queryFn: ({ signal }) => getSlaOptions(priority, signal).then((result) => result.data),
    staleTime: 0,
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
  const options = optionsQuery.data;
  const missingDefault = optionsQuery.error instanceof ApiError && optionsQuery.error.status === 404;

  // "Keep proposal" chỉ bật khi Priority không đổi và cả hai số phút vẫn nằm trong các mức của Priority đó.
  const keepAvailable =
    !!options &&
    priority === proposed.priority &&
    hasMinutes(options.options.firstResponseMinutes, proposed.firstResponseTargetMinutes) &&
    hasMinutes(options.options.resolutionMinutes, proposed.resolutionTargetMinutes);
  const effectiveMode = keepAvailable ? mode : "default";

  const onAcceptance = useMemo(() => {
    if (!options) return null;
    if (effectiveMode === "keep") return { first: proposed.firstResponseTargetMinutes, resolution: proposed.resolutionTargetMinutes };
    return { first: options.defaults.firstResponseTargetMinutes, resolution: options.defaults.resolutionTargetMinutes };
  }, [options, effectiveMode, proposed.firstResponseTargetMinutes, proposed.resolutionTargetMinutes]);

  const adjusted = !!onAcceptance && (priority !== proposed.priority || onAcceptance.first !== proposed.firstResponseTargetMinutes || onAcceptance.resolution !== proposed.resolutionTargetMinutes);

  const accept = useMutation({
    mutationFn: () =>
      acceptTicket(ticket.id, {
        priority,
        slaDecision: effectiveMode === "keep" ? "PROPOSED" : "DEFAULT",
        ...(adjusted ? { adjustmentReason: reason.trim() } : {}),
      }),
    onSuccess: (result) => onDecided(result.data, "Ticket accepted. Both SLA clocks have started."),
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      if (failure instanceof ApiError) {
        if (failure.code === "STATE_CONFLICT") return onConflict();
        if (failure.code === "VALIDATION_ERROR") {
          const message = failure.fieldMessage("adjustmentReason");
          // Một lỗi 422 ở adjustmentReason không chứng minh policy đổi: hiện đúng ô, giữ nội dung, tải lại ticket và lựa chọn để tính lại.
          void queryClient.invalidateQueries({ queryKey: ["sla-options", userId ?? null] });
          void queryClient.invalidateQueries({ queryKey: ticketKey(userId, ticket.id) });
          if (message) {
            setReasonError(message);
            setFocusReason((value) => value + 1);
            return setBanner({ tone: "warning", text: "The ticket and SLA choices were reloaded. Review the applied values and select Accept again." });
          }
          return setBanner({ tone: "danger", text: GENERIC_DECISION_MESSAGE });
        }
        return setBanner({ tone: "danger", text: failure.code === "RATE_LIMITED" ? "Too many attempts. Wait a moment, then try again." : "Something went wrong on our side. The ticket was not accepted. Try again." });
      }
      setBanner({ tone: "danger", text: failure instanceof NetworkError ? "Can't reach the server. The ticket was not accepted. Try again." : "Something went wrong. The ticket was not accepted. Try again." });
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  function onAccept() {
    if (inFlight.current || !onAcceptance) return;
    setBanner(null);
    if (adjusted) {
      const length = codePointLength(reason.trim());
      if (length < 1) {
        setReasonError("Reason for adjustment is required when official values change.");
        return reasonRef.current?.focus();
      }
      if (length > REASON_MAX) {
        setReasonError(`Reason for adjustment must be ${REASON_MAX} characters or fewer.`);
        return reasonRef.current?.focus();
      }
    }
    setReasonError("");
    inFlight.current = true;
    accept.mutate();
  }

  const busy = accept.isPending;
  // Ô lý do đang bị khóa khi request chạy: đợi mở khóa rồi mới đưa focus vào.
  useEffect(() => {
    if (focusReason > 0 && !busy) reasonRef.current?.focus();
  }, [focusReason, busy]);
  const priorityOptions = PRIORITIES.map((value) => (
    <option key={value} value={value}>
      {PRIORITY_LABEL[value]}
    </option>
  ));
  const onPriorityChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    setPriority(event.target.value as Priority);
    setMode("keep");
    setReasonError("");
  };

  // Mobile (frame 13): Proposed / To apply cạnh nhau, rồi Confirmed priority, rồi SLA targets dạng thẻ chọn.
  const compare = isMobile ? (
    <>
      <div className="grid grid-cols-2 gap-gutter-md">
        <div>
          <h3 className="font-title text-panel-title mb-gutter-xs">Proposed</h3>
          <div className="font-body text-body-md">
            Priority: <span className="font-label">{PRIORITY_LABEL[proposed.priority]}</span>
          </div>
          <div className={`${DT} mt-gutter-xs tabular-nums`}>First response: {formatDuration(proposed.firstResponseTargetMinutes)}</div>
          <div className={`${DT} tabular-nums`}>Resolution: {formatDuration(proposed.resolutionTargetMinutes)}</div>
        </div>
        <div>
          <h3 className="font-title text-panel-title mb-gutter-xs">To apply</h3>
          <div className="font-body text-body-md">
            Priority: <span className="font-label">{PRIORITY_LABEL[priority]}</span>
          </div>
          <div className={`${DT} mt-gutter-xs tabular-nums`}>
            First response: <span data-testid="apply-fr">{onAcceptance ? formatDuration(onAcceptance.first) : "—"}</span>
          </div>
          <div className={`${DT} tabular-nums`}>
            Resolution: <span data-testid="apply-res">{onAcceptance ? formatDuration(onAcceptance.resolution) : "—"}</span>
          </div>
        </div>
      </div>
      <label className="flex flex-col gap-gutter-xs">
        <span className="font-label text-label-md">Confirmed priority</span>
        <select value={priority} disabled={busy} onChange={onPriorityChange} className="h-[44px] px-gutter-md rounded-sm bg-light-surface dark:bg-dark-surface-input border border-light-outline-input dark:border-dark-outline-input text-body-md">
          {priorityOptions}
        </select>
      </label>
    </>
  ) : (
    <div className="border border-light-outline dark:border-dark-outline rounded overflow-x-auto">
      <table className="w-full border-collapse text-left">
        <thead className="bg-light-surface-subtle dark:bg-dark-surface-subtle border-b border-light-outline dark:border-dark-outline">
          <tr>
            <th scope="col" className={`py-gutter-sm px-gutter-md ${DT}`}>
              Field
            </th>
            <th scope="col" className={`py-gutter-sm px-gutter-md ${DT}`}>
              Proposed
            </th>
            <th scope="col" className={`py-gutter-sm px-gutter-md ${DT}`}>
              On acceptance
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-light-outline dark:divide-dark-outline">
          <tr>
            <th scope="row" className="py-gutter-md px-gutter-md font-label text-label-md whitespace-nowrap text-left">
              Priority
            </th>
            <td className="py-gutter-md px-gutter-md">
              <PriorityBadge value={proposed.priority} />
            </td>
            <td className="py-gutter-md px-gutter-md">
              <select
                aria-label="Priority on acceptance"
                value={priority}
                disabled={busy}
                onChange={onPriorityChange}
                className="w-full h-[36px] px-gutter-sm rounded-sm bg-light-surface dark:bg-dark-surface-input border border-light-outline-input dark:border-dark-outline-input font-body text-body-md"
              >
                {priorityOptions}
              </select>
            </td>
          </tr>
          <tr>
            <th scope="row" className="py-gutter-md px-gutter-md font-label text-label-md whitespace-nowrap text-left">
              First response
            </th>
            <td className="py-gutter-md px-gutter-md font-body text-body-md tabular-nums whitespace-nowrap">{formatDuration(proposed.firstResponseTargetMinutes)}</td>
            <td className="py-gutter-md px-gutter-md font-label text-label-md tabular-nums whitespace-nowrap text-light-on-status-info dark:text-dark-on-status-info" data-testid="apply-fr">
              {onAcceptance ? formatDuration(onAcceptance.first) : "—"}
            </td>
          </tr>
          <tr>
            <th scope="row" className="py-gutter-md px-gutter-md font-label text-label-md whitespace-nowrap text-left">
              Resolution
            </th>
            <td className="py-gutter-md px-gutter-md font-body text-body-md tabular-nums whitespace-nowrap">{formatDuration(proposed.resolutionTargetMinutes)}</td>
            <td className="py-gutter-md px-gutter-md font-label text-label-md tabular-nums whitespace-nowrap text-light-on-status-info dark:text-dark-on-status-info" data-testid="apply-res">
              {onAcceptance ? formatDuration(onAcceptance.resolution) : "—"}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  const radioClass = isMobile
    ? "flex items-center gap-gutter-sm cursor-pointer min-h-[44px] p-gutter-sm rounded-sm border border-light-outline dark:border-dark-outline"
    : "flex items-center gap-gutter-sm cursor-pointer min-h-[32px]";

  const body = (
    <>
      {banner ? <Banner tone={banner.tone}>{banner.text}</Banner> : null}
      {compare}

      {optionsQuery.isPending ? <LoadingBlock label="Loading SLA choices…" /> : null}
      {optionsQuery.isError && !missingDefault ? <ErrorBlock error={optionsQuery.error} what="the SLA choices" onRetry={() => void optionsQuery.refetch()} /> : null}
      {missingDefault ? (
        <Banner tone="danger">
          <strong className="font-semibold">Cannot accept yet.</strong> No default SLA is set for {PRIORITY_LABEL[priority]}. The ticket stays in Pending review and no SLA starts. Set a default SLA, then come back, or choose another priority.
        </Banner>
      ) : null}

      {options ? (
        <fieldset className="flex flex-col gap-gutter-sm" disabled={busy}>
          <legend className={isMobile ? "font-label text-label-md mb-gutter-xs" : "sr-only"}>{isMobile ? "SLA targets" : "SLA targets on acceptance"}</legend>
          <div className="flex flex-col gap-gutter-xs">
            <label className={`${radioClass} ${isMobile && !keepAvailable ? "opacity-60" : ""}`}>
              <input type="radio" name="sla-mode" checked={effectiveMode === "keep"} disabled={!keepAvailable} onChange={() => setMode("keep")} />
              <span className="font-body text-body-md">Keep proposal</span>
            </label>
            {!keepAvailable ? (
              <p className={`${isMobile ? "" : "ml-6 "}${DT}`}>{priority !== proposed.priority ? "Keep proposal is unavailable when priority changes." : "Keep proposal is unavailable because the proposed times are no longer valid choices."}</p>
            ) : null}
          </div>
          <label className={radioClass}>
            <input type="radio" name="sla-mode" checked={effectiveMode === "default"} onChange={() => setMode("default")} />
            <span className="font-body text-body-md">Use default SLA targets</span>
          </label>
        </fieldset>
      ) : null}

      {/* Frame 12 (desktop): chỉ hiện khi có điều chỉnh. Frame 13 (mobile): luôn hiện, "(Required)" bật khi có điều chỉnh. */}
      {adjusted || isMobile ? (
        <div className="flex flex-col gap-gutter-xs">
          <label htmlFor="adjustment-reason" className="font-label text-label-md">
            Reason for adjustment{" "}
            {isMobile ? (
              adjusted ? <span className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">(Required)</span> : null
            ) : (
              <span aria-hidden="true" className="text-light-on-status-danger dark:text-dark-on-status-danger">*</span>
            )}
          </label>
          <textarea
            id="adjustment-reason"
            ref={reasonRef}
            rows={2}
            value={reason}
            disabled={busy}
            placeholder={isMobile ? "Required if official priority or SLA targets differ from proposal" : "Explain why the official priority or SLA was adjusted..."}
            aria-required={adjusted ? true : undefined}
            aria-invalid={reasonError ? true : undefined}
            aria-describedby={reasonError ? "adjustment-error" : !adjusted && reason.trim() ? "adjustment-unsent" : undefined}
            onChange={(event) => {
              setReason(event.target.value);
              setReasonError("");
            }}
            className={TEXTAREA}
          />
          {!adjusted && reason.trim() ? (
            <span id="adjustment-unsent" className={DT}>
              Not sent: priority and SLA targets are unchanged.
            </span>
          ) : null}
          {reasonError ? (
            <span id="adjustment-error" role="alert" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">
              {reasonError}
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  );

  const actions = (
    <div className={isMobile ? "flex flex-col gap-gutter-sm pb-gutter-lg" : "flex flex-col gap-gutter-sm pt-gutter-md border-t border-light-outline dark:border-dark-outline"}>
      <PrimaryButton type="button" className="w-full" disabled={busy || !onAcceptance || missingDefault} onClick={onAccept}>
        {busy ? "Accepting…" : "Accept ticket"}
      </PrimaryButton>
      <button
        ref={rejectOpener}
        type="button"
        disabled={busy}
        aria-expanded={isMobile ? rejecting : undefined}
        aria-controls={isMobile && rejecting ? "reject-box" : undefined}
        onClick={() => setRejecting(true)}
        className={`w-full min-h-[44px] sm:min-h-[40px] px-gutter-lg rounded-sm border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface hover:bg-light-status-danger dark:hover:bg-dark-status-danger hover:text-light-on-status-danger dark:hover:text-dark-on-status-danger font-label text-label-md disabled:opacity-60 ${isMobile ? "text-light-on-status-danger dark:text-dark-on-status-danger" : ""}`}
      >
        Reject ticket
      </button>
    </div>
  );

  const dialog = rejecting ? (
    <RejectDialog
      ticketId={ticket.id}
      inline={isMobile}
      onClose={() => {
        setRejecting(false);
        if (isMobile) rejectOpener.current?.focus();
      }}
      onRejected={(next) => {
        setRejecting(false);
        onDecided(next, "Ticket rejected. No SLA was started.");
      }}
      onConflict={() => {
        setRejecting(false);
        onConflict();
      }}
    />
  ) : null;

  // Mobile: thẻ quyết định rồi hai nút nằm ngoài thẻ (frame 13). Desktop: một thẻ có tiêu đề, nút ở cuối thẻ (frame 12).
  if (isMobile) {
    return (
      <aside aria-labelledby="h-decision" className="flex flex-col gap-gutter-lg">
        <h2 id="h-decision" className="sr-only">
          Review decision
        </h2>
        <div className="bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">{body}</div>
        {dialog}
        {actions}
      </aside>
    );
  }
  return (
    <aside aria-labelledby="h-decision" className={`${CARD} flex flex-col gap-gutter-lg`}>
      <h2 id="h-decision" className="font-title text-panel-title">
        Review decision
      </h2>
      {body}
      {actions}
      {dialog}
    </aside>
  );
}

export function AdminReviewPage() {
  const isMobile = useIsMobile();
  const { id = "" } = useParams();
  const userId = useSession().user?.id;
  const queryClient = useQueryClient();
  const query = useTicket<AdminTicketDetail>(id);
  const [conflict, setConflict] = useState(false);
  const [success, setSuccess] = useState("");
  const successRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (success) successRef.current?.focus();
  }, [success]);

  function decided(ticket: AdminTicketDetail, text: string) {
    queryClient.setQueryData(ticketKey(userId, id), ticket);
    void queryClient.invalidateQueries({ queryKey: ["tickets", userId ?? null] });
    setConflict(false);
    setSuccess(text);
  }

  // Dữ liệu màn hình đã cũ: tải lại ticket và danh sách liên quan (không tự retry thao tác).
  function onConflict() {
    setSuccess("");
    setConflict(true);
    void queryClient.invalidateQueries({ queryKey: ["tickets", userId ?? null] });
    void query.refetch();
  }

  if (query.isPending) return <LoadingBlock label="Loading ticket…" />;
  if (query.isError && !query.data) {
    return isNotFound(query.error) ? <NotFoundBlock><Link to="/admin/tickets" className="font-label text-label-md text-light-link dark:text-dark-link underline">Back to all tickets</Link></NotFoundBlock> : <ErrorBlock error={query.error} what="this ticket" onRetry={() => void query.refetch()} />;
  }

  const ticket = query.data!;
  const pending = ticket.intakeStatus === "PENDING_REVIEW";
  const accepted = ticket.intakeStatus === "ACCEPTED";
  const intro = (
    <>
          <section aria-labelledby="h-desc" className={CARD}>
            <h2 id="h-desc" className="font-title text-panel-title mb-gutter-md">
              Description
            </h2>
            <p className={`${DT} tabular-nums mb-gutter-md`}>
              Requester #{ticket.requesterId} · Created {formatDateTime(ticket.createdAt)} UTC
            </p>
            <p className="font-body text-body-lg whitespace-pre-wrap text-pretty break-words">{ticket.description}</p>
          </section>
          <section aria-labelledby="h-project" className={CARD}>
            <h2 id="h-project" className="font-title text-panel-title mb-gutter-md">
              Project
            </h2>
            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-gutter-sm sm:gap-gutter-lg">
              <div>
                <dt className={DT}>{isMobile ? "Code" : "Project code"}</dt>
                <dd className="font-mono text-caption sm:font-label sm:text-label-md mt-gutter-xs break-all">{ticket.project.code}</dd>
              </div>
              <div className="col-span-2 order-3 sm:col-span-1 sm:order-2">
                <dt className={DT}>Project name</dt>
                <dd className="font-body text-body-md mt-gutter-xs text-pretty">{ticket.project.name}</dd>
              </div>
              <div className="order-2 sm:order-3">
                <dt className={DT}>Handover date</dt>
                <dd className="font-label text-label-md tabular-nums mt-gutter-xs">{formatDate(ticket.project.handedOverAt)}</dd>
              </div>
            </dl>
          </section>
    </>
  );
  return (
    <div className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-xl">
      <div>
        <div className="flex flex-wrap items-center gap-gutter-sm mb-gutter-xs">
          <span className={isMobile ? "font-mono text-caption text-light-primary dark:text-dark-link" : `${DT} tabular-nums`}>{ticketLabel(ticket.id)}</span>
          <IntakeBadge value={ticket.intakeStatus} />
          {ticket.processingStatus ? <ProcessingBadge value={ticket.processingStatus} /> : null}
        </div>
        {accepted ? (
          <h1 className="font-title text-page-title-mobile sm:text-ticket-title text-balance break-words">{ticket.subject}</h1>
        ) : (
          <>
            <h1 className="font-title text-page-title-mobile sm:text-page-title">Ticket review</h1>
            <p className={`${isMobile ? "font-label text-label-md" : "font-title text-ticket-title"} text-balance mt-gutter-xs break-words`}>{ticket.subject}</p>
          </>
        )}
      </div>

      {conflict ? (
        <div role="alert" className="rounded-sm bg-light-status-danger dark:bg-dark-status-danger text-light-on-status-danger dark:text-dark-on-status-danger px-gutter-lg py-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
          <span className="font-body text-body-md">This ticket was reviewed elsewhere. The latest state has been loaded.</span>
          <button type="button" onClick={() => setConflict(false)} className="min-h-[36px] px-gutter-md rounded-sm bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface border border-light-outline font-label text-label-md">
            Dismiss
          </button>
        </div>
      ) : null}
      {success ? (
        <div ref={successRef} tabIndex={-1} role="status" className="rounded-sm bg-light-status-success dark:bg-dark-status-success text-light-on-status-success dark:text-dark-on-status-success px-gutter-lg py-gutter-md flex items-center gap-gutter-sm focus:outline-none">
          <Icon name="check_circle" className="text-[18px]" />
          <span className="font-body text-body-md">{success}</span>
        </div>
      ) : null}

      {accepted ? (
        <AdminTicketOps key={ticket.id} ticket={ticket} intro={intro} decision={<DecidedPanel ticket={ticket} />} onChanged={() => { void query.refetch(); }} />
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_480px] gap-gutter-xl items-start">
        <div className="flex flex-col gap-gutter-xl">{intro}</div>
        {pending ? <ReviewDecision key={ticket.id} ticket={ticket} onDecided={decided} onConflict={onConflict} /> : <DecidedPanel ticket={ticket} />}
      </div>
      )}
    </div>
  );
}
