import { type UseQueryResult, keepPreviousData, useQuery } from "@tanstack/react-query";
import { type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes, useId } from "react";

import { ApiError, NetworkError } from "../../api/errors";
import type { AccountStatus, ApiSuccess } from "../../api/types";
import { useSession } from "../../session/session";
import { Badge } from "../../ui/badges";
import { LabelText } from "../../ui/primitives";
import { ErrorBlock } from "../../ui/states";

// Thành phần dùng chung của các màn quản trị (frame admin_users, admin_projects, admin_support_policies, admin_default_slas, admin_audit_log).
export const PAGE_SIZE = 20;
export const CONTROL =
  "h-[40px] px-gutter-md rounded-sm bg-light-surface dark:bg-dark-surface-input border border-light-outline-input dark:border-dark-outline-input text-body-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring";
const AREA = "w-full rounded-sm border border-light-outline-input dark:border-dark-outline-input bg-light-surface dark:bg-dark-surface-input p-gutter-md font-body text-body-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring";
export const TH = "py-gutter-md px-gutter-lg font-label text-label-md text-light-on-surface-muted dark:text-dark-on-surface-muted";
export const TD = "py-gutter-md px-gutter-lg font-body text-body-md align-top";
export const MUTED = "font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted";
const BTN = "inline-flex items-center justify-center gap-gutter-xs min-h-[40px] px-gutter-lg rounded-sm font-button text-button-primary disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring";
export const PRIMARY_BTN = `${BTN} bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-hover dark:hover:bg-dark-primary-hover`;
export const SECONDARY_BTN = `${BTN} border border-light-outline dark:border-dark-outline hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover`;
export const ROW_BTN = "min-h-[32px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring";

export const STATUS_LABEL: Record<AccountStatus, string> = { ACTIVE: "Active", INACTIVE: "Inactive" };
export const StatusBadge = ({ value }: { value: AccountStatus }) => <Badge tone={value === "ACTIVE" ? "success" : "neutral"}>{STATUS_LABEL[value]}</Badge>;

export function AdminHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-gutter-md">
      <h1 className="font-title text-page-title-mobile sm:text-page-title">{title}</h1>
      {action}
    </div>
  );
}

export function FilterBar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded p-gutter-lg flex flex-wrap items-end gap-gutter-md">
      {children}
    </section>
  );
}

// Danh sách admin: GET có phân trang, giữ dữ liệu cũ khi đổi bộ lọc; khóa gắn userId để không lẫn giữa các tài khoản.
export function useAdminList<T>(name: string, params: Record<string, string | number | undefined>, fetcher: (signal: AbortSignal) => Promise<ApiSuccess<T[]>>, enabled = true) {
  const userId = useSession().user?.id;
  return useQuery({
    queryKey: ["admin", name, userId ?? null, params],
    queryFn: ({ signal }) => fetcher(signal),
    placeholderData: keepPreviousData,
    enabled,
    retry: (count, failure) => !(failure as { status?: number }).status && count < 1,
  });
}

interface ListCardProps<T> {
  query: UseQueryResult<ApiSuccess<T[]>>;
  page: number;
  onPage: (page: number) => void;
  what: string;
  tableLabel: string;
  minWidth: string;
  empty: ReactNode;
  head: ReactNode;
  row: (item: T) => ReactNode;
}

