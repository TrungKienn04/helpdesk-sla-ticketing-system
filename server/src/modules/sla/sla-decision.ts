// Nơi duy nhất giữ quy tắc chốt SLA khi Admin chấp nhận ticket (docs/03 mục 4.2-4.3, docs/04 mục 8.2,
// docs/05 mục 5 và 11.3). Chỉ chứa hàm thuần: không đọc DB, không đọc đồng hồ.
import type { ErrorDetail } from "../../shared/errors.js";
import { type Priority, type SlaTargets, isAllowedTarget } from "./sla-options.js";

export type SlaDecisionChoice = "PROPOSED" | "DEFAULT";

export interface SlaProposal extends SlaTargets {
  priority: Priority;
}

export interface SlaConfirmed extends SlaTargets {
  priority: Priority;
}

export interface SlaDecisionResult {
  targets: SlaTargets;
  // Giá trị chính thức khác đề xuất gốc ở Priority hoặc ít nhất một mốc.
  adjusted: boolean;
}

// PROPOSED chỉ giữ đề xuất khi Priority không đổi và CẢ HAI mốc còn thuộc 41 mức của policy ACTIVE đã đọc.
// Mọi trường hợp còn lại dùng cả cặp mặc định của policy. Chọn DEFAULT mà trùng đúng hai số phút đề xuất
// và cùng Priority thì không tính là điều chỉnh.
export function decideTargets(input: {
  choice: SlaDecisionChoice;
  priority: Priority;
  proposal: SlaProposal;
  policy: SlaTargets;
}): SlaDecisionResult {
  const { choice, priority, proposal, policy } = input;
  const keepProposal =
    choice === "PROPOSED" &&
    priority === proposal.priority &&
    isAllowedTarget(policy.firstResponseTargetMinutes, proposal.firstResponseTargetMinutes) &&
    isAllowedTarget(policy.resolutionTargetMinutes, proposal.resolutionTargetMinutes);

  const targets: SlaTargets = keepProposal
    ? {
        firstResponseTargetMinutes: proposal.firstResponseTargetMinutes,
        resolutionTargetMinutes: proposal.resolutionTargetMinutes,
      }
    : {
        firstResponseTargetMinutes: policy.firstResponseTargetMinutes,
        resolutionTargetMinutes: policy.resolutionTargetMinutes,
      };

  const adjusted =
    priority !== proposal.priority ||
    targets.firstResponseTargetMinutes !== proposal.firstResponseTargetMinutes ||
    targets.resolutionTargetMinutes !== proposal.resolutionTargetMinutes;
  return { targets, adjusted };
}

// Có điều chỉnh thì bắt buộc có lý do. Không điều chỉnh thì không nhận lý do.
export function checkAdjustmentReason(adjusted: boolean, reason: string | undefined): ErrorDetail | null {
  if (adjusted && reason === undefined) {
    return { field: "adjustmentReason", message: "Cần ghi lý do khi Priority hoặc mốc SLA chính thức khác đề xuất." };
  }
  if (!adjusted && reason !== undefined) {
    return { field: "adjustmentReason", message: "Không có điều chỉnh nào để giải thích." };
  }
  return null;
}

const MINUTE_MS = 60_000;
// Giới hạn kỹ thuật của DATETIME(3) trong MySQL. Không phải trần nghiệp vụ của số phút (docs/04 mục 4.2).
export const MAX_DUE_AT = new Date(Date.UTC(9999, 11, 31, 23, 59, 59, 999));

// Trả null khi hạn vượt giới hạn lưu trữ. Đúng bằng giới hạn vẫn hợp lệ.
export function computeDueAt(startedAt: Date, minutes: number): Date | null {
  const due = startedAt.getTime() + minutes * MINUTE_MS;
  return due > MAX_DUE_AT.getTime() ? null : new Date(due);
}

export type AcceptanceEventType = "INTAKE_ACCEPTED" | "INTAKE_ADJUSTED";

export interface AcceptanceMessageInput {
  ticketId: string;
  decidedAt: Date;
  slaDecision: SlaDecisionChoice;
  slaPolicyId: string;
  proposal: SlaProposal;
  confirmed: SlaConfirmed;
  adjusted: boolean;
  adjustmentReason: string | null;
}

export interface AcceptanceMessages {
  eventType: AcceptanceEventType;
  event: {
    beforeData: Record<string, string | number>;
    afterData: Record<string, string | number>;
    metadata: Record<string, string | null>;
  };
  notification: {
    title: string;
    body: string;
    payload: Record<string, unknown>;
  };
}

// Tiêu đề cố định, không chép tiêu đề hay mô tả ticket. Nội dung không có tên hay ID của Admin.
export function buildAcceptanceMessages(input: AcceptanceMessageInput): AcceptanceMessages {
  const { proposal, confirmed, adjusted, adjustmentReason } = input;
  const decidedAt = input.decidedAt.toISOString();
  const head = `Ticket #${input.ticketId} đã được chấp nhận lúc ${decidedAt}`;

  const body = adjusted
    ? [
        `${head} kèm điều chỉnh.`,
        `Priority: đề xuất ${proposal.priority}, chính thức ${confirmed.priority}.`,
        `First Response: đề xuất ${proposal.firstResponseTargetMinutes} phút, chính thức ${confirmed.firstResponseTargetMinutes} phút.`,
        `Resolution: đề xuất ${proposal.resolutionTargetMinutes} phút, chính thức ${confirmed.resolutionTargetMinutes} phút.`,
        `Lý do: ${adjustmentReason ?? ""}`,
      ].join(" ")
    : [
        `${head}.`,
        `Priority: ${confirmed.priority}.`,
        `First Response: ${confirmed.firstResponseTargetMinutes} phút.`,
        `Resolution: ${confirmed.resolutionTargetMinutes} phút.`,
      ].join(" ");

  const eventType: AcceptanceEventType = adjusted ? "INTAKE_ADJUSTED" : "INTAKE_ACCEPTED";
  return {
    eventType,
    event: {
      beforeData: {
        intakeStatus: "PENDING_REVIEW",
        priority: proposal.priority,
        firstResponseTargetMinutes: proposal.firstResponseTargetMinutes,
        resolutionTargetMinutes: proposal.resolutionTargetMinutes,
      },
      afterData: {
        intakeStatus: "ACCEPTED",
        processingStatus: "OPEN",
        priority: confirmed.priority,
        firstResponseTargetMinutes: confirmed.firstResponseTargetMinutes,
        resolutionTargetMinutes: confirmed.resolutionTargetMinutes,
        slaPolicyId: input.slaPolicyId,
      },
      metadata: { slaDecision: input.slaDecision, adjustmentReason },
    },
    notification: {
      title: adjusted
        ? "Yêu cầu hỗ trợ của bạn đã được chấp nhận kèm điều chỉnh"
        : "Yêu cầu hỗ trợ của bạn đã được chấp nhận",
      body,
      payload: {
        slaDecision: input.slaDecision,
        slaPolicyId: input.slaPolicyId,
        proposed: proposal,
        confirmed,
        adjustmentReason,
        decidedAt,
      },
    },
  };
}
