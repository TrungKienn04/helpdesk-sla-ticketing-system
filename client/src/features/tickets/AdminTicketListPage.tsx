import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";

import type { IntakeStatus, Priority, ProcessingStatus, TicketListQuery, TicketSort, TicketSummary } from "../../api/types";
import { codePointLength } from "../../lib/codepoints";
import { formatDateTime, ticketLabel } from "../../lib/format";
import { INTAKE_LABEL, PRIORITY_LABEL, PROCESSING_LABEL } from "../../lib/labels";
import { IntakeBadge, PriorityBadge, ProcessingBadge } from "../../ui/badges";
import { Icon } from "../../ui/primitives";
import { ErrorBlock } from "../../ui/states";
import { useTicketList } from "./queries";

const PAGE_SIZE = 20;
const SEARCH_MAX = 200;
const CONTROL =
  "h-[40px] px-gutter-md rounded-sm bg-light-surface dark:bg-dark-surface-input border border-light-outline-input dark:border-dark-outline-input text-body-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring";
const TH = "py-gutter-md px-gutter-lg font-label text-label-md text-light-on-surface-muted dark:text-dark-on-surface-muted";
const TD = "py-gutter-md px-gutter-lg";
const MUTED = "font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted";
const LINK = "font-label text-label-md text-light-link dark:text-dark-link hover:underline";

type Variant = "pending" | "all" | "ready";

const SORTS: Record<Variant, { value: TicketSort; label: string }[]> = {
  pending: [
    { value: "createdAt:desc", label: "Created: Newest" },
    { value: "createdAt:asc", label: "Created: Oldest" },
  ],
  // Mẫu (frame 10): mặc định Updated: Newest, tùy chọn còn lại Created: Newest.
  all: [
    { value: "updatedAt:desc", label: "Updated: Newest" },
    { value: "createdAt:desc", label: "Created: Newest" },
  ],
  // Mẫu admin_ready_to_close_list: chỉ tiêu đề + bảng, không có bộ lọc.
  ready: [{ value: "updatedAt:desc", label: "Updated: Newest" }],
};

// Mobile: mũi tên quay lại ở header màn xét duyệt trỏ về đúng danh sách đã mở ticket.
const BACK: Record<Variant, { backTo: string; backLabel: string }> = {
  pending: { backTo: "/admin/review", backLabel: "Back to Pending review" },
  all: { backTo: "/admin/tickets", backLabel: "Back to All tickets" },
  ready: { backTo: "/admin/ready-to-close", backLabel: "Back to Ready to close" },
};

const TITLE: Record<Variant, string> = { pending: "Pending review", all: "All tickets", ready: "Ready to close" };

// Danh sách của Admin: GET /tickets với bộ lọc backend hỗ trợ. Đổi bộ lọc, tìm kiếm hoặc thứ tự thì về trang 1.
// Đường dẫn từ Overview & reports: `?intakeStatus=` và `?processingStatus=` (chỉ variant "all"). Chỉ nhận giá trị hợp lệ; giá trị lạ bị bỏ qua.
const INTAKE_VALUES = Object.keys(INTAKE_LABEL) as IntakeStatus[];
const PROCESSING_VALUES = Object.keys(PROCESSING_LABEL) as ProcessingStatus[];

