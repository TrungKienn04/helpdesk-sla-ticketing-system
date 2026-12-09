import { useSyncExternalStore } from "react";

import type { User } from "../api/types";

// Phiên đăng nhập của tab hiện tại. Access token nằm trong sessionStorage (mất khi đóng tab), FE không giải mã token.
// `epoch` tăng mỗi lần thiết lập hoặc kết thúc phiên (kể cả khi token mới trùng chuỗi với token cũ).
// Mọi request ghi epoch lúc gửi; response về với epoch khác epoch hiện tại bị bỏ hoàn toàn (xem api/http.ts).
const TOKEN_KEY = "helpdesk_token_v1";
// Dữ liệu theo tài khoản bị xóa khi phiên kết thúc (REACT-HANDOFF, AGENTS 4.2).
const ACCOUNT_KEY_PREFIXES = ["helpdesk_draft_", "helpdesk_ui_"];

export type SessionStatus = "booting" | "anonymous" | "authenticated" | "unavailable";
// Lý do phiên kết thúc, dùng để chọn thông báo ở Sign in.
export type ClearReason = "signed-out" | "expired" | "name_changed" | "password_changed";

export interface SessionState {
  status: SessionStatus;
  token: string | null;
  user: User | null;
  epoch: number;
  reason: ClearReason | null;
}

const storage = {
  get(): string | null {
    try {
      return sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set(token: string): void {
    try {
      sessionStorage.setItem(TOKEN_KEY, token);
    } catch {
      // Bộ nhớ bị chặn: phiên chỉ sống trong bộ nhớ của trang.
    }
  },
  remove(): void {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // Bỏ qua.
    }
  },
};

function removeAccountData(): void {
  for (const area of [sessionStorage, localStorage]) {
    try {
      for (let i = area.length - 1; i >= 0; i -= 1) {
        const key = area.key(i);
        if (key && ACCOUNT_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) area.removeItem(key);
      }
    } catch {
      // Bỏ qua.
    }
  }
}

let controller = new AbortController();
let state: SessionState = { status: "anonymous", token: null, user: null, epoch: 0, reason: null };
const listeners = new Set<() => void>();
const clearListeners = new Set<() => void>();

function set(next: SessionState): void {
  state = next;
  for (const listener of listeners) listener();
}

// Epoch mới và hủy mọi request đang bay của phiên trước.
function nextEpoch(): number {
  controller.abort();
  controller = new AbortController();
  return state.epoch + 1;
}

export const session = {
  getSnapshot: (): SessionState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getToken: (): string | null => state.token,
  getEpoch: (): number => state.epoch,
  // Tín hiệu hủy gắn với epoch hiện tại.
  getSignal: (): AbortSignal => controller.signal,
  // Chạy khi phiên kết thúc (dùng để xóa cache dữ liệu theo tài khoản).
  onClear(listener: () => void): () => void {
    clearListeners.add(listener);
    return () => clearListeners.delete(listener);
  },

  // Đọc lại token trong sessionStorage (khi tải trang). Có token thì chờ xác nhận bằng GET /auth/me.
  rehydrate(): void {
    const token = storage.get();
    set({ status: token ? "booting" : "anonymous", token, user: null, epoch: nextEpoch(), reason: null });
  },

  signIn(token: string, user: User): void {
    storage.set(token);
    set({ status: "authenticated", token, user, epoch: nextEpoch(), reason: null });
  },

  // Chỉ áp dụng khi vẫn cùng epoch với request /auth/me.
  confirmUser(user: User, epoch: number): boolean {
    if (epoch !== state.epoch || state.status !== "booting") return false;
    set({ ...state, status: "authenticated", user });
    return true;
  },

  markUnavailable(epoch: number): void {
    if (epoch === state.epoch && state.status === "booting") set({ ...state, status: "unavailable" });
  },

  retryBoot(): void {
    if (state.status === "unavailable") set({ ...state, status: "booting" });
  },

  // Kết thúc phiên: xóa token, dữ liệu theo tài khoản, hủy request đang bay và bỏ response của phiên cũ.
  clear(reason: ClearReason): void {
    storage.remove();
    removeAccountData();
    set({ status: "anonymous", token: null, user: null, epoch: nextEpoch(), reason });
    for (const listener of clearListeners) listener();
  },
};

session.rehydrate();

export function useSession(): SessionState {
  return useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
}
