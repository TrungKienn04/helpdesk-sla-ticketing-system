import type { ReactNode } from "react";

import { ApiError } from "../api/errors";
import { Icon } from "./primitives";

export function LoadingBlock({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-gutter-sm p-gutter-xl font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">
      <Icon name="progress_activity" className="text-[20px] animate-spin motion-reduce:animate-none" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorBlock({ error, onRetry, what = "the data" }: { error: unknown; onRetry: () => void; what?: string }) {
  const offline = !(error instanceof ApiError);
  return (
    <div role="alert" className="flex flex-col items-start gap-gutter-md p-gutter-xl">
      <p className="font-body text-body-md text-light-on-status-danger dark:text-dark-on-status-danger">
        {offline ? `Can't reach the server, so ${what} couldn't be loaded.` : `Something went wrong on our side, so ${what} couldn't be loaded.`}
      </p>
      <button type="button" onClick={onRetry} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover">
        Try again
      </button>
    </div>
  );
}

// Không tồn tại hoặc ngoài phạm vi: cùng một thông điệp, không lộ dữ liệu.
export function NotFoundBlock({ children }: { children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-gutter-sm p-gutter-xl">
      <p className="font-title text-panel-title">Not found</p>
      <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">This ticket doesn&apos;t exist or you don&apos;t have access to it.</p>
      {children}
    </div>
  );
}

export const isNotFound = (error: unknown): boolean => error instanceof ApiError && error.status === 404;
