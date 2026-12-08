import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { fetchMe } from "../api/endpoints/auth";
import { ApiError, isIgnorable } from "../api/errors";
import { type Theme, applyTheme, readTheme, storeTheme } from "../lib/theme";
import { session, useSession } from "../session/session";

// Cache dữ liệu theo tài khoản: bị xóa khi phiên kết thúc. Mutation không tự retry (chưa biết đã ghi hay chưa).
export function createAppQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false }, mutations: { retry: false } },
  });
  session.onClear(() => client.clear());
  return client;
}

// Sau khi tải lại trang, token trong sessionStorage chỉ được tin sau khi GET /auth/me xác nhận.
function SessionBootstrap() {
  const { status, epoch } = useSession();

  useEffect(() => {
    if (status !== "booting") return;
    const controller = new AbortController();
    fetchMe(controller.signal)
      .then((result) => {
        session.confirmUser(result.data, epoch);
      })
      .catch((error: unknown) => {
        if (isIgnorable(error)) return;
        // 401 đã kết thúc phiên trong lớp http. Lỗi khác (mạng, 5xx) cho phép thử lại.
        if (error instanceof ApiError && error.status === 401) return;
        session.markUnavailable(epoch);
      });
    return () => controller.abort();
  }, [status, epoch]);

  return null;
}

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function ThemeProvider({ children }: { children: ReactNode }) {
  const userId = useSession().user?.id ?? null;
  const [theme, setThemeState] = useState<Theme>(() => readTheme(userId));

  // Đổi tài khoản thì nạp lựa chọn theme của tài khoản đó.
  useEffect(() => {
    const next = readTheme(userId);
    setThemeState(next);
    applyTheme(next);
  }, [userId]);

  const setTheme = useCallback(
    (next: Theme) => {
      storeTheme(next, userId);
      applyTheme(next);
      setThemeState(next);
    },
    [userId],
  );

  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme phải nằm trong AppProviders.");
  return value;
}

export function AppProviders({ queryClient, children }: { queryClient: QueryClient; children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <SessionBootstrap />
        {children}
      </ThemeProvider>
    </QueryClientProvider>
  );
}