export function AdminTicketListPage({ variant }: { variant: Variant }) {
  const [params] = useSearchParams();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [intake, setIntake] = useState<IntakeStatus | "">(() => (variant === "all" ? INTAKE_VALUES.find((value) => value === params.get("intakeStatus")) : undefined) ?? "");
  const [processing, setProcessing] = useState<ProcessingStatus | "">(() => (variant === "all" ? PROCESSING_VALUES.find((value) => value === params.get("processingStatus")) : undefined) ?? "");
  const [priority, setPriority] = useState<Priority | "">("");
  const [sort, setSort] = useState<TicketSort>(SORTS[variant][0]!.value);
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
    ...(variant === "pending" ? { intakeStatus: "PENDING_REVIEW" as const } : intake ? { intakeStatus: intake } : {}),
    // Ready to close: không có endpoint riêng, dùng GET /tickets?processingStatus=RESOLVED.
    ...(variant === "ready" ? { processingStatus: "RESOLVED" as const } : {}),
    ...(variant === "all" && processing ? { processingStatus: processing } : {}),
    ...(variant === "all" && priority ? { priority } : {}),
  };
  const result = useTicketList(query);
  const filtered = !!debounced || !!intake || !!processing || !!priority;

  const total = result.data?.pagination?.total ?? 0;
  const pageSize = result.data?.pagination?.pageSize ?? PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rows: TicketSummary[] = result.data?.data ?? [];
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
    setIntake("");
    setProcessing("");
    setPriority("");
    setPage(1);
  }

  const emptyText = filtered
    ? variant === "pending"
      ? "No matching tickets. Clear the search to see all pending tickets."
      : "No matching tickets. Clear the filters to see all tickets."
    : variant === "pending"
      ? "No pending review tickets."
      : variant === "ready"
        ? "No tickets are waiting to be closed."
        : "No tickets yet.";

  return (
    <div className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-xl">
      <h1 className="font-title text-page-title-mobile sm:text-page-title">{TITLE[variant]}</h1>

      {variant !== "ready" ? (
      <section
        aria-label={variant === "pending" ? "Filter pending review tickets" : "Filter all tickets"}
        className={`bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded p-gutter-lg grid grid-cols-1 gap-gutter-md ${variant === "pending" ? "sm:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-[minmax(180px,1.3fr)_repeat(4,minmax(176px,1fr))]"}`}
      >
        <div className={`flex flex-col gap-gutter-xs ${variant === "pending" ? "sm:col-span-2" : "sm:col-span-2 xl:col-span-1"}`}>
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
        {variant === "all" ? (
          <>
            <select aria-label="Filter by review status" value={intake} onChange={(event) => reset(setIntake)(event.target.value as IntakeStatus | "")} className={CONTROL}>
              <option value="">Review status: All</option>
              {(Object.keys(INTAKE_LABEL) as IntakeStatus[]).map((value) => (
                <option key={value} value={value}>
                  {INTAKE_LABEL[value]}
                </option>
              ))}
            </select>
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
          </>
        ) : null}
        <select aria-label="Sort tickets" value={sort} onChange={(event) => reset(setSort)(event.target.value as TicketSort)} className={CONTROL}>
          {SORTS[variant].map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </section>
      ) : null}

      <div className="w-full rounded border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface" aria-busy={result.isFetching}>
        {result.isPending ? (
          <div role="status" aria-live="polite" className="p-gutter-xl flex flex-col gap-gutter-md" aria-label="Loading tickets">
            <span className="sr-only">Loading tickets…</span>
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="h-[20px] rounded-sm bg-light-surface-secondary dark:bg-dark-surface-hover animate-pulse motion-reduce:animate-none" aria-hidden="true" />
            ))}
          </div>
        ) : showError ? (
          <ErrorBlock error={result.error} what="the tickets" onRetry={() => void result.refetch()} />
        ) : rows.length === 0 ? (
          <div className="p-gutter-xl text-center flex flex-col items-center gap-gutter-md">
            <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">{emptyText}</p>
            {filtered ? (
              <button type="button" onClick={clearFilters} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md">
                Clear filters
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {result.isError ? (
              <div role="alert" className="flex flex-wrap items-center gap-gutter-md px-gutter-lg py-gutter-sm bg-light-status-danger dark:bg-dark-status-danger text-light-on-status-danger dark:text-dark-on-status-danger font-body text-body-md">
                <span>Couldn&apos;t refresh the list. Showing the last loaded results.</span>
                <button type="button" onClick={() => void result.refetch()} className="underline font-semibold">
                  Try again
                </button>
              </div>
            ) : null}
            {/* Mẫu (frame 9–10): bảng ở mọi cỡ, cuộn ngang trong khung khi hẹp. Khung cuộn focus được để dùng phím mũi tên. */}
            <div
              role="region"
              aria-label={variant === "pending" ? "Pending review tickets table" : variant === "ready" ? "Ready to close tickets table" : "All tickets table"}
              tabIndex={0}
              className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring"
            >
              <table className={`w-full ${variant === "pending" ? "min-w-[760px]" : "min-w-[780px]"} border-collapse text-left`}>
                <thead className="bg-light-surface-subtle dark:bg-dark-surface-subtle border-b border-light-outline dark:border-dark-outline">
                  <tr>
                    <th scope="col" className={TH}>
                      ID
                    </th>
                    <th scope="col" className={TH}>
                      Subject
                    </th>
                    <th scope="col" className={TH}>
                      Review status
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
                      <td className={`${TD} tabular-nums font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted`}>{ticketLabel(ticket.id)}</td>
                      <td className={TD}>
                        <Link to={`/admin/tickets/${encodeURIComponent(ticket.id)}`} state={BACK[variant]} className={LINK}>
                          {ticket.subject}
                        </Link>
                      </td>
                      <td className={TD}>
                        <IntakeBadge value={ticket.intakeStatus} />
                      </td>
                      <td className={TD}>
                        <ProcessingBadge value={ticket.processingStatus} />
                      </td>
                      <td className={TD}>
                        <PriorityBadge value={ticket.priority} />
                      </td>
                      <td className={`${TD} text-right tabular-nums ${MUTED}`}>{formatDateTime(ticket.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm px-gutter-lg py-gutter-md border-t border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-surface-subtle">
              <span aria-live="polite" className={`${MUTED} tabular-nums`}>
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total} · Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-gutter-sm">
                <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="px-gutter-md py-gutter-xs rounded-sm border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface font-label text-label-md disabled:opacity-50">
                  Previous
                </button>
                <button type="button" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)} className="px-gutter-md py-gutter-xs rounded-sm border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface font-label text-label-md disabled:opacity-50">
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
