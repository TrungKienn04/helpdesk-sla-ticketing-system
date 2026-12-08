import { type MouseEvent, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useMatch } from "react-router";

import { NAV_ITEMS, roleHome, type NavItem } from "../app/navigation";
import { useTheme } from "../app/providers";
import { initialsOf } from "../lib/codepoints";
import { ticketLabel } from "../lib/format";
import type { AdminTicketDetail } from "../api/types";
import { NotificationBell } from "../features/notifications/NotificationBell";
import { useTicket } from "../features/tickets/queries";
import { session, useSession } from "../session/session";
import { Icon, Logo } from "./primitives";

const ICON_BUTTON =
  "w-[40px] h-[40px] inline-flex items-center justify-center rounded-sm text-light-on-surface-muted dark:text-dark-on-surface-muted hover:bg-light-surface-secondary dark:hover:bg-dark-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring";

export function ThemeSwitch({ bordered = false }: { bordered?: boolean }) {
  const { theme, setTheme } = useTheme();
  // Nhãn và biểu tượng là hành động kế tiếp (mặt trời khi đang Dark).
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" onClick={() => setTheme(next)} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`} className={`${ICON_BUTTON} ${bordered ? "border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface" : ""}`}>
      <Icon name={theme === "dark" ? "light_mode" : "dark_mode"} className="text-[22px]" />
    </button>
  );
}

