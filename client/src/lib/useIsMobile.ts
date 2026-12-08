import { useSyncExternalStore } from "react";

// Dưới breakpoint sm của Tailwind (640px). Mẫu có bố cục riêng cho màn xét duyệt ở mobile nên chọn một cây giao diện
// thay vì render hai bản (tránh trùng control và nội dung). Không có matchMedia (jsdom) thì coi là desktop.
const QUERY = "(max-width: 639.98px)";

function subscribe(callback: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(QUERY);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

const snapshot = (): boolean => typeof window.matchMedia === "function" && window.matchMedia(QUERY).matches;

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
