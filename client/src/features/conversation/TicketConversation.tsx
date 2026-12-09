import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";

import { listMessages, postInternalNote, postMessage } from "../../api/endpoints/workflow";
import { ApiError, NetworkError, isIgnorable } from "../../api/errors";
import { codePointLength, initialsOf } from "../../lib/codepoints";
import { formatDateTime } from "../../lib/format";
import { useSession } from "../../session/session";
import { Badge } from "../../ui/badges";
import { Banner } from "../../ui/primitives";
import { ErrorBlock, LoadingBlock } from "../../ui/states";
import { HistoryPanel, useEventsPage } from "./TicketHistory";

const CARD = "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-lg sm:p-gutter-xl";
const MAX = 4000;
const PAGE_SIZE = 50;
const ROLE_LABEL = { CUSTOMER: "Customer", AGENT: "Agent", ADMIN: "Admin" } as const;

export const messagesKey = (userId: string | undefined, ticketId: string) => ["messages", userId ?? null, ticketId] as const;

interface Props {
  ticketId: string;
  // Có thể gửi tin nhắn công khai (Customer, Agent phụ trách, Admin) hay không. Server vẫn quyết định theo trạng thái.
  canReply: boolean;
  // Nhân viên có thể ghi chú nội bộ (Agent phụ trách, Admin). Customer không bao giờ thấy lựa chọn này.
  canNote?: boolean;
  // Gọi sau khi ghi thành công hoặc khi server báo trạng thái đã đổi, để màn hình tải lại ticket.
  onChanged?: () => void;
  // Đổi khi ticket đổi trạng thái để tab History tải lại.
  refreshToken?: string;
}

