import type { Role } from "../api/types";

// Trang chủ và mục điều hướng theo vai trò (REACT-HANDOFF mục 3, ma trận frame → route trong plan).
export interface NavItem {
  to: string;
  label: string;
  icon: string;
  group?: string;
}

export const ROLE_PREFIX: Record<Role, string> = {
  CUSTOMER: "/customer",
  AGENT: "/agent",
  ADMIN: "/admin",
};

export const NAV_ITEMS: Record<Role, NavItem[]> = {
  CUSTOMER: [{ to: "/customer/requests", label: "My requests", icon: "confirmation_number" }],
  AGENT: [
    { to: "/agent/queue", label: "Work queue", icon: "inbox" },
    { to: "/agent/claims", label: "My claims", icon: "assignment_ind" },
    { to: "/agent/report", label: "My report", icon: "bar_chart" },
  ],
  ADMIN: [
    { to: "/admin", label: "Overview & reports", icon: "bar_chart", group: "Operations" },
    { to: "/admin/review", label: "Pending review", icon: "fact_check", group: "Operations" },
    { to: "/admin/tickets", label: "All tickets", icon: "confirmation_number", group: "Operations" },
    { to: "/admin/ready-to-close", label: "Ready to close", icon: "task_alt", group: "Operations" },
    { to: "/admin/users", label: "Users", icon: "group", group: "Administration" },
    { to: "/admin/projects", label: "Projects", icon: "folder", group: "Administration" },
    { to: "/admin/support-policies", label: "Support policies", icon: "policy", group: "Administration" },
    { to: "/admin/sla-defaults", label: "Default SLAs", icon: "schedule", group: "Administration" },
    { to: "/admin/audit-log", label: "Audit log", icon: "history", group: "Administration" },
  ],
};

export const roleHome = (role: Role): string => NAV_ITEMS[role][0]?.to ?? "/login";

// Địa chỉ Sign in theo lý do phiên kết thúc.
export function loginUrlFor(reason: string | null): string {
  if (reason === "expired") return "/login?expired=1";
  if (reason === "name_changed" || reason === "password_changed") return `/login?notice=${reason}`;
  return "/login";
}
