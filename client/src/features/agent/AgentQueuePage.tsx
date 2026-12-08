import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";

import type { AgentTicketSummary, Priority, ProcessingStatus, TicketListQuery, TicketRelation, TicketSort } from "../../api/types";
import { codePointLength } from "../../lib/codepoints";
import { formatDateTime, ticketLabel } from "../../lib/format";
import { PRIORITY_LABEL, PROCESSING_LABEL } from "../../lib/labels";
import { PriorityBadge, ProcessingBadge, RelationBadge } from "../../ui/badges";
import { Icon } from "../../ui/primitives";
import { ErrorBlock } from "../../ui/states";
import { useAgentTicketList } from "./queries";

const PAGE_SIZE = 20;
const SEARCH_MAX = 200;
const CONTROL =
  "h-[44px] sm:h-[40px] px-gutter-md rounded-sm bg-light-surface dark:bg-dark-surface-input border border-light-outline-input dark:border-dark-outline-input text-body-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring";
const TH = "py-gutter-md px-gutter-lg font-label text-label-md text-light-on-surface-muted dark:text-dark-on-surface-muted whitespace-nowrap";
const TD = "py-gutter-md px-gutter-lg";
const MUTED = "font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted";
const LINK = "font-label text-label-md text-light-link dark:text-dark-link hover:underline";
const PAGE_BUTTON = "px-gutter-md py-gutter-xs rounded-sm border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface font-label text-label-md disabled:opacity-50";

const SORTS: { value: TicketSort; label: string }[] = [
  { value: "updatedAt:desc", label: "Updated: Newest" },
  { value: "createdAt:desc", label: "Created: Newest" },
];

// Agent: ticket có thể đăng ký nhận và ticket giao cho mình (GET /tickets, danh tính lấy từ token).
// Mẫu (frame 21–22) chỉ hiện "Updated" cho ticket của mình; ticket chưa nhận hiện "—".
const updatedText = (ticket: AgentTicketSummary) => (ticket.relation === "ASSIGNED_TO_ME" ? formatDateTime(ticket.updatedAt) : "—");
const toTicket = (id: string) => `/agent/tickets/${encodeURIComponent(id)}`;

// Đường dẫn từ My report: `?processing=<ProcessingStatus>&relation=ASSIGNED_TO_ME`. Chỉ nhận giá trị hợp lệ; giá trị lạ bị bỏ qua (không gửi lên API).
const PROCESSING_VALUES = Object.keys(PROCESSING_LABEL) as ProcessingStatus[];
const initialProcessing = (value: string | null): ProcessingStatus | "" => (PROCESSING_VALUES.find((status) => status === value) ?? "");
const initialRelation = (value: string | null): TicketRelation | "" => (value === "ASSIGNED_TO_ME" ? value : "");

