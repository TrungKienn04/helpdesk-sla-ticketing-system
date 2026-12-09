import express, { type Router } from "express";
import { z } from "zod";

import type { AuthConfig } from "../../config/auth-env.js";
import { type FindAccount, createAuthenticate, getAuth, requireRole } from "../../shared/auth/authenticate.js";
import { AppError } from "../../shared/errors.js";
import { validateQuery } from "../../shared/validate.js";
import { isProjectEligible } from "../tickets/ticket.service.js";
import type { ProjectRepository } from "./project.repository.js";

export interface ProjectRouterDeps {
  config: AuthConfig;
  findAccount: FindAccount;
  repository: ProjectRepository;
  now?: () => Date;
}

// Danh sách chọn dự án nhỏ, không phân trang theo yêu cầu: trả tối đa ngần này mục, `total` luôn là số dự án đủ điều kiện.
export const ELIGIBLE_PROJECTS_PAGE_SIZE = 100;

// Mount tại /api/v1/projects. Chỉ đọc. Phạm vi lấy từ danh tính đã xác thực, không nhận customerId từ client:
// endpoint không có query nên strictObject từ chối mọi tham số.
export function createProjectRouter(deps: ProjectRouterDeps): Router {
  const { config, findAccount, repository } = deps;
  const now = deps.now ?? (() => new Date());
  const authenticate = createAuthenticate({ config, findAccount, ...(deps.now && { now: deps.now }) });

  const router = express.Router();
  // Thứ tự: xác thực → vai trò → validate query → truy vấn.
  router.get(
    "/eligible-for-ticket",
    authenticate,
    requireRole("CUSTOMER"),
    validateQuery(z.strictObject({})),
    async (_req, res) => {
      const auth = getAuth(res);
      // Kiểm lại ngoài route để phạm vi không phụ thuộc cấu hình route.
      if (auth.role !== "CUSTOMER") throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
      const at = now();
      const projects = await repository.findByCustomer(auth.userId);
      // Cùng một hàm với lúc tạo ticket (POST /tickets): không có bộ quy tắc thứ hai.
      const eligible = projects.filter((project) => isProjectEligible(project, at));
      res.status(200).json({
        data: eligible.slice(0, ELIGIBLE_PROJECTS_PAGE_SIZE).map(({ id, code, name }) => ({ id, code, name })),
        pagination: { page: 1, pageSize: ELIGIBLE_PROJECTS_PAGE_SIZE, total: eligible.length },
      });
    },
  );
  return router;
}
