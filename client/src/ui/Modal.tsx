import { type ReactNode, useEffect, useId, useRef } from "react";

import { Icon } from "./primitives";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalProps {
  title: string;
  onClose: () => void;
  // Đang gửi: không đóng bằng Escape, nền mờ hoặc nút đóng.
  busy?: boolean;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  children: ReactNode;
  footer: ReactNode;
}

// Hộp thoại modal: focus trap, Escape để đóng, trả focus về phần tử đã mở. Không dùng <dialog>.showModal để chạy giống nhau ở mọi môi trường.
export function Modal({ title, onClose, busy = false, initialFocusRef, children, footer }: ModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    const previous = opener.current;
    (initialFocusRef?.current ?? panelRef.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panelRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panelRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      previous?.focus();
    };
  }, [initialFocusRef]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-gutter-lg">
      <div data-testid="modal-backdrop" className="absolute inset-0 bg-black/50" onClick={() => !busy && onClose()} aria-hidden="true" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative w-full max-w-lg bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md shadow-lg flex flex-col">
        <header className="flex items-center justify-between gap-gutter-sm px-gutter-lg py-gutter-md border-b border-light-outline dark:border-dark-outline">
          <h2 id={titleId} className="font-title text-panel-title">
            {title}
          </h2>
          <button type="button" aria-label="Close dialog" disabled={busy} onClick={onClose} className="w-[32px] h-[32px] inline-flex items-center justify-center rounded-sm text-light-on-surface-muted dark:text-dark-on-surface-muted hover:bg-light-surface-secondary dark:hover:bg-dark-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring">
            <Icon name="close" className="text-[20px]" />
          </button>
        </header>
        <div className="p-gutter-lg flex flex-col gap-gutter-md">{children}</div>
        <footer className="flex justify-end gap-gutter-sm px-gutter-lg py-gutter-md border-t border-light-outline dark:border-dark-outline">{footer}</footer>
      </div>
    </div>
  );
}
