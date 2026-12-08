import type { ClaimStatus, IntakeStatus, Priority, ProcessingStatus, TicketRelation } from "../api/types";
import { CLAIM_LABEL, CLAIM_TONE, INTAKE_LABEL, INTAKE_TONE, RELATION_LABEL, RELATION_TONE, PRIORITY_LABEL, PRIORITY_TONE, PROCESSING_LABEL, PROCESSING_TONE, type Tone } from "../lib/labels";

const TONE_CLASS: Record<Tone, string> = {
  success: "bg-light-status-success dark:bg-dark-status-success text-light-on-status-success dark:text-dark-on-status-success",
  warning: "bg-light-status-warning dark:bg-dark-status-warning text-light-on-status-warning dark:text-dark-on-status-warning",
  danger: "bg-light-status-danger dark:bg-dark-status-danger text-light-on-status-danger dark:text-dark-on-status-danger",
  info: "bg-light-status-info dark:bg-dark-status-info text-light-on-status-info dark:text-dark-on-status-info",
  neutral: "bg-light-status-neutral dark:bg-dark-status-neutral text-light-on-status-neutral dark:text-dark-on-status-neutral",
  selected: "bg-light-selected dark:bg-dark-selected text-light-on-selected dark:text-dark-on-selected",
  priorityHigh: "bg-light-priority-high dark:bg-dark-priority-high text-light-on-priority-high dark:text-dark-on-priority-high",
};

export function Badge({ tone, children }: { tone: Tone; children: string }) {
  return <span className={`inline-flex px-gutter-sm py-gutter-xs rounded-sm font-badge text-badge whitespace-nowrap ${TONE_CLASS[tone]}`}>{children}</span>;
}

export const Dash = () => (
  <span className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted" aria-label="None">
    —
  </span>
);

export const IntakeBadge = ({ value }: { value: IntakeStatus }) => <Badge tone={INTAKE_TONE[value]}>{INTAKE_LABEL[value]}</Badge>;

export const ProcessingBadge = ({ value }: { value: ProcessingStatus | null }) => (value ? <Badge tone={PROCESSING_TONE[value]}>{PROCESSING_LABEL[value]}</Badge> : <Dash />);

export const PriorityBadge = ({ value }: { value: Priority | null }) => (value ? <Badge tone={PRIORITY_TONE[value]}>{PRIORITY_LABEL[value]}</Badge> : <Dash />);

export const ClaimBadge = ({ value }: { value: ClaimStatus }) => <Badge tone={CLAIM_TONE[value]}>{CLAIM_LABEL[value]}</Badge>;

export const RelationBadge = ({ value }: { value: TicketRelation }) => <Badge tone={RELATION_TONE[value]}>{RELATION_LABEL[value]}</Badge>;
