// Email dùng thử, hiện làm gợi ý (datalist) ở ô Email của màn đăng nhập.
// Không có mật khẩu trong mã nguồn; mật khẩu dùng thử được cung cấp riêng.
export interface DemoAccount {
  role: "ADMIN" | "AGENT" | "CUSTOMER";
  email: string;
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  { role: "ADMIN", email: "admin01@demo.example.test" },
  { role: "AGENT", email: "agent01@demo.example.test" },
  { role: "CUSTOMER", email: "customer01@demo.example.test" },
];
