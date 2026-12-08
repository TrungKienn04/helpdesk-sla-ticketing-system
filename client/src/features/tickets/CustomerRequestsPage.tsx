import { useState } from "react";
import { Link } from "react-router";

import { formatDateTime, ticketLabel } from "../../lib/format";
import { IntakeBadge, PriorityBadge, ProcessingBadge } from "../../ui/badges";
import { Icon } from "../../ui/primitives";
import { ErrorBlock } from "../../ui/states";
import { useTicketList } from "./queries";

const PAGE_SIZE = 20;
const TH = "py-gutter-md px-gutter-lg font-label text-label-md text-light-on-surface-muted dark:text-dark-on-surface-muted";
const TD = "py-gutter-md px-gutter-lg";

// GET /tickets cho Customer: backend chỉ trả ticket của chính Customer. Không gửi `relation` (chỉ Agent; gửi sẽ bị 400).
export function CustomerRequestsPage() {
  const [page, setPage] = useState(1);
  const result = useTicketList({ page, pageSize: PAGE_SIZE, sort: "createdAt:desc" });
  const rows = result.data?.data ?? [];
  const total = result.data?.pagination?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <section className="max-w-4xl w-full mx-auto flex flex-col gap-gutter-lg" aria-labelledby="h-my-requests">
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <h1 id="h-my-requests" className="font-title text-page-title-mobile sm:text-page-title">
          My requests
        </h1>
        <Link
          to="/customer/requests/new"
          className="inline-flex items-center justify-center gap-gutter-sm min-h-[44px] sm:min-h-[40px] px-gutter-lg rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-hover dark:hover:bg-dark-primary-hover font-button text-button-primary"
        >
          <Icon name="add" className="text-[18px]" />
          Submit a request
        </Link>
      </div>
      <div className="rounded-lg border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface" aria-busy={result.isFetching}>
        {result.isPending ? (
          <div role="status" aria-live="polite" className="p-gutter-xl font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">
            Loading your requests…
          </div>
        ) : result.isError && !result.data ? (
          <ErrorBlock error={result.error} what="your requests" onRetry={() => void result.refetch()} />
        ) : rows.length === 0 ? (
          <p className="p-gutter-xl font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">You haven&apos;t submitted any requests yet.</p>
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
            <div role="region" aria-label="My requests table" tabIndex={0} className="overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left">
                <thead className="bg-light-surface-subtle dark:bg-dark-surface-subtle border-b border-light-outline dark:border-dark-outline">
                  <tr>
                    <th scope="col" className={TH}>ID</th>
                    <th scope="col" className={TH}>Subject</th>
                    <th scope="col" className={TH}>Review status</th>
                    <th scope="col" className={TH}>Processing status</th>
                    <th scope="col" className={TH}>Priority</th>
                    <th scope="col" className={`${TH} text-right`}>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((ticket) => (
                    <tr key={ticket.id} className="border-b last:border-b-0 border-light-outline dark:border-dark-outline">
                      <td className={`${TD} tabular-nums`}>{ticketLabel(ticket.id)}</td>
                      <td className={`${TD} break-words`}>
                        <Link to={`/customer/requests/${ticket.id}`} className="font-label text-label-md text-light-link dark:text-dark-link hover:underline">
                          {ticket.subject}
                        </Link>
                      </td>
                      <td className={TD}><IntakeBadge value={ticket.intakeStatus} /></td>
                      <td className={TD}>{ticket.processingStatus ? <ProcessingBadge value={ticket.processingStatus} /> : "—"}</td>
                      <td className={TD}>{ticket.priority ? <PriorityBadge value={ticket.priority} /> : "—"}</td>
                      <td className={`${TD} text-right tabular-nums`}>{formatDateTime(ticket.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {lastPage > 1 ? (
              <div className="flex items-center justify-between gap-gutter-md p-gutter-md">
                <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md disabled:opacity-50">Previous</button>
                <span className="font-caption text-caption tabular-nums">Page {page} of {lastPage}</span>
                <button type="button" disabled={page >= lastPage} onClick={() => setPage((value) => value + 1)} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md disabled:opacity-50">Next</button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
