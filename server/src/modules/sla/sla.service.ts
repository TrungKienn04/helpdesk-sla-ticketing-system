import { AppError } from "../../shared/errors.js";
import { type Priority, type SlaOptions, buildOptions } from "./sla-options.js";
import type { SlaRepository } from "./sla.repository.js";

export interface SlaService {
  // Ném 404 NOT_FOUND khi Priority chưa có policy ACTIVE (docs/05 mục 11.2).
  getOptions(priority: Priority): Promise<SlaOptions>;
}

export function createSlaService(repository: SlaRepository): SlaService {
  return {
    async getOptions(priority) {
      const policy = await repository.findActivePolicy(priority);
      if (!policy) {
        throw new AppError(404, "NOT_FOUND", "Chưa có cấu hình SLA đang hoạt động cho Priority này.");
      }
      return {
        priority,
        defaults: {
          firstResponseTargetMinutes: policy.firstResponseTargetMinutes,
          resolutionTargetMinutes: policy.resolutionTargetMinutes,
        },
        options: {
          firstResponseMinutes: buildOptions(policy.firstResponseTargetMinutes),
          resolutionMinutes: buildOptions(policy.resolutionTargetMinutes),
        },
      };
    },
  };
}
