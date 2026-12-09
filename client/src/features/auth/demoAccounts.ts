// Tài khoản dùng thử hiển thị ở màn đăng nhập: chỉ email, không có mật khẩu.
// Mật khẩu dùng thử được cung cấp riêng (kèm hồ sơ ứng tuyển), không ghi trong mã nguồn.
export interface DemoAccount {
  role: "ADMIN" | "AGENT" | "CUSTOMER";
  label: string;
  email: string;
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  { role: "ADMIN", label: "Quản trị viên", email: "admin01@demo.example.test" },
  { role: "AGENT", label: "Agent hỗ trợ", email: "agent01@demo.example.test" },
  { role: "CUSTOMER", label: "Khách hàng", email: "customer01@demo.example.test" },
];
