import { useEffect, useState } from "react";
import { Link } from "react-router";

import type { Claim, ClaimListQuery, ClaimStatus } from "../../api/types";
import { formatDateTime, ticketLabel } from "../../lib/format";
import { CLAIM_LABEL } from "../../lib/labels";
import { digitsOnly, isValidId } from "../../lib/ids";
import { ClaimBadge } from "../../ui/badges";
import { ErrorBlock } from "../../ui/states";
import { useMyClaims } from "./queries";

const PAGE_SIZE = 20;
const CONTROL =
  "h-[40px] px-gutter-md rounded-sm bg-light-surface dark:bg-dark-surface-input border border-light-outline-input dark:border-dark-outline-input text-body-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring";
const TH = "py-gutter-md px-gutter-lg font-label text-label-md text-light-on-surface-muted dark:text-dark-on-surface-muted";
const TD = "py-gutter-md px-gutter-lg";
const MUTED = "font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted";
const PAGE_BUTTON = "px-gutter-md py-gutter-xs rounded-sm border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface font-label text-label-md disabled:opacity-50";
const CLAIM_STATUSES: ClaimStatus[] = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"];

// Claim của chính Agent (GET /me/claim-requests). API không trả tiêu đề ticket nên cột Ticket chỉ có #<ticketId>;
// ticket không còn đọc được sẽ báo "not available" ở màn chi tiết (không gọi thêm API để lấy tiêu đề).
export function MyClaimsPage() {
  const [status, setStatus] = useState<ClaimStatus | "">("");
  const [idText, setIdText] = useState("");
  const [ticketId, setTicketId] = useState("");
  const [page, setPage] = useState(1);

  // Ô lọc chỉ nhận chữ số thập phân; ID giữ dạng chuỗi và kiểm bằng so sánh chuỗi (không chuyển qua Number).
  const idInvalid = idText !== "" && !isValidId(idText);
  useEffect(() => {
    if (idInvalid) return;
    const timer = setTimeout(() => {
      setTicketId((previous) => {
        if (previous !== idText) setPage(1);
        return idText;
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [idText, idInvalid]);

  const query: ClaimListQuery = { page, pageSize: PAGE_SIZE, ...(status ? { status } : {}), ...(ticketId ? { ticketId } : {}) };
  const result = useMyClaims(query);
  const filtered = !!status || !!ticketId;
  const rows: Claim[] = result.data?.data ?? [];
  const total = result.data?.pagination?.total ?? 0;
  const pageSize = result.data?.pagination?.pageSize ?? PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const showError = result.isError && !result.data;

  function clearFilters() {
    setStatus("");
    setIdText("");
    setTicketId("");
    setPage(1);
  }

  return (
    <div className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-xl">
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <h1 className="font-title text-page-title-mobile sm:text-page-title">My claims</h1>
        <div className="flex flex-wrap items-start gap-gutter-sm">
          <div className="flex flex-col gap-gutter-xs">
            <input
              type="search"
              inputMode="numeric"
              autoComplete="off"
              aria-label="Filter by ticket ID"
              placeholder="Filter by ticket ID..."
              value={idText}
              aria-invalid={idInvalid ? true : undefined}
              aria-describedby={idInvalid ? "claims-id-error" : undefined}
              onChange={(event) => setIdText(digitsOnly(event.target.value))}
              className={CONTROL}
            />
            {idInvalid ? (
              <span id="claims-id-error" role="alert" className="max-w-[260px] font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">
                Enter a ticket ID with digits only, no leading zeros, up to 18446744073709551615. The list hasn&apos;t changed.
              </span>
            ) : null}
          </div>
          <select
            aria-label="Filter by claim status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as ClaimStatus | "");
              setPage(1);
            }}
            className={CONTROL}
          >
            <option value="">Claim status: All</option>
            {CLAIM_STATUSES.map((value) => (
              <option key={value} value={value}>
                {CLAIM_LABEL[value]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="w-full rounded border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface" aria-busy={result.isFetching}>
        {result.isPending ? (
          <div role="status" aria-live="polite" aria-label="Loading claims" className="p-gutter-xl flex flex-col gap-gutter-md">
            <span className="sr-only">Loading claims…</span>
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-[20px] rounded-sm bg-light-surface-secondary dark:bg-dark-surface-hover animate-pulse motion-reduce:animate-none" aria-hidden="true" />
            ))}
          </div>
        ) : showError ? (
          <ErrorBlock error={result.error} what="your claims" onRetry={() => void result.refetch()} />
        ) : rows.length === 0 ? (
          <div className="p-gutter-xl text-center flex flex-col items-center gap-gutter-md">
            <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">{filtered ? "No claims match the selected filters." : "You haven't requested any tickets yet. Claims you submit from the Work queue appear here."}</p>
            {filtered ? (
              <button type="button" onClick={clearFilters} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md">
                Clear filters
              </button>
            ) : (
              <Link to="/agent/queue" className="font-label text-label-md text-light-link dark:text-dark-link underline">
                Go to Work queue
              </Link>
            )}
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
            <div role="region" aria-label="Claims table" tabIndex={0} className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring">
              <table className="w-full min-w-[780px] border-collapse text-left">
                <thead className="bg-light-surface-subtle dark:bg-dark-surface-subtle border-b border-light-outline dark:border-dark-outline">
                  <tr>
                    <th scope="col" className={TH}>
                      Ticket
                    </th>
                    <th scope="col" className={TH}>
                      Status
                    </th>
                    <th scope="col" className={TH}>
                      Submitted
                    </th>
                    <th scope="col" className={TH}>
                      Decided
                    </th>
                    <th scope="col" className={TH}>
                      Reason
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline dark:divide-dark-outline">
                  {rows.map((claim) => (
                    <tr key={claim.id} className="hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover">
                      <td className={TD}>
                        <Link to={`/agent/tickets/${encodeURIComponent(claim.ticketId)}`} state={{ backTo: "/agent/claims" }} className="font-label text-label-md text-light-link dark:text-dark-link hover:underline tabular-nums">
                          {ticketLabel(claim.ticketId)}
                        </Link>
                      </td>
                      <td className={TD}>
                        <ClaimBadge value={claim.status} />
                      </td>
                      <td className={`${TD} tabular-nums ${MUTED}`}>{formatDateTime(claim.requestedAt)}</td>
                      <td className={`${TD} tabular-nums ${MUTED}`}>{formatDateTime(claim.reviewedAt)}</td>
                      <td className={`${TD} font-body text-body-md whitespace-pre-wrap break-words`}>{claim.decisionReason ?? "—"}</td>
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
                <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className={PAGE_BUTTON}>
                  Previous
                </button>
                <button type="button" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)} className={PAGE_BUTTON}>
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
