import type { ReactElement } from "react";
import { type RouteObject, createBrowserRouter } from "react-router";

import { AccountSettingsPage } from "../features/account/AccountSettingsPage";
import { AgentQueuePage } from "../features/agent/AgentQueuePage";
import { AgentTicketPage } from "../features/agent/AgentTicketPage";
import { AgentReportPage } from "../features/agent/AgentReportPage";
import { MyClaimsPage } from "../features/agent/MyClaimsPage";
import { LoginPage } from "../features/auth/LoginPage";
import { NotFoundPage, NotImplementedPage } from "../features/errors/pages";
import { AdminOverviewPage } from "../features/reports/AdminOverviewPage";
import { AdminAuditLogPage } from "../features/admin/AdminAuditLogPage";
import { AdminProjectsPage } from "../features/admin/AdminProjectsPage";
import { AdminSlaDefaultsPage } from "../features/admin/AdminSlaDefaultsPage";
import { AdminSupportPoliciesPage } from "../features/admin/AdminSupportPoliciesPage";
import { AdminUsersPage } from "../features/admin/AdminUsersPage";
import { AdminReviewPage } from "../features/tickets/AdminReviewPage";
import { AdminTicketListPage } from "../features/tickets/AdminTicketListPage";
import { CustomerRequestsPage } from "../features/tickets/CustomerRequestsPage";
import { CustomerTicketDetailPage } from "../features/tickets/CustomerTicketDetailPage";
import { SubmitTicketPage } from "../features/tickets/SubmitTicketPage";
import { AppShell } from "../ui/AppShell";
import { HomeRedirect, RequireAuth, RequireRole } from "./guards";
import { NAV_ITEMS, ROLE_PREFIX } from "./navigation";
import type { Role } from "../api/types";

// Màn hình đã triển khai theo đường dẫn của mục điều hướng. Mục nào chưa có thì dùng trang "chưa triển khai".
const IMPLEMENTED: Record<string, ReactElement> = {
  "/customer/requests": <CustomerRequestsPage />,
  "/agent/queue": <AgentQueuePage />,
  "/agent/claims": <MyClaimsPage />,
  "/agent/report": <AgentReportPage />,
  "/admin": <AdminOverviewPage />,
  "/admin/review": <AdminTicketListPage variant="pending" />,
  "/admin/tickets": <AdminTicketListPage variant="all" />,
  "/admin/ready-to-close": <AdminTicketListPage variant="ready" />,
  "/admin/users": <AdminUsersPage />,
  "/admin/projects": <AdminProjectsPage />,
  "/admin/support-policies": <AdminSupportPoliciesPage />,
  "/admin/sla-defaults": <AdminSlaDefaultsPage />,
  "/admin/audit-log": <AdminAuditLogPage />,
};

// Route con của từng vai trò không nằm trong menu (đường dẫn tương đối với tiền tố vai trò).
const EXTRA_ROUTES: Record<Role, RouteObject[]> = {
  CUSTOMER: [
    { path: "requests/new", element: <SubmitTicketPage /> },
    { path: "requests/:id", element: <CustomerTicketDetailPage /> },
  ],
  AGENT: [{ path: "tickets/:id", element: <AgentTicketPage /> }],
  ADMIN: [{ path: "tickets/:id", element: <AdminReviewPage /> }],
};

// Mỗi vai trò có nhóm route riêng, đã được RequireRole chặn.
function roleRoutes(role: Role): RouteObject {
  return {
    path: ROLE_PREFIX[role],
    element: <RequireRole role={role} />,
    children: [
      ...NAV_ITEMS[role].map((item) => ({
        path: item.to.slice(ROLE_PREFIX[role].length + 1) || undefined,
        index: item.to === ROLE_PREFIX[role],
        element: IMPLEMENTED[item.to] ?? <NotImplementedPage title={item.label} />,
      })),
      ...EXTRA_ROUTES[role],
      { path: "*", element: <NotFoundPage /> },
    ],
  };
}

export const appRoutes: RouteObject[] = [
  { path: "/login", element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppShell />,
        children: [{ path: "/account", element: <AccountSettingsPage /> }, roleRoutes("CUSTOMER"), roleRoutes("AGENT"), roleRoutes("ADMIN")],
      },
      { path: "/", element: <HomeRedirect /> },
    ],
  },
  { path: "*", element: <NotFoundPage /> },
];

export const createAppRouter = () => createBrowserRouter(appRoutes);
