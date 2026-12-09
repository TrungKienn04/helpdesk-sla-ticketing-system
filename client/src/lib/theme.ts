export type Theme = "light" | "dark";

// Khóa thiết bị dùng cho script đặt theme trước khi vẽ (index.html) và cho trang Sign in.
// Khóa theo người dùng lưu lựa chọn riêng của từng tài khoản. Theme là tùy chọn hiển thị, không bị xóa khi đăng xuất.
const DEVICE_KEY = "helpdesk_theme_v1";
const userKey = (userId: string) => `${DEVICE_KEY}:${userId}`;

export function readTheme(userId?: string | null): Theme {
  try {
    const value = (userId ? localStorage.getItem(userKey(userId)) : null) ?? localStorage.getItem(DEVICE_KEY);
    return value === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
}

export function storeTheme(theme: Theme, userId?: string | null): void {
  try {
    localStorage.setItem(DEVICE_KEY, theme);
    if (userId) localStorage.setItem(userKey(userId), theme);
  } catch {
    // Bộ nhớ bị chặn: theme chỉ có hiệu lực trong phiên tải này.
  }
}
