import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

import { server } from "../mocks/server";
import { session } from "../session/session";

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));

afterEach(() => {
  cleanup();
  server.resetHandlers();
  session.clear("signed-out");
  sessionStorage.clear();
  localStorage.clear();
  document.documentElement.classList.remove("dark");
});

afterAll(() => server.close());
