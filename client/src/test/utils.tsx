import { render } from "@testing-library/react";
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
