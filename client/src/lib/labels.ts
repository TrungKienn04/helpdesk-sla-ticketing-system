import type { ClaimStatus, IntakeStatus, Priority, ProcessingStatus, TicketRelation } from "../api/types";

// Nhãn và tông màu badge dùng chung (REACT-HANDOFF mục 2, bảng badgeTone).
export type Tone = "success" | "warning" | "danger" | "info" | "neutral" | "priorityHigh" | "selected";

export const INTAKE_LABEL: Record<IntakeStatus, string> = {
  PENDING_REVIEW: "Pending review",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
};

export const PROCESSING_LABEL: Record<ProcessingStatus, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  WAITING_FOR_CUSTOMER: "Waiting for customer",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
};

export const PRIORITY_LABEL: Record<Priority, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High", URGENT: "Urgent" };

export const INTAKE_TONE: Record<IntakeStatus, Tone> = { PENDING_REVIEW: "warning", ACCEPTED: "success", REJECTED: "danger" };

export const PROCESSING_TONE: Record<ProcessingStatus, Tone> = {
  OPEN: "neutral",
  IN_PROGRESS: "info",
  WAITING_FOR_CUSTOMER: "warning",
  RESOLVED: "success",
  CLOSED: "neutral",
};

export const PRIORITY_TONE: Record<Priority, Tone> = { LOW: "neutral", MEDIUM: "info", HIGH: "priorityHigh", URGENT: "danger" };

export const CLAIM_LABEL: Record<ClaimStatus, string> = { PENDING: "Pending", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled" };
export const CLAIM_TONE: Record<ClaimStatus, Tone> = { PENDING: "warning", APPROVED: "success", REJECTED: "danger", CANCELLED: "neutral" };

export const RELATION_LABEL: Record<TicketRelation, string> = { CANDIDATE: "Available to claim", ASSIGNED_TO_ME: "Assigned to me" };
export const RELATION_TONE: Record<TicketRelation, Tone> = { CANDIDATE: "warning", ASSIGNED_TO_ME: "selected" };