export function TicketConversation({ ticketId, canReply, canNote = false, onChanged, refreshToken }: Props) {
  const userId = useSession().user?.id;
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  // Tab chỉ có cho nhân viên: Public replies / Internal notes (frame admin_ticket_assignment_claims, agent_ticket_details_in_progress).
  const [mode, setMode] = useState<"reply" | "note" | "history">("reply");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [banner, setBanner] = useState("");
  const inFlight = useRef(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const query = useQuery({
    queryKey: [...messagesKey(userId, ticketId), page],
    queryFn: ({ signal }) => listMessages(ticketId, { page, pageSize: PAGE_SIZE }, signal),
    placeholderData: keepPreviousData,
    retry: (count, failure) => !(failure as { status?: number }).status && count < 1,
  });

  // Số trên tab History: pagination.total của GET /tickets/:id/events (server đã lọc theo quyền), không cần API riêng.
  const eventsTotal = useEventsPage(ticketId, 1, refreshToken).data?.pagination?.total;

  const send = useMutation({
    mutationFn: (body: string) => (showNotes ? postInternalNote(ticketId, body) : postMessage(ticketId, body)),
    onSuccess: () => {
      setText("");
      setBanner("");
      void queryClient.invalidateQueries({ queryKey: messagesKey(userId, ticketId) });
      onChanged?.();
    },
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      if (failure instanceof ApiError) {
        if (failure.code === "VALIDATION_ERROR") {
          setError(failure.fieldMessage("body") ?? "Check the message and try again.");
          return textRef.current?.focus();
        }
        if (failure.status === 409) {
          onChanged?.();
          return setBanner("This ticket can't take messages in its current status. The latest state has been loaded.");
        }
        if (failure.status === 403) return setBanner("You can't send messages on this ticket.");
        return setBanner(failure.code === "RATE_LIMITED" ? "Too many attempts. Wait a moment, then try again." : "Something went wrong on our side. The message was not sent. Try again.");
      }
      setBanner(failure instanceof NetworkError ? "Can't reach the server. The message was not sent. Try again." : "Something went wrong. The message was not sent. Try again.");
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    setBanner("");
    const body = text.trim();
    const length = codePointLength(body);
    if (length < 1) {
      setError("Enter a message.");
      return textRef.current?.focus();
    }
    if (length > MAX) {
      setError(`Message must be ${MAX.toLocaleString("en-US")} characters or fewer.`);
      return textRef.current?.focus();
    }
    setError("");
    inFlight.current = true;
    send.mutate(body);
  }

  const all = query.data?.data ?? [];
  const publicMessages = all.filter((message) => message.visibility === "PUBLIC");
  const noteMessages = all.filter((message) => message.visibility === "INTERNAL");
  const total = query.data?.pagination?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const showNotes = canNote && mode === "note";
  const messages = showNotes ? noteMessages : publicMessages;
  const showHistory = mode === "history";
  const label = showNotes ? "Internal note" : canNote ? "Public reply" : "Message";
  const TAB = "px-gutter-sm pb-gutter-sm border-b-2 font-label text-label-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring rounded-t-sm";
  const tabClass = (active: boolean) => `${TAB} ${active ? "border-light-primary dark:border-dark-link text-light-primary dark:text-dark-link" : "border-transparent text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"}`;

  return (
    <section aria-labelledby="h-conversation" className={`${CARD} flex flex-col gap-gutter-lg`}>
      <h2 id="h-conversation" className="font-title text-panel-title">
        Comments
      </h2>

      <div role="tablist" aria-label="Comment type" className="flex gap-gutter-lg border-b border-light-outline dark:border-dark-outline">
        <button type="button" role="tab" id="tab-public" aria-selected={mode === "reply"} aria-controls="comments-panel" onClick={() => setMode("reply")} className={tabClass(mode === "reply")}>
          {canNote ? "Public replies" : "Messages"} <span className="font-caption text-caption tabular-nums">{publicMessages.length}</span>
        </button>
        {canNote ? (
          <button type="button" role="tab" id="tab-notes" aria-selected={mode === "note"} aria-controls="comments-panel" onClick={() => setMode("note")} className={tabClass(mode === "note")}>
            Internal notes <span className="font-caption text-caption tabular-nums">{noteMessages.length}</span>
          </button>
        ) : null}
        <button type="button" role="tab" id="tab-history" aria-selected={showHistory} aria-controls="comments-panel" onClick={() => setMode("history")} className={tabClass(showHistory)}>
          History {eventsTotal !== undefined ? <span className="font-caption text-caption tabular-nums">{eventsTotal}</span> : null}
        </button>
      </div>

      <div id="comments-panel" role="tabpanel" aria-labelledby={showHistory ? "tab-history" : showNotes ? "tab-notes" : "tab-public"} className="flex flex-col gap-gutter-lg">
        {showHistory ? (
          <HistoryPanel ticketId={ticketId} {...(refreshToken !== undefined && { refreshToken })} />
        ) : query.isPending ? (
          <LoadingBlock label="Loading messages…" />
        ) : query.isError && !query.data ? (
          <ErrorBlock error={query.error} what="the conversation" onRetry={() => void query.refetch()} />
        ) : messages.length === 0 ? (
          <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">{showNotes ? "No internal notes yet." : "No public replies yet."}</p>
        ) : (
          <ol className="flex flex-col gap-gutter-md" aria-label={showNotes ? "Internal notes" : "Messages"}>
            {messages.map((message) => (
              <li key={message.id} className={`rounded-sm border p-gutter-md flex gap-gutter-md ${message.visibility === "INTERNAL" ? "border-light-status-warning dark:border-dark-status-warning bg-light-status-warning/20" : "border-light-outline dark:border-dark-outline"}`}>
                <span aria-hidden="true" className="w-[32px] h-[32px] rounded-full shrink-0 bg-light-selected dark:bg-dark-selected text-light-on-selected dark:text-dark-on-selected inline-flex items-center justify-center font-label text-caption">
                  {initialsOf(message.author.fullName)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-gutter-sm gap-y-gutter-xs font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">
                    <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface break-words">{message.author.fullName}</span>
                    <Badge tone={message.author.role === "CUSTOMER" ? "neutral" : "selected"}>{ROLE_LABEL[message.author.role]}</Badge>
                    {message.visibility === "INTERNAL" ? <Badge tone="warning">Internal</Badge> : null}
                    <time dateTime={message.createdAt} className="tabular-nums sm:ml-auto">{formatDateTime(message.createdAt)} UTC</time>
                  </div>
                  <p className="font-body text-body-md whitespace-pre-wrap break-words mt-gutter-xs">{message.body}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      {!showHistory && lastPage > 1 ? (
        <div className="flex items-center justify-between font-caption text-caption">
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline disabled:opacity-50">Earlier</button>
          <span>Page {page} of {lastPage}</span>
          <button type="button" disabled={page >= lastPage} onClick={() => setPage(page + 1)} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline disabled:opacity-50">Later</button>
        </div>
      ) : null}

      {canReply && !showHistory ? (
        <form onSubmit={submit} noValidate className="flex flex-col gap-gutter-sm border-t border-light-outline dark:border-dark-outline pt-gutter-lg">
          <label htmlFor="conversation-input" className="font-label text-label-md">{label}</label>
          <textarea
            id="conversation-input"
            ref={textRef}
            value={text}
            rows={3}
            onChange={(event) => setText(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "conversation-error" : undefined}
            className="w-full rounded-sm border border-light-outline-input dark:border-dark-outline-input bg-light-surface dark:bg-dark-surface-input p-gutter-md font-body text-body-md"
          />
          {error ? <p id="conversation-error" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">{error}</p> : null}
          {banner ? <Banner tone="danger">{banner}</Banner> : null}
          <p className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">{showNotes ? "Internal notes are visible to staff only." : canNote ? "Visible to the customer and the assigned agent." : null}</p>
          <div>
            <button type="submit" disabled={send.isPending} className="min-h-[44px] sm:min-h-[40px] px-gutter-xl rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-button text-button-primary disabled:opacity-60">
              {send.isPending ? "Sending…" : showNotes ? "Add note" : canNote ? "Send reply" : "Send message"}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
