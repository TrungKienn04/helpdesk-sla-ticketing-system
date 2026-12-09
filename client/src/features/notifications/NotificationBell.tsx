import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";

import { listNotifications, markNotificationRead } from "../../api/endpoints/workflow";
import type { Notification, Role } from "../../api/types";
import { ROLE_PREFIX } from "../../app/navigation";
import { formatDateTime } from "../../lib/format";
import { useSession } from "../../session/session";
import { Icon } from "../../ui/primitives";

const ICON_BUTTON =
  "relative w-[40px] h-[40px] inline-flex items-center justify-center rounded-sm text-light-on-surface-muted dark:text-dark-on-surface-muted hover:bg-light-surface-secondary dark:hover:bg-dark-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring";

// Ticket mở bằng route của đúng vai trò: Customer /customer/requests/:id, Agent và Admin /…/tickets/:id.
export const ticketPathFor = (role: Role, id: string) => (role === "CUSTOMER" ? `${ROLE_PREFIX.CUSTOMER}/requests/${id}` : `${ROLE_PREFIX[role]}/tickets/${id}`);

const noRetryOnStatus = (count: number, error: unknown) => !(error as { status?: number }).status && count < 1;

// Thông báo trong ứng dụng (docs/05 #25–26). Nội dung hiển thị lấy từ title/body do backend trả, hiển thị như văn bản thuần.
export function NotificationBell() {
  const { user } = useSession();
  const userId = user?.id ?? null;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Số chưa đọc lấy từ pagination.total, làm mới định kỳ khi tab đang hiển thị. Lỗi thì không hiện số.
  const unread = useQuery({
    queryKey: ["notifications", userId, "unread-count"],
    queryFn: ({ signal }) => listNotifications({ page: 1, pageSize: 1, unreadOnly: true }, signal),
    // Dừng làm mới khi endpoint không tồn tại (404) để không gọi lặp vô ích; tab ẩn thì không làm mới.
    refetchInterval: (query) => ((query.state.error as { status?: number } | null)?.status === 404 || document.visibilityState !== "visible" ? false : 30_000),
    retry: noRetryOnStatus,
    enabled: !!userId,
  });
  const list = useQuery({
    queryKey: ["notifications", userId, "list"],
    queryFn: ({ signal }) => listNotifications({ page: 1, pageSize: 20 }, signal),
    enabled: !!userId && open,
    retry: noRetryOnStatus,
  });

  const read = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["notifications", userId] }),
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  if (!user) return null;
  const count = unread.data?.pagination?.total ?? 0;

  function openItem(item: Notification) {
    if (!item.readAt) read.mutate(item.id);
    setOpen(false);
    if (item.ticketId && user) navigate(ticketPathFor(user.role, item.ticketId));
  }

  return (
    <div ref={rootRef} className="relative">
      <button ref={buttonRef} type="button" aria-haspopup="true" aria-expanded={open} aria-controls="notification-popover" aria-label={count > 0 ? `Notifications, ${count} unread` : "Notifications"} onClick={() => setOpen((value) => !value)} className={ICON_BUTTON}>
        <Icon name="notifications" className="text-[22px]" />
        {count > 0 ? <span aria-hidden="true" className="absolute top-[6px] right-[6px] min-w-[8px] h-[8px] rounded-full bg-light-primary dark:bg-dark-link" /> : null}
      </button>

      {open ? (
        <div id="notification-popover" role="region" aria-label="Notifications" className="absolute right-0 top-[48px] w-[min(360px,calc(100vw-32px))] max-h-[70vh] overflow-y-auto bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md shadow-lg z-40">
          <div className="px-gutter-lg py-gutter-sm border-b border-light-outline dark:border-dark-outline font-label text-label-md">Notifications</div>
          {list.isPending ? (
            <p role="status" className="px-gutter-lg py-gutter-md font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">Loading…</p>
          ) : list.isError ? (
            <div role="alert" className="px-gutter-lg py-gutter-md flex flex-col items-start gap-gutter-sm">
              <p className="font-body text-body-md">Notifications couldn&apos;t be loaded.</p>
              <button type="button" onClick={() => void list.refetch()} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md">Try again</button>
            </div>
          ) : list.data.data.length === 0 ? (
            <p className="px-gutter-lg py-gutter-md font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">You&apos;re all caught up.</p>
          ) : (
            <ul>
              {list.data.data.map((item) => (
                <li key={item.id} className="border-b last:border-b-0 border-light-outline dark:border-dark-outline">
                  <button type="button" onClick={() => openItem(item)} className="w-full text-left px-gutter-lg py-gutter-md hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover">
                    <span className="flex items-start gap-gutter-sm">
                      <span aria-hidden="true" className={`mt-[7px] w-[8px] h-[8px] rounded-full shrink-0 ${item.readAt ? "bg-transparent" : "bg-light-primary dark:bg-dark-link"}`} />
                      <span className="min-w-0">
                        <span className="block font-label text-label-md break-words">
                          {item.title}
                          {item.readAt ? null : <span className="sr-only"> (unread)</span>}
                        </span>
                        <span className="block font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted break-words whitespace-pre-wrap">{item.body}</span>
                        <time dateTime={item.createdAt} className="block font-caption text-caption tabular-nums text-light-on-surface-muted dark:text-dark-on-surface-muted mt-gutter-xs">
                          {formatDateTime(item.createdAt)} UTC
                        </time>
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