function AccountMenu() {
  const { user } = useSession();
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  if (!user) return null;
  const item =
    "w-full flex items-center justify-between px-gutter-lg py-gutter-sm hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover font-body text-body-md text-left";

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="account-menu"
        aria-label="Account menu"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-gutter-sm pl-gutter-xs pr-gutter-sm py-gutter-xs rounded-sm hover:bg-light-surface-secondary dark:hover:bg-dark-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring"
      >
        <span className="w-[32px] h-[32px] rounded-full bg-light-selected dark:bg-dark-selected text-light-on-selected dark:text-dark-on-selected inline-flex items-center justify-center font-label text-label-md">
          {initialsOf(user.fullName)}
        </span>
        <span className="hidden sm:inline font-label text-label-md max-w-[160px] truncate">{user.fullName}</span>
      </button>

      {open ? (
        <div
          id="account-menu"
          className="absolute right-0 top-[48px] w-[240px] bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md shadow-lg z-40 py-gutter-xs"
        >
          <div className="px-gutter-lg py-gutter-sm border-b border-light-outline dark:border-dark-outline">
            <div className="font-label text-label-md break-words">{user.fullName}</div>
            <div className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted truncate">{user.email}</div>
            <div className="font-caption text-caption text-light-primary dark:text-dark-link mt-0.5">{user.role.charAt(0) + user.role.slice(1).toLowerCase()}</div>
          </div>
          <Link to="/account" onClick={() => setOpen(false)} className={item}>
            <span>Account settings</span>
            <Icon name="manage_accounts" className="text-[18px] text-light-on-surface-muted dark:text-dark-on-surface-muted" />
          </Link>
          <div className="my-gutter-xs border-t border-light-outline dark:border-dark-outline" />
          <div className="px-gutter-lg pt-gutter-sm pb-gutter-xs font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">Appearance</div>
          {(["light", "dark"] as const).map((value) => (
            <button key={value} type="button" aria-pressed={theme === value} onClick={() => setTheme(value)} className={item}>
              <span>{value === "light" ? "Light" : "Dark"}</span>
              {theme === value ? <Icon name="check" className="text-[16px] text-light-primary dark:text-dark-link" /> : null}
            </button>
          ))}
          <div className="my-gutter-xs border-t border-light-outline dark:border-dark-outline" />
          <button type="button" onClick={() => session.clear("signed-out")} className={`${item} text-light-on-status-danger dark:text-dark-on-status-danger`}>
            <span>Sign out</span>
            <Icon name="logout" className="text-[18px]" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

function HeaderActions() {
  return (
    <div className="flex items-center gap-gutter-sm relative">
      <ThemeSwitch />
      <NotificationBell />
      <AccountMenu />
    </div>
  );
}

const NAV_LINK_BASE = "flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded-sm font-label text-label-md";
const NAV_LINK_ACTIVE = "bg-light-selected dark:bg-dark-selected text-light-on-selected dark:text-dark-on-selected";
const NAV_LINK_IDLE =
  "text-light-on-surface-muted dark:text-dark-on-surface-muted hover:bg-light-surface-secondary dark:hover:bg-dark-surface-hover";
const BACK_LINK = "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-secondary dark:hover:bg-dark-surface-hover";

function SidebarNav({ items, label, parentTo, onNavigate }: { items: NavItem[]; label: string; parentTo?: string; onNavigate: (event: MouseEvent<HTMLAnchorElement>, to: string) => void }) {
  const groups = [...new Set(items.map((item) => item.group ?? ""))];
  return (
    <nav className="p-gutter-md flex flex-col gap-gutter-xs" aria-label={label}>
      {groups.map((group, index) => (
        <div key={group || "main"} className="flex flex-col gap-gutter-xs">
          {index > 0 ? <div className="my-gutter-sm border-t border-light-outline dark:border-dark-outline" /> : null}
          {group ? <div className="px-gutter-md py-gutter-xs font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">{group}</div> : null}
          {items
            .filter((item) => (item.group ?? "") === group)
            .map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end
                onClick={(event) => onNavigate(event, item.to)}
                className={({ isActive }) => `${NAV_LINK_BASE} ${isActive || item.to === parentTo ? NAV_LINK_ACTIVE : NAV_LINK_IDLE}`}
              >
                <Icon name={item.icon} className="text-[18px]" />
                <span>{item.label}</span>
              </NavLink>
            ))}
        </div>
      ))}
    </nav>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DESKTOP_QUERY = "(min-width: 1024px)"; // breakpoint lg của Tailwind

// Admin và Agent: sidebar cố định ở desktop, drawer ở mobile.
// Drawer mở: focus vào nút Close, Tab/Shift+Tab xoay vòng trong drawer, phần còn lại của trang bị inert.
// Escape, nút X và nền mờ trả focus về nút mở. Chọn link sang route khác: focus chuyển tới nội dung trang đích.
// Chọn link của route đang mở: trả focus về nút mở. Nới viewport lên desktop thì drawer đóng.
function SidebarLayout({ items, label }: { items: NavItem[]; label: string }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const openRef = useRef<HTMLButtonElement>(null);
  // Mẫu mobile của màn xét duyệt (frame 13): header có mũi tên quay lại thay cho nút menu.
  const reviewDetail = useMatch("/admin/tickets/:id");
  const detailState = useLocation().state as { backTo?: string; backLabel?: string } | null;
  // Mở từ danh sách (Pending review hoặc All tickets): giữ đúng nguồn đó. Mở bằng URL: chọn theo trạng thái ticket sau khi tải
  // (Pending review nếu đang chờ xét duyệt, còn lại All tickets). Trong lúc tải hoặc khi lỗi: chưa hiện breadcrumb, không làm sáng mục nào.
  const fromList = detailState?.backTo;
  const ticketStatus = useTicket<AdminTicketDetail>(reviewDetail?.params.id ?? "", !!reviewDetail && !fromList).data?.intakeStatus;
  const backTo = fromList ?? (ticketStatus === "PENDING_REVIEW" ? "/admin/review" : "/admin/tickets");
  const backLabel = detailState?.backLabel ?? (ticketStatus === "PENDING_REVIEW" ? "Back to Pending review" : "Back to All tickets");
  const sourceKnown = !!reviewDetail && (!!fromList || !!ticketStatus);
  // Agent: chi tiết ticket sáng mục danh sách đã mở nó (Work queue mặc định, My claims khi mở từ đó).
  const agentDetail = useMatch("/agent/tickets/:id");
  const agentParent = agentDetail ? (fromList === "/agent/claims" ? "/agent/claims" : "/agent/queue") : undefined;
  const parentItem = agentDetail ? items.find((item) => item.to === agentParent) : sourceKnown ? items.find((item) => item.to === backTo) : undefined;
  const parentLabel = parentItem?.label ?? "";
  const closeRef = useRef<HTMLButtonElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const pendingFocus = useRef<"button" | "main" | null>(null);

  function closeDrawer(focus: "button" | "main" | null) {
    pendingFocus.current = focus;
    setOpen(false);
  }

  function onNavigate(event: MouseEvent<HTMLAnchorElement>, to: string) {
    // Chuột giữa, Ctrl/Cmd/Shift/Alt-click không điều hướng trong tab này: để drawer nguyên.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    closeDrawer(to === location.pathname ? "button" : "main");
  }

  // Đổi route (kể cả nút Back của trình duyệt): đóng drawer; chỉ chuyển focus khi người dùng vừa chọn link.
  useEffect(() => {
    setOpen(false);
    if (pendingFocus.current === "main") {
      pendingFocus.current = null;
      mainRef.current?.focus();
    }
  }, [location.pathname]);

  useEffect(() => {
    if (open) {
      pendingFocus.current = null;
      closeRef.current?.focus();
    } else if (pendingFocus.current === "button") {
      pendingFocus.current = null;
      openRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeDrawer("button");
        return;
      }
      if (event.key !== "Tab" || !asideRef.current) return;
      const focusable = Array.from(asideRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (!asideRef.current.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(DESKTOP_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) closeDrawer(null);
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return (
    <div className="min-h-screen flex bg-light-surface-subtle dark:bg-dark-surface-page text-light-on-surface dark:text-dark-on-surface">
      {open ? (
        <div data-testid="drawer-backdrop" onClick={() => closeDrawer("button")} className="fixed inset-0 bg-dark-surface-page/50 z-40 lg:hidden" />
      ) : null}
      <aside
        ref={asideRef}
        id="app-sidebar"
        role={open ? "dialog" : undefined}
        aria-modal={open ? true : undefined}
        aria-label={open ? label : undefined}
        className={`fixed lg:static inset-y-0 left-0 z-50 w-[232px] shrink-0 bg-light-surface-subtle dark:bg-dark-surface-page border-r border-light-outline dark:border-dark-outline flex flex-col transition-transform duration-surface-enter ${open ? "translate-x-0 visible" : "-translate-x-full invisible lg:visible lg:translate-x-0"}`}
      >
        <div className="h-[56px] px-gutter-lg flex items-center justify-between border-b border-light-outline dark:border-dark-outline">
          <Link to={items[0]?.to ?? "/"} onClick={(event) => onNavigate(event, items[0]?.to ?? "/")} className="flex items-center gap-gutter-sm">
            <Logo size={20} />
            <span className="font-title text-panel-title">Helpdesk</span>
          </Link>
          <button ref={closeRef} type="button" onClick={() => closeDrawer("button")} aria-label="Close navigation menu" className="lg:hidden p-gutter-xs rounded-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
            <Icon name="close" className="text-[20px]" />
          </button>
        </div>
        <SidebarNav items={items} label={label} parentTo={parentItem?.to} onNavigate={onNavigate} />
      </aside>
      <div inert={open} className="flex-1 flex flex-col min-w-0">
        <header className="h-[56px] bg-light-surface dark:bg-dark-surface border-b border-light-outline dark:border-dark-outline px-page-margin-mobile sm:px-gutter-xl flex items-center justify-between">
          <div className="flex items-center gap-gutter-sm">
            {reviewDetail ? (
              <span className="sm:hidden">
                <Link to={backTo} aria-label={backLabel} className={ICON_BUTTON}>
                  <Icon name="arrow_back" className="text-[20px]" />
                </Link>
              </span>
            ) : null}
            <button ref={openRef} type="button" onClick={() => setOpen(true)} aria-label="Open navigation menu" aria-expanded={open} aria-controls="app-sidebar" className={`lg:hidden ${reviewDetail ? "max-sm:hidden" : ""} ${ICON_BUTTON}`}>
              <Icon name="menu" className="text-[20px]" />
            </button>
            <span className={`lg:hidden font-title text-panel-title ${reviewDetail ? "sm:hidden" : ""}`}>Helpdesk</span>
            {reviewDetail && sourceKnown ? (
              <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-gutter-sm font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted min-w-0">
                <Link to={backTo} className="text-light-link dark:text-dark-link hover:underline rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring">
                  {parentLabel}
                </Link>
                <span aria-hidden="true">/</span>
                <span aria-current="page" className="tabular-nums truncate">
                  {ticketLabel(reviewDetail.params.id ?? "")}
                </span>
              </nav>
            ) : null}
          </div>
          <HeaderActions />
        </header>
        <main ref={mainRef} tabIndex={-1} className="flex-1 p-page-margin-mobile sm:p-gutter-xl focus:outline-none">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

// Customer: thanh điều hướng mỏng phía trên. Account settings: cùng thanh mỏng kèm "Back to workspace".
function TopLayout({ items, backTo }: { items: NavItem[]; backTo?: string }) {
  return (
    <div className="min-h-screen flex flex-col bg-light-surface-subtle dark:bg-dark-surface-page text-light-on-surface dark:text-dark-on-surface">
      <header className="bg-light-surface dark:bg-dark-surface border-b border-light-outline dark:border-dark-outline sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-page-margin-mobile sm:px-page-margin h-[56px] flex items-center justify-between gap-gutter-lg">
          <div className="flex items-center gap-gutter-lg sm:gap-gutter-xl">
            <Link to="/" className="flex items-center gap-gutter-sm rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring">
              <Logo />
              <span className="hidden min-[480px]:inline font-title text-panel-title">Helpdesk</span>
            </Link>
            <nav className="flex items-center gap-gutter-sm" aria-label={backTo ? "Account navigation" : "Customer navigation"}>
              {backTo ? (
                <Link to={backTo} className={`${NAV_LINK_BASE} ${BACK_LINK}`}>
                  <Icon name="arrow_back" className="text-[18px]" />
                  <span>Back to workspace</span>
                </Link>
              ) : (
                items.map((item) => (
                  <NavLink key={item.to} to={item.to} end className={({ isActive }) => `${NAV_LINK_BASE} whitespace-nowrap ${isActive ? NAV_LINK_ACTIVE : NAV_LINK_IDLE}`}>
                    <Icon name={item.icon} className="text-[18px]" />
                    <span>{item.label}</span>
                  </NavLink>
                ))
              )}
            </nav>
          </div>
          <HeaderActions />
        </div>
      </header>
      <main className="flex-1 w-full max-w-6xl mx-auto px-page-margin-mobile sm:px-page-margin py-gutter-xl">
        <Outlet />
      </main>
    </div>
  );
}

export function AppShell() {
  const { user } = useSession();
  const location = useLocation();
  if (!user) return null;
  if (location.pathname === "/account") return <TopLayout items={[]} backTo={roleHome(user.role)} />;
  if (user.role === "CUSTOMER") return <TopLayout items={NAV_ITEMS.CUSTOMER} />;
  return <SidebarLayout items={NAV_ITEMS[user.role]} label={user.role === "ADMIN" ? "Admin navigation" : "Agent navigation"} />;
}