export function AgentQueuePage() {
  const [params] = useSearchParams();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [processing, setProcessing] = useState<ProcessingStatus | "">(() => initialProcessing(params.get("processing")));
  const [relation, setRelation] = useState<TicketRelation | "">(() => initialRelation(params.get("relation")));
  const [priority, setPriority] = useState<Priority | "">("");
  const [sort, setSort] = useState<TicketSort>("updatedAt:desc");
  const [page, setPage] = useState(1);

  const searchTooLong = codePointLength(search.trim()) > SEARCH_MAX;
  // Gõ xong mới gửi; chuỗi quá dài không được gửi (giữ truy vấn hợp lệ gần nhất).
  useEffect(() => {
    if (searchTooLong) return;
    const timer = setTimeout(() => {
      setDebounced((previous) => {
        const next = search.trim();
        if (next !== previous) setPage(1);
        return next;
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [search, searchTooLong]);

  const query: TicketListQuery = {
    page,
    pageSize: PAGE_SIZE,
    sort,
    ...(debounced ? { q: debounced } : {}),
    ...(processing ? { processingStatus: processing } : {}),
    ...(relation ? { relation } : {}),
    ...(priority ? { priority } : {}),
  };
  const result = useAgentTicketList(query);
  const filtered = !!debounced || !!processing || !!priority || !!relation;

  const total = result.data?.pagination?.total ?? 0;
  const pageSize = result.data?.pagination?.pageSize ?? PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rows: AgentTicketSummary[] = result.data?.data ?? [];
  const showError = result.isError && !result.data;

  function reset<T>(setter: (value: T) => void) {
    return (value: T) => {
      setter(value);
      setPage(1);
    };
  }

  function clearFilters() {
    setSearch("");
    setDebounced("");
    setProcessing("");
    setPriority("");
    setRelation("");
    setPage(1);
  }

  return (
    <div className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-xl">
      <h1 className="font-title text-page-title-mobile sm:text-page-title">Work queue</h1>

      <section aria-label="Filter work queue" className="bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded p-gutter-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[minmax(180px,1.4fr)_repeat(3,minmax(176px,1fr))] gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs sm:col-span-2 xl:col-span-1">
          <div className="relative flex items-center">
            <Icon name="search" className="text-[18px] text-light-on-surface-muted absolute left-gutter-md pointer-events-none" />
            <input
              type="search"
              aria-label="Search by subject"
              placeholder="Search by subject..."
              value={search}
              aria-invalid={searchTooLong ? true : undefined}
              onChange={(event) => setSearch(event.target.value)}
              className={`${CONTROL} w-full pl-10`}
            />
          </div>
          {searchTooLong ? (
            <span role="alert" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">
              Search must be {SEARCH_MAX} characters or fewer.
            </span>
          ) : null}
        </div>
        <select aria-label="Filter by processing status" value={processing} onChange={(event) => reset(setProcessing)(event.target.value as ProcessingStatus | "")} className={CONTROL}>
          <option value="">Processing: All</option>
          {(Object.keys(PROCESSING_LABEL) as ProcessingStatus[]).map((value) => (
            <option key={value} value={value}>
              {PROCESSING_LABEL[value]}
            </option>
          ))}
        </select>
        <select aria-label="Filter by priority" value={priority} onChange={(event) => reset(setPriority)(event.target.value as Priority | "")} className={CONTROL}>
          <option value="">Priority: All</option>
          {(["URGENT", "HIGH", "MEDIUM", "LOW"] as Priority[]).map((value) => (
            <option key={value} value={value}>
              {PRIORITY_LABEL[value]}
            </option>
          ))}
        </select>
        <select aria-label="Sort tickets" value={sort} onChange={(event) => reset(setSort)(event.target.value as TicketSort)} className={CONTROL}>
          {SORTS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </section>

      {relation ? (
        <div role="status" className="flex flex-wrap items-center gap-gutter-sm font-body text-body-md">
          <span>Showing only tickets assigned to you.</span>
          <button type="button" onClick={() => { setRelation(""); setPage(1); }} className="underline font-semibold text-light-link dark:text-dark-link">
            Show all
          </button>
        </div>
      ) : null}

      <div aria-busy={result.isFetching}>
        {result.isPending ? (
          <div role="status" aria-live="polite" aria-label="Loading tickets" className="rounded border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface p-gutter-xl flex flex-col gap-gutter-md">
            <span className="sr-only">Loading tickets…</span>
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="h-[20px] rounded-sm bg-light-surface-secondary dark:bg-dark-surface-hover animate-pulse motion-reduce:animate-none" aria-hidden="true" />
            ))}
          </div>
        ) : showError ? (
          <div className="rounded border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface">
            <ErrorBlock error={result.error} what="your queue" onRetry={() => void result.refetch()} />
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface p-gutter-xl text-center flex flex-col items-center gap-gutter-md">
            <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">{filtered ? "No matching tickets in your queue." : "Your queue is empty. Tickets available to claim and tickets assigned to you appear here."}</p>
            {filtered ? (
              <button type="button" onClick={clearFilters} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md">
                Clear filters
              </button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-gutter-md">
            {result.isError ? (
              <div role="alert" className="flex flex-wrap items-center gap-gutter-md px-gutter-lg py-gutter-sm rounded bg-light-status-danger dark:bg-dark-status-danger text-light-on-status-danger dark:text-dark-on-status-danger font-body text-body-md">
                <span>Couldn&apos;t refresh the list. Showing the last loaded results.</span>
                <button type="button" onClick={() => void result.refetch()} className="underline font-semibold">
                  Try again
                </button>
              </div>
            ) : null}

            {/* Desktop (md+): bảng như mẫu. Mobile: thẻ. */}
            <div className="hidden md:block w-full rounded border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface">
              <div role="region" aria-label="Work queue table" tabIndex={0} className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring">
                <table className="w-full border-collapse text-left">
                  <thead className="bg-light-surface-subtle dark:bg-dark-surface-subtle border-b border-light-outline dark:border-dark-outline">
                    <tr>
                      <th scope="col" className={TH}>
                        ID
                      </th>
                      <th scope="col" className={TH}>
                        Subject
                      </th>
                      <th scope="col" className={TH}>
                        Assignment
                      </th>
                      <th scope="col" className={TH}>
                        Processing status
                      </th>
                      <th scope="col" className={TH}>
                        Priority
                      </th>
                      <th scope="col" className={`${TH} text-right`}>
                        Updated
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline dark:divide-dark-outline">
                    {rows.map((ticket) => (
                      <tr key={ticket.id} className="hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover">
                        <td className={`${TD} tabular-nums whitespace-nowrap font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted`}>{ticketLabel(ticket.id)}</td>
                        <td className={TD}>
                          <Link to={toTicket(ticket.id)} state={{ backTo: "/agent/queue" }} className={`${LINK} block`}>
                            {ticket.subject}
                          </Link>
                        </td>
                        <td className={`${TD} whitespace-nowrap`}>
                          <RelationBadge value={ticket.relation} />
                        </td>
                        <td className={`${TD} whitespace-nowrap`}>
                          <ProcessingBadge value={ticket.processingStatus} />
                        </td>
                        <td className={`${TD} whitespace-nowrap`}>
                          <PriorityBadge value={ticket.priority} />
                        </td>
                        <td className={`${TD} text-right tabular-nums whitespace-nowrap ${MUTED}`}>{updatedText(ticket)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <ul aria-label="Tickets" className="md:hidden flex flex-col gap-gutter-md">
              {rows.map((ticket) => (
                <li key={ticket.id} className="rounded border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface p-gutter-lg flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className={`${MUTED} tabular-nums`}>{ticketLabel(ticket.id)}</span>
                    <RelationBadge value={ticket.relation} />
                  </div>
                  <Link to={toTicket(ticket.id)} state={{ backTo: "/agent/queue" }} className={LINK}>
                    {ticket.subject}
                  </Link>
                  <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      <ProcessingBadge value={ticket.processingStatus} />
                      <PriorityBadge value={ticket.priority} />
                    </div>
                    <span className={`${MUTED} tabular-nums`}>{updatedText(ticket)}</span>
                  </div>
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap items-center justify-between gap-gutter-sm px-gutter-lg py-gutter-md rounded border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-surface-subtle">
              <span aria-live="polite" className={`${MUTED} tabular-nums`}>
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total} · Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-gutter-sm">
                <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className={PAGE_BUTTON}>
                  Previous
                </button>
                <button type="button" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)} className={PAGE_BUTTON}>
                  Next
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
