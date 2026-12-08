import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { resolveTicket, resumeTicket, startTicket, waitForCustomer } from "../../api/endpoints/workflow";
import { ApiError, NetworkError, isIgnorable } from "../../api/errors";
import type { AgentAssignedTicketDetail, TransitionResult } from "../../api/types";
import { codePointLength } from "../../lib/codepoints";
import { useSession } from "../../session/session";
import { messagesKey } from "../conversation/TicketConversation";
import { Banner, Icon } from "../../ui/primitives";

const CARD = "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-lg sm:p-gutter-xl";
const MAX = 4000;
const BTN = "min-h-[44px] sm:min-h-[40px] px-gutter-xl rounded-sm font-button text-button-primary disabled:opacity-60";
const PRIMARY = `${BTN} bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary`;
const SECONDARY = `${BTN} border border-light-outline dark:border-dark-outline hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover`;

type Action = "start" | "wait" | "resume" | "resolve";
type Notice = { tone: "success" | "danger" | "warning"; text: string } | null;

const DONE: Record<Action, string> = {
  start: "Work started. The ticket is now In progress.",
  wait: "The customer has been asked for more information. The ticket is now Waiting for customer.",
  resume: "Work resumed. The ticket is now In progress.",
  resolve: "Ticket resolved. An admin can now close it.",
};

// Chỉ Agent đang phụ trách (relation ASSIGNED_TO_ME) thấy khối này. Nút chỉ là gợi ý theo trạng thái server trả về;
// backend vẫn kiểm quyền và chuyển trạng thái (docs/05 #16–19).
export function ProcessingActions({ ticket, onChanged }: { ticket: AgentAssignedTicketDetail; onChanged: () => void }) {
  const userId = useSession().user?.id;
  const queryClient = useQueryClient();
  const [form, setForm] = useState<"wait" | "resolve" | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const inFlight = useRef(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const status = ticket.processingStatus;

  // Đổi trạng thái từ nơi khác (tải lại) thì đóng form đang mở để không gửi nhầm hành động cũ.
  useEffect(() => {
    setForm(null);
    setText("");
    setError("");
  }, [status]);

  const mutation = useMutation<TransitionResult, unknown, { action: Action; text?: string }>({
    mutationFn: async ({ action, text: value }) => {
      const result =
        action === "start" ? await startTicket(ticket.id) : action === "resume" ? await resumeTicket(ticket.id) : action === "wait" ? await waitForCustomer(ticket.id, value ?? "") : await resolveTicket(ticket.id, value ?? "");
      return result.data;
    },
    onSuccess: (_result, { action }) => {
      setForm(null);
      setText("");
      setError("");
      setNotice({ tone: "success", text: DONE[action] });
      void queryClient.invalidateQueries({ queryKey: ["tickets", userId ?? null] });
      void queryClient.invalidateQueries({ queryKey: messagesKey(userId, ticket.id) });
      onChanged();
    },
    onError: (failure, { action }) => {
      if (isIgnorable(failure)) return;
      if (failure instanceof ApiError) {
        if (failure.code === "VALIDATION_ERROR") {
          const message = failure.fieldMessage(action === "wait" ? "message" : "summary");
          setError(message ?? "Check the text and try again.");
          return textRef.current?.focus();
        }
        if (failure.status === 409) {
          onChanged();
          return setNotice({ tone: "warning", text: "This ticket's status changed, so the action wasn't applied. The latest state has been loaded." });
        }
        if (failure.status === 403) return setNotice({ tone: "danger", text: "Only the assigned agent can do this." });
        if (failure.status === 404) return setNotice({ tone: "danger", text: "This ticket is no longer available to you." });
        return setNotice({ tone: "danger", text: failure.code === "RATE_LIMITED" ? "Too many attempts. Wait a moment, then try again." : "Something went wrong on our side. The change wasn't saved. Try again." });
      }
      // Không rõ thao tác đã ghi chưa: không tự gửi lại, tải lại trạng thái để người dùng tự kiểm.
      onChanged();
      setNotice({ tone: "warning", text: failure instanceof NetworkError ? "Can't reach the server, so we couldn't confirm the change. Check the ticket status before trying again." : "We couldn't confirm the change. Check the ticket status before trying again." });
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  function run(action: Action, value?: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setNotice(null);
    mutation.mutate(value === undefined ? { action } : { action, text: value });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    const value = text.trim();
    const length = codePointLength(value);
    const what = form === "wait" ? "A message for the customer" : "A resolution summary";
    if (length < 1) {
      setError(`${what} is required.`);
      return textRef.current?.focus();
    }
    if (length > MAX) {
      setError(`${what} must be ${MAX.toLocaleString("en-US")} characters or fewer.`);
      return textRef.current?.focus();
    }
    setError("");
    run(form, value);
  }

  const busy = mutation.isPending;
  const terminal = status === "RESOLVED" || status === "CLOSED";

  return (
    <section aria-labelledby="h-actions" className={`${CARD} flex flex-col gap-gutter-md`}>
      <h2 id="h-actions" className="font-title text-panel-title">
        Actions
      </h2>
      {notice ? (
        <Banner tone={notice.tone}>{notice.text}</Banner>
      ) : null}

      {terminal ? (
        <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">
          {status === "RESOLVED" ? "You resolved this ticket. An admin will close it." : "This ticket is closed."}
        </p>
      ) : null}

      {status === "OPEN" ? (
        <div>
          <button type="button" disabled={busy} onClick={() => run("start")} className={PRIMARY}>
            {busy ? "Starting…" : "Start work"}
          </button>
        </div>
      ) : null}

      {status === "WAITING_FOR_CUSTOMER" ? (
        <div className="flex flex-col gap-gutter-sm">
          <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">Waiting for the customer. Resume once they have replied.</p>
          <div>
            <button type="button" disabled={busy} onClick={() => run("resume")} className={PRIMARY}>
              {busy ? "Resuming…" : "Resume work"}
            </button>
          </div>
        </div>
      ) : null}

      {status === "IN_PROGRESS" && !form ? (
        <div className="flex flex-col gap-gutter-sm">
          <button type="button" onClick={() => { setForm("resolve"); setNotice(null); }} className={`${PRIMARY} w-full`}>
            Mark as resolved
          </button>
          <button type="button" onClick={() => { setForm("wait"); setNotice(null); }} className={`${SECONDARY} w-full`}>
            Request more information
          </button>
        </div>
      ) : null}

      {form ? (
        <form onSubmit={submit} noValidate className="flex flex-col gap-gutter-sm">
          <label htmlFor="action-text" className="font-label text-label-md">
            {form === "wait" ? "Message for the customer" : "Resolution summary"}
          </label>
          <textarea
            id="action-text"
            ref={textRef}
            autoFocus
            rows={4}
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby="action-hint action-error"
            className="w-full rounded-sm border border-light-outline-input dark:border-dark-outline-input bg-light-surface dark:bg-dark-surface-input p-gutter-md font-body text-body-md"
          />
          <p id="action-hint" className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">
            {form === "wait" ? "The customer can read this message. It also counts as your first public response." : "The customer can read this summary."}
          </p>
          {error ? (
            <p id="action-error" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger flex items-center gap-gutter-xs">
              <Icon name="error" className="text-[16px]" />
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-gutter-md">
            <button type="submit" disabled={busy} className={PRIMARY}>
              {busy ? "Saving…" : form === "wait" ? "Send and wait" : "Resolve ticket"}
            </button>
            <button type="button" disabled={busy} onClick={() => { setForm(null); setText(""); setError(""); }} className={SECONDARY}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
