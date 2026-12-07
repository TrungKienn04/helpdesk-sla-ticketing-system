import { type RouteObject, createBrowserRouter } from "react-router";

import { AccountSettingsPage } from "../features/account/AccountSettingsPage";
import { LoginPage } from "../features/auth/LoginPage";
import { NotFoundPage, NotImplementedPage } from "../features/errors/pages";
import { AppShell } from "../ui/AppShell";
import { HomeRedirect, RequireAuth, RequireRole } from "./guards";
import { NAV_ITEMS, ROLE_PREFIX } from "./navigation";
import type { Role } from "../api/types";

// Mỗi vai trò có nhóm route riêng, đã được RequireRole chặn. Màn hình chưa triển khai dùng trang "chưa triển khai".
function roleRoutes(role: Role): RouteObject {
  return {
    path: ROLE_PREFIX[role],
    element: <RequireRole role={role} />,
    children: [
      ...NAV_ITEMS[role].map((item) => ({
        path: item.to.slice(ROLE_PREFIX[role].length + 1) || undefined,
        index: item.to === ROLE_PREFIX[role],
        element: <NotImplementedPage title={item.label} />,
      })),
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
