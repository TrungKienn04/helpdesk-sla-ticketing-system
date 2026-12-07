import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";

import { createAppRouter } from "./app/router";
import { AppProviders, createAppQueryClient } from "./app/providers";
import "./styles/index.css";

const container = document.getElementById("root");
if (!container) throw new Error("Thiếu phần tử #root.");

createRoot(container).render(
  <StrictMode>
    <AppProviders queryClient={createAppQueryClient()}>
      <RouterProvider router={createAppRouter()} />
    </AppProviders>
  </StrictMode>,
);
