import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

import { server } from "../mocks/server";
import { resetTicketMocks } from "../mocks/tickets";
import { resetAdminMocks } from "../mocks/admin";
import { resetWorkflowMocks } from "../mocks/workflow";
import { session } from "../session/session";

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetTicketMocks();
  resetWorkflowMocks();
  resetAdminMocks();
  session.clear("signed-out");
  sessionStorage.clear();
  localStorage.clear();
  document.documentElement.classList.remove("dark");
});

afterAll(() => server.close());