// Khung bảng: loading, lỗi + thử lại, rỗng, bảng cuộn ngang (mobile) và phân trang, theo mẫu bảng của frame 9–10.
export function ListCard<T>({ query, page, onPage, what, tableLabel, minWidth, empty, head, row }: ListCardProps<T>) {
  const rows = query.data?.data ?? [];
  const total = query.data?.pagination?.total ?? 0;
  const pageSize = query.data?.pagination?.pageSize ?? PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="w-full rounded border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface" aria-busy={query.isFetching}>
      {query.isPending ? (
        <div role="status" aria-live="polite" className="p-gutter-xl flex flex-col gap-gutter-md">
          <span className="sr-only">Loading {what}…</span>
          {[0, 1, 2, 3].map((index) => (
            <div key={index} aria-hidden="true" className="h-[20px] rounded-sm bg-light-surface-secondary dark:bg-dark-surface-hover animate-pulse motion-reduce:animate-none" />
          ))}
        </div>
      ) : query.isError && !query.data ? (
        <ErrorBlock error={query.error} what={what} onRetry={() => void query.refetch()} />
      ) : rows.length === 0 ? (
        <div className="p-gutter-xl text-center font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">{empty}</div>
      ) : (
        <>
          {query.isError ? (
            <div role="alert" className="flex flex-wrap items-center gap-gutter-md px-gutter-lg py-gutter-sm bg-light-status-danger dark:bg-dark-status-danger text-light-on-status-danger dark:text-dark-on-status-danger font-body text-body-md">
              <span>Couldn&apos;t refresh the list. Showing the last loaded results.</span>
              <button type="button" onClick={() => void query.refetch()} className="underline font-semibold">
                Try again
              </button>
            </div>
          ) : null}
          <div role="region" aria-label={tableLabel} tabIndex={0} className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring">
            <table className={`w-full ${minWidth} border-collapse text-left`}>
              <thead className="bg-light-surface-subtle dark:bg-dark-surface-subtle border-b border-light-outline dark:border-dark-outline">{head}</thead>
              <tbody className="divide-y divide-light-outline dark:divide-dark-outline">{rows.map(row)}</tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm px-gutter-lg py-gutter-md border-t border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-surface-subtle">
            <span aria-live="polite" className={`${MUTED} tabular-nums`}>
              Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total} · Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-gutter-sm">
              <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} className="px-gutter-md py-gutter-xs rounded-sm border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface font-label text-label-md disabled:opacity-50">
                Previous
              </button>
              <button type="button" disabled={page >= totalPages} onClick={() => onPage(page + 1)} className="px-gutter-md py-gutter-xs rounded-sm border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface font-label text-label-md disabled:opacity-50">
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const LABEL = "font-label text-label-md font-semibold text-light-on-surface dark:text-dark-on-surface";
const ERR = "font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger";

export function SelectField({ label, error, hint, children, ...rest }: { label: string; error?: string | undefined; hint?: string } & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-gutter-xs">
      <label htmlFor={id} className={LABEL}>
        <LabelText text={label} />
      </label>
      <select id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} className={`${CONTROL} w-full`} {...rest}>
        {children}
      </select>
      {hint ? (
        <span id={`${id}-hint`} className={MUTED}>
          {hint}
        </span>
      ) : null}
      {error ? (
        <span id={`${id}-error`} role="alert" className={ERR}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function TextAreaField({ label, error, ...rest }: { label: string; error?: string | undefined } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-gutter-xs">
      <label htmlFor={id} className={LABEL}>
        <LabelText text={label} />
      </label>
      <textarea id={id} rows={2} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} className={AREA} {...rest} />
      {error ? (
        <span id={`${id}-error`} role="alert" className={ERR}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

// Lỗi ghi: 422 theo trường (details), còn lại thông điệp chung không lộ chi tiết nội bộ. `duplicate` là câu cho 409 DUPLICATE_VALUE của màn đó.
export function describeWrite(failure: unknown, what: string, duplicate?: string): { fields: ApiError | null; text: string } {
  if (failure instanceof ApiError) {
    if (failure.code === "VALIDATION_ERROR") return { fields: failure, text: "Check the highlighted values and try again." };
    if (failure.code === "DUPLICATE_VALUE") return { fields: null, text: duplicate ?? "This value is already in use." };
    if (failure.code === "STATE_CONFLICT") return { fields: null, text: "This change isn't allowed right now or the data changed in the meantime. Reload the list and try again." };
    if (failure.status === 404) return { fields: null, text: "This item no longer exists. Reload the list." };
    if (failure.status === 403) return { fields: null, text: "Only administrators can do this." };
    if (failure.code === "RATE_LIMITED") return { fields: null, text: "Too many attempts. Wait a moment, then try again." };
    return { fields: null, text: `Something went wrong on our side. ${what} wasn't saved. Try again.` };
  }
  return { fields: null, text: failure instanceof NetworkError ? `Can't reach the server, so we couldn't confirm ${what.toLowerCase()}. Reload the list before trying again.` : `We couldn't confirm ${what.toLowerCase()}. Reload the list before trying again.` };
}

// Ngày DD/MM/YYYY (mẫu) <-> ISO UTC 00:00 (API). Chỉ nhận ngày lịch hợp lệ.
export function parseDmy(text: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
  if (!match) return null;
  const [, dd, mm, yyyy] = match;
  const date = new Date(Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd)));
  if (date.getUTCFullYear() !== Number(yyyy) || date.getUTCMonth() !== Number(mm) - 1 || date.getUTCDate() !== Number(dd) || Number(yyyy) < 1970) return null;
  return date.toISOString();
}
