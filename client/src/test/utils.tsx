import { render, screen } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";

import type { Role } from "../api/types";
import { appRoutes } from "../app/router";
import { AppProviders, createAppQueryClient } from "../app/providers";
import { USERS, tokenFor } from "../mocks/fixtures";
import { session } from "../session/session";

// Đăng nhập thẳng vào store (không qua UI) để test màn hình sau đăng nhập.
export function signInAs(role: Role, n = 1): void {
  session.signIn(tokenFor(role, n), USERS[role]);
}

export function renderApp(path: string) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const queryClient = createAppQueryClient();
  const view = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { router, queryClient, ...view };
}

export const currentPath = (router: { state: { location: { pathname: string; search: string } } }): string =>
  router.state.location.pathname + router.state.location.search;

// Promise có thể giải phóng thủ công, để điều khiển thời điểm response về.
export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// Chọn dự án trong bộ chọn của form tạo ticket: đợi danh sách tải xong rồi chọn theo mã.
export async function pickProject(user: ReturnType<typeof userEvent.setup>, code: string): Promise<void> {
  await screen.findByRole("option", { name: new RegExp(`\\(${code}\\)$`) });
  await user.selectOptions(screen.getByLabelText("Project *"), code);
}
