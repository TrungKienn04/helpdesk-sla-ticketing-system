import { Navigate, Outlet } from "react-router";

import type { Role } from "../api/types";
import { FullPageStatus, Icon, PrimaryButton } from "../ui/primitives";
import { session, useSession } from "../session/session";
import { loginUrlFor, roleHome } from "./navigation";

// Nội dung bảo vệ chỉ hiện sau khi GET /auth/me xác nhận phiên.
export function RequireAuth() {
  const { status, reason } = useSession();
  if (status === "booting") {
    return (
      <FullPageStatus>
        <Icon name="progress_activity" className="text-[28px] animate-spin" />
        <p className="font-body text-body-md">Checking your session…</p>
      </FullPageStatus>
    );
  }
  if (status === "unavailable") {
    return (
      <FullPageStatus>
        <h1 className="font-title text-panel-title">Can&apos;t reach the server</h1>
        <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">Your session could not be checked. Try again in a moment.</p>
        <PrimaryButton type="button" onClick={() => session.retryBoot()}>
          Try again
        </PrimaryButton>
      </FullPageStatus>
    );
  }
  if (status === "anonymous") return <Navigate to={loginUrlFor(reason)} replace />;
  return <Outlet />;
}

// Sai vai trò thì về trang chủ của vai trò đang đăng nhập. Server vẫn là nơi quyết định quyền.
export function RequireRole({ role }: { role: Role }) {
  const { user } = useSession();
  if (!user) return null;
  if (user.role !== role) return <Navigate to={roleHome(user.role)} replace />;
  return <Outlet />;
}

export function HomeRedirect() {
  const { user } = useSession();
  return <Navigate to={user ? roleHome(user.role) : "/login"} replace />;
}
