// Kế hoạch dữ liệu demo đầy đủ: hàm thuần, tất định, không đọc DB hay đồng hồ (giờ hiện tại do người gọi truyền vào).
// Mọi bản ghi mang hình dạng đúng như luồng nghiệp vụ thật ghi ra (ticket.repository, ticket.service, conversation.service,
// admin.repository). File ghi vào DB nằm ở demo-dataset-writer.ts; validateDemoDataset kiểm bất biến TRƯỚC khi ghi.
//
// Quy ước chỗ giữ chỗ trong dữ liệu JSON/chuỗi, writer thay bằng ID thật:
//   "@user:<key>"  "@claim:<key>"  "@policy:<key>"  → ID thập phân dạng chuỗi;   "{{ticket}}" → ID ticket.
import {
  PRIORITIES,
  type Priority,
  targetMinutesFor,
} from "../../src/modules/sla/sla-options.js";
import { buildAcceptanceMessages, decideTargets } from "../../src/modules/sla/sla-decision.js";
import { CLAIM_REJECTED_NOTIFICATION } from "../../src/modules/tickets/ticket.service.js";

export const DEMO_EMAIL_DOMAIN = "demo.example.test";
export const demoEmail = (key: string) => `${key}@${DEMO_EMAIL_DOMAIN}`;
export const PROJECT_CODE_PREFIX = "DEMO-P";
export const SUPPORT_POLICY_PREFIX = "[Demo] ";
export const SLA_POLICY_PREFIX = "[DEMO] SLA ";
export const subjectPrefix = (number: number) => `[DEMO-${String(number).padStart(3, "0")}]`;

export const DEMO_COUNTS = {
  admins: 2,
  agents: 40,
  customers: 25,
  projects: 50,
  tickets: 120,
  byGroup: {
    PENDING_REVIEW: 20,
    REJECTED: 12,
    OPEN: 16,
    IN_PROGRESS: 18,
    WAITING_FOR_CUSTOMER: 14,
    RESOLVED: 18,
    CLOSED: 22,
  },
  openUnassigned: 8,
  assigned: 80,
} as const;

// Hai chu kỳ ACTIVE còn lại phải cách `now` ít nhất khoảng này để worker không đổi dữ liệu ngay khi API khởi động.
export const ACTIVE_RUNWAY_MS = 2 * 3_600_000;
const MIN = 60_000;

export const DEFAULT_SLA_MINUTES: Record<Priority, { first: number; resolution: number }> = {
  LOW: { first: 480, resolution: 4320 },
  MEDIUM: { first: 240, resolution: 1440 },
  HIGH: { first: 60, resolution: 480 },
  URGENT: { first: 15, resolution: 240 },
};

export interface SlaSnapshot {
  id: string;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
}
export type SlaByPriority = Record<Priority, SlaSnapshot>;

// ------------------------------------------------------------------------------------------------ kiểu kế hoạch
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type TicketGroup =
  | "PENDING_REVIEW"
  | "REJECTED"
  | "OPEN_UNASSIGNED"
  | "OPEN_ASSIGNED"
  | "IN_PROGRESS"
  | "WAITING_FOR_CUSTOMER"
  | "RESOLVED"
  | "CLOSED";

export interface PlanUser {
  key: string;
  email: string;
  fullName: string;
  role: "ADMIN" | "AGENT" | "CUSTOMER";
  createdAt: Date;
}
export interface PlanSupportPolicy {
  key: string;
  name: string;
  warrantyDurationDays: number | null;
  status: "ACTIVE" | "INACTIVE";
}
export interface PlanProject {
  code: string;
  name: string;
  customerKey: string;
  supportPolicyKey: string;
  handedOverAt: Date | null;
  createdAt: Date;
}
export interface PlanMessage {
  key: string;
  authorKey: string;
  visibility: "PUBLIC" | "INTERNAL";
  body: string;
  createdAt: Date;
}
export interface PlanPause {
  pausedAt: Date;
  resumedAt: Date | null;
}
export interface PlanCycle {
  slaType: "FIRST_RESPONSE" | "RESOLUTION";
  targetMinutes: number;
  startedAt: Date;
  dueAt: Date;
  status: "ACTIVE" | "PAUSED" | "MET" | "BREACHED";
  completedAt: Date | null;
  breachedAt: Date | null;
  qualifyingMessageKey: string | null;
  pauses: PlanPause[];
}
export interface PlanEvent {
  actorKey: string | null;
  eventType: string;
  visibility: "CUSTOMER_VISIBLE" | "STAFF_ONLY";
  relatedMessageKey: string | null;
  beforeData: Json | null;
  afterData: Json | null;
  metadata: Json | null;
  createdAt: Date;
}
export interface PlanNotification {
  recipientKey: string;
  eventType: string;
  title: string;
  body: string;
  payload: Json | null;
  createdAt: Date;
  readAt: Date | null;
}
export interface PlanClaim {
  key: string;
  agentKey: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  requestedAt: Date;
  reviewedByKey: string | null;
  reviewedAt: Date | null;
  decisionReason: string | null;
}
export interface PlanAssignment {
  newAgentKey: string;
  changedByKey: string;
  claimKey: string | null;
  source: "CLAIM_APPROVAL" | "ADMIN_DIRECT_ASSIGNMENT";
  reason: string | null;
  changedAt: Date;
}
export interface PlanReview {
  proposedPriority: Priority;
  proposedFirstResponseTargetMinutes: number;
  proposedResolutionTargetMinutes: number;
  reviewedByKey: string | null;
  reviewedAt: Date | null;
  adjustmentReason: string | null;
  rejectionReason: string | null;
  createdAt: Date;
}
export interface PlanTicket {
  number: number;
  subject: string;
  description: string;
  type: string;
  group: TicketGroup;
  projectCode: string;
  requesterKey: string;
  createdAt: Date;
  updatedAt: Date;
  intakeStatus: "PENDING_REVIEW" | "ACCEPTED" | "REJECTED";
  processingStatus: "OPEN" | "IN_PROGRESS" | "WAITING_FOR_CUSTOMER" | "RESOLVED" | "CLOSED" | null;
  priority: Priority | null;
  slaPolicyId: string | null;
  firstResponseTargetMinutes: number | null;
  resolutionTargetMinutes: number | null;
  acceptedAt: Date | null;
  assignedAgentKey: string | null;
  review: PlanReview;
  messages: PlanMessage[];
  cycles: PlanCycle[];
  claims: PlanClaim[];
  assignments: PlanAssignment[];
  events: PlanEvent[];
  notifications: PlanNotification[];
}
export interface PlanAudit {
  actorKey: string | null;
  action: "USER_CREATED" | "SUPPORT_POLICY_CREATED" | "PROJECT_CREATED";
  targetType: "USER" | "SUPPORT_POLICY" | "PROJECT";
  targetRef: string;
  afterData: Json;
  createdAt: Date;
}
export interface DemoDataset {
  now: Date;
  users: PlanUser[];
  supportPolicies: PlanSupportPolicy[];
  projects: PlanProject[];
  tickets: PlanTicket[];
  audits: PlanAudit[];
}

// ------------------------------------------------------------------------------------------------ dữ liệu nền
const TYPES = [
  "Lỗi chức năng",
  "Hiệu năng",
  "Cấu hình",
  "Lỗi hiển thị",
  "Hướng dẫn sử dụng",
  "Đăng nhập",
  "Sai số liệu báo cáo",
  "Tích hợp",
] as const;
const TITLES = [
  "Không lưu được thay đổi sau khi chỉnh sửa",
  "Trang tải chậm vào giờ cao điểm",
  "Cần điều chỉnh thiết lập thông báo",
  "Bảng dữ liệu hiển thị lệch cột",
  "Cần hướng dẫn xuất báo cáo theo tháng",
  "Không đăng nhập được sau khi đổi mật khẩu",
  "Tổng doanh thu không khớp danh sách chi tiết",
  "Đồng bộ với hệ thống đối tác bị gián đoạn",
] as const;

const keyOf = (prefix: string, n: number) => `${prefix}${String(n).padStart(2, "0")}`;
const projectCodeOf = (n: number) => `${PROJECT_CODE_PREFIX}${String(n).padStart(3, "0")}`;
const addMs = (date: Date, ms: number) => new Date(date.getTime() + ms);
const ms = (minutes: number) => Math.round(minutes * MIN);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PRIORITY_BY_LETTER = { L: "LOW", M: "MEDIUM", H: "HIGH", U: "URGENT" } as const;
const prioritiesOf = (letters: string): Priority[] =>
  [...letters].map((letter) => PRIORITY_BY_LETTER[letter as keyof typeof PRIORITY_BY_LETTER]);

// ------------------------------------------------------------------------------------------------ nhóm tài khoản, dự án
function buildFoundation(now: Date) {
  const day = 86_400_000;
  const users: PlanUser[] = [];
  const base = now.getTime() - 200 * day;
  for (let n = 1; n <= DEMO_COUNTS.admins; n += 1) {
    const key = keyOf("admin", n);
    users.push({ key, email: demoEmail(key), fullName: `Quản trị viên demo ${n}`, role: "ADMIN", createdAt: new Date(base + n * 60_000) });
  }
  for (let n = 1; n <= DEMO_COUNTS.agents; n += 1) {
    const key = keyOf("agent", n);
    users.push({ key, email: demoEmail(key), fullName: `Agent demo ${n}`, role: "AGENT", createdAt: new Date(base + (10 + n) * 60_000) });
  }
  for (let n = 1; n <= DEMO_COUNTS.customers; n += 1) {
    const key = keyOf("customer", n);
    users.push({ key, email: demoEmail(key), fullName: `Khách hàng demo ${n}`, role: "CUSTOMER", createdAt: new Date(base + (60 + n) * 60_000) });
  }

  const supportPolicies: PlanSupportPolicy[] = [
    { key: "unlimited", name: `${SUPPORT_POLICY_PREFIX}Bảo trì không giới hạn thời hạn`, warrantyDurationDays: null, status: "ACTIVE" },
    { key: "w365", name: `${SUPPORT_POLICY_PREFIX}Bảo hành 12 tháng`, warrantyDurationDays: 365, status: "ACTIVE" },
    { key: "w730", name: `${SUPPORT_POLICY_PREFIX}Bảo hành 24 tháng`, warrantyDurationDays: 730, status: "ACTIVE" },
    { key: "w180", name: `${SUPPORT_POLICY_PREFIX}Bảo hành 6 tháng`, warrantyDurationDays: 180, status: "ACTIVE" },
    { key: "retired", name: `${SUPPORT_POLICY_PREFIX}Gói đã ngừng`, warrantyDurationDays: null, status: "INACTIVE" },
  ];

  const projects: PlanProject[] = [];
  const cycle3 = ["unlimited", "w365", "w730"];
  for (let n = 1; n <= DEMO_COUNTS.projects; n += 1) {
    // Mỗi Customer có đúng 2 dự án: n và n + 25.
    const customerKey = keyOf("customer", ((n - 1) % DEMO_COUNTS.customers) + 1);
    let supportPolicyKey = cycle3[n % 3]!;
    let handedOverDays: number | null = 130 + ((n * 7) % 150);
    if (n === 46) handedOverDays = null; // chưa bàn giao
    else if (n === 47) supportPolicyKey = "retired"; // gói hỗ trợ ngừng
    else if (n === 48) {
      supportPolicyKey = "w180"; // hết hạn bảo hành
      handedOverDays = 400;
    } else if (n >= 49) supportPolicyKey = n === 49 ? "w365" : "w730";
    projects.push({
      code: projectCodeOf(n),
      name: `Dự án demo ${String(n).padStart(3, "0")}`,
      customerKey,
      supportPolicyKey,
      handedOverAt: handedOverDays === null ? null : new Date(now.getTime() - handedOverDays * day),
      createdAt: new Date(base + (100 + n) * 60_000),
    });
  }

  const audits: PlanAudit[] = [];
  for (const user of users) {
    audits.push({
      // admin01 là tài khoản đầu tiên nên không có người tạo.
      actorKey: user.key === "admin01" ? null : "admin01",
      action: "USER_CREATED",
      targetType: "USER",
      targetRef: `@user:${user.key}`,
      afterData: { role: user.role, status: "ACTIVE" },
      createdAt: user.createdAt,
    });
  }
  supportPolicies.forEach((policy, index) => {
    audits.push({
      actorKey: "admin01",
      action: "SUPPORT_POLICY_CREATED",
      targetType: "SUPPORT_POLICY",
      targetRef: `@policy:${policy.key}`,
      afterData: { name: policy.name, warrantyDurationDays: policy.warrantyDurationDays, status: policy.status },
      createdAt: new Date(base + (90 + index) * 60_000),
    });
  });
  for (const project of projects) {
    audits.push({
      actorKey: "admin01",
      action: "PROJECT_CREATED",
      targetType: "PROJECT",
      targetRef: project.code,
      afterData: {
        code: project.code,
        customerId: `@user:${project.customerKey}`,
        supportPolicyId: `@policy:${project.supportPolicyKey}`,
        completedAt: project.handedOverAt?.toISOString() ?? null,
        handedOverAt: project.handedOverAt?.toISOString() ?? null,
      },
      createdAt: project.createdAt,
    });
  }
  return { users, supportPolicies, projects, audits };
}

// ------------------------------------------------------------------------------------------------ kịch bản ticket
// Mọi mốc thời gian trong Spec tính bằng PHÚT kể từ lúc Admin accept (A). Hàm assemble đổi sang thời điểm thật.
interface SpecClaim {
  key: string;
  agentIdx: number;
  status: PlanClaim["status"];
  requestedAt: number;
  reviewedAt: number | null;
  reason: string | null;
}
interface SpecWait {
  at: number;
  resumeAt: number | null;
  customerReplyAt?: number;
}
interface Spec {
  group: Exclude<TicketGroup, "PENDING_REVIEW" | "REJECTED">;
  index: number;
  priority: Priority;
  adjusted: boolean;
  pct: number;
  fr: number;
  resolution: number;
  agentIdx: number | null;
  assignMode: "CLAIM" | "DIRECT" | null;
  assignAt: number | null;
  claims: SpecClaim[];
  start?: number;
  reply?: number;
  notes: number[];
  customerReplies: number[];
  waits: SpecWait[];
  resolve?: number;
  close?: number;
  frMark: boolean;
  resMark: boolean;
  frOverdue: boolean;
  resOverdue: boolean;
  desiredAge: number;
}

const PCT_CYCLE = [0, -10, 0, 10, 0, -20, 20, 0];

function newSpec(
  group: Spec["group"],
  index: number,
  priority: Priority,
  sla: SlaByPriority,
  options: { pct?: number; allowAdjust?: boolean } = {},
): Spec {
  const adjusted = (options.allowAdjust ?? true) && index % 4 === 3;
  // Điều chỉnh đổi đề xuất gốc sang Priority khác nên mốc chính thức luôn là mặc định (pct 0).
  const pct = adjusted ? 0 : (options.pct ?? PCT_CYCLE[index % PCT_CYCLE.length]!);
  return {
    group,
    index,
    priority,
    adjusted,
    pct,
    fr: targetMinutesFor(sla[priority].firstResponseTargetMinutes, pct),
    resolution: targetMinutesFor(sla[priority].resolutionTargetMinutes, pct),
    agentIdx: null,
    assignMode: null,
    assignAt: null,
    claims: [],
    notes: [],
    customerReplies: [],
    waits: [],
    frMark: false,
    resMark: false,
    frOverdue: false,
    resOverdue: false,
    desiredAge: 60,
  };
}

const unitOf = (spec: Spec) => Math.min(spec.fr, 40);
const wrapAgent = (agentIdx: number, offset: number) => ((agentIdx - 1 + offset) % DEMO_COUNTS.agents) + 1;

// Gán Agent phụ trách: 3/5 qua claim được duyệt, 2/5 Admin gán trực tiếp; một phần có claim cạnh tranh bị hủy hoặc từ chối.
function assignTo(spec: Spec, slot: number): void {
  const u = unitOf(spec);
  const agentIdx = (slot % DEMO_COUNTS.agents) + 1;
  spec.agentIdx = agentIdx;
  spec.assignAt = 0.3 * u;
  spec.assignMode = slot % 5 < 3 ? "CLAIM" : "DIRECT";
  if (spec.assignMode === "CLAIM") {
    spec.claims.push({ key: "approved", agentIdx, status: "APPROVED", requestedAt: 0.1 * u, reviewedAt: 0.3 * u, reason: null });
    if (slot % 3 === 0) {
      spec.claims.push({
        key: "cancelled",
        agentIdx: wrapAgent(agentIdx, 13),
        status: "CANCELLED",
        requestedAt: 0.12 * u,
        reviewedAt: 0.3 * u,
        reason: "Ticket đã được phân công cho Agent khác.",
      });
    }
    if (slot % 4 === 1) {
      spec.claims.push({
        key: "rejected",
        agentIdx: wrapAgent(agentIdx, 7),
        status: "REJECTED",
        requestedAt: 0.05 * u,
        reviewedAt: 0.2 * u,
        reason: "Chưa phù hợp với chuyên môn của ticket này.",
      });
    }
  } else if (slot % 4 === 0) {
    spec.claims.push({
      key: "cancelled",
      agentIdx: wrapAgent(agentIdx, 19),
      status: "CANCELLED",
      requestedAt: 0.1 * u,
      reviewedAt: 0.3 * u,
      reason: "Ticket đã được phân công trực tiếp.",
    });
  }
}

function buildSpecs(sla: SlaByPriority): Spec[] {
  const specs: Spec[] = [];
  let slot = 0;
  const nextSlot = () => slot++;

  // 8 OPEN chưa phân công: 5 ACTIVE, 3 quá hạn First Response (đã ghi nhận vi phạm). Claim chờ trên 6 ticket đầu.
  const unassignedPrios = prioritiesOf("LMLMLHUH");
  unassignedPrios.forEach((priority, i) => {
    const spec = newSpec("OPEN_UNASSIGNED", i, priority, sla, { pct: i >= 5 ? 0 : undefined, allowAdjust: false });
    spec.frOverdue = i >= 5;
    if (i < 6) {
      for (let k = 0; k < 2; k += 1) {
        spec.claims.push({
          key: `pending${k}`,
          agentIdx: ((i * 5 + k * 17) % DEMO_COUNTS.agents) + 1,
          status: "PENDING",
          requestedAt: 3 + 7 * k + i,
          reviewedAt: null,
          reason: null,
        });
      }
    }
    spec.desiredAge = i < 5 ? 30 + i * 40 : spec.fr + 40 + i;
    specs.push(spec);
  });

  // 8 OPEN đã phân công: 4 chờ phản hồi lần đầu (ACTIVE), 4 đã được Agent phản hồi đúng hạn.
  prioritiesOf("LMLMHUHM").forEach((priority, i) => {
    const spec = newSpec("OPEN_ASSIGNED", i, priority, sla);
    assignTo(spec, nextSlot());
    if (i >= 4) spec.reply = 0.7 * unitOf(spec);
    if (i % 2 === 1) spec.notes.push(0.6 * unitOf(spec));
    spec.desiredAge = 60 + i * 25;
    specs.push(spec);
  });

  // 18 IN_PROGRESS.
  const inProgressPrios = prioritiesOf("MHLUHMLHU" + "HMHHUHUH" + "H");
  inProgressPrios.slice(0, 18).forEach((priority, i) => {
    const spec = newSpec("IN_PROGRESS", i, priority, sla);
    assignTo(spec, nextSlot());
    const u = unitOf(spec);
    spec.start = 0.5 * u;
    if (i < 9) {
      spec.reply = 0.7 * u; // First Response đạt, Resolution còn chạy
      spec.desiredAge = 90 + i * 20;
    } else if (i < 12) {
      spec.reply = spec.fr + [20, 35, 50][i - 9]!; // First Response trả lời trễ
      spec.frMark = i === 9;
      spec.desiredAge = spec.reply + 60;
    } else if (i < 14) {
      spec.frOverdue = true; // chưa có phản hồi công khai và đã quá hạn
      spec.desiredAge = spec.fr + 80 + i;
    } else {
      spec.reply = 0.7 * u;
      spec.resOverdue = true; // Resolution quá hạn, chưa resolve
      spec.desiredAge = spec.resolution + 60 + 90 * (i - 14);
    }
    if (i % 3 === 0) spec.customerReplies.push(0.9 * u);
    if (i % 2 === 1) spec.notes.push(0.6 * u);
    specs.push(spec);
  });

  // 14 WAITING_FOR_CUSTOMER: Resolution PAUSED với đúng một khoảng chờ đang mở.
  prioritiesOf("MHLUMHLUMHLUMH").forEach((priority, i) => {
    const spec = newSpec("WAITING_FOR_CUSTOMER", i, priority, sla);
    assignTo(spec, nextSlot());
    const u = unitOf(spec);
    spec.start = 0.5 * u;
    const mode = i % 3;
    let firstWait: number;
    if (mode === 0) {
      spec.reply = 0.7 * u;
      firstWait = 0.7 * u + 30 + 5 * i;
    } else if (mode === 1) {
      firstWait = 0.8 * u; // lời nhắn khi vào chờ là phản hồi công khai đầu tiên
    } else if (i < 10) {
      firstWait = spec.fr + 30 + i; // First Response hoàn tất trễ qua lời nhắn vào chờ
      spec.frMark = i % 2 === 0;
    } else {
      spec.reply = 0.7 * u;
      firstWait = 0.7 * u + 30 + 5 * i;
    }
    if ([1, 4, 7, 10].includes(i)) {
      const resumeAt = firstWait + 90 + 10 * i;
      spec.waits.push({ at: firstWait, resumeAt, customerReplyAt: resumeAt - 3 });
      spec.waits.push({ at: resumeAt + 30, resumeAt: null });
    } else {
      spec.waits.push({ at: firstWait, resumeAt: null, ...(i % 2 === 0 && { customerReplyAt: firstWait + 45 }) });
    }
    if (i % 2 === 1) spec.notes.push(0.6 * u);
    spec.desiredAge = 1440 * (1 + (i % 10)) + 37 * i;
    specs.push(spec);
  });

  // 18 RESOLVED và 22 CLOSED dùng chung 6 biến thể.
  const finished = (group: "RESOLVED" | "CLOSED", count: number) => {
    for (let i = 0; i < count; i += 1) {
      const priority = PRIORITIES[(i * 3 + (group === "CLOSED" ? 1 : 0)) % 4]!;
      const spec = newSpec(group, i, priority, sla);
      assignTo(spec, nextSlot());
      const u = unitOf(spec);
      spec.start = 0.5 * u;
      const variant = i % 6;
      if (variant === 0) {
        spec.reply = 0.7 * u;
        spec.resolve = Math.max(0.4 * spec.resolution, 60);
      } else if (variant === 1) {
        const wait = 0.8 * u;
        spec.waits.push({ at: wait, resumeAt: wait + 60, customerReplyAt: wait + 57 });
        spec.resolve = wait + 60 + 0.3 * spec.resolution;
      } else if (variant === 2) {
        spec.reply = spec.fr + 30;
        spec.resolve = Math.max(0.5 * spec.resolution, spec.fr + 90);
      } else if (variant === 3) {
        spec.reply = 0.7 * u;
        spec.resolve = spec.resolution + 45 + i; // trễ, chưa có worker đánh dấu
      } else if (variant === 4) {
        spec.reply = 0.7 * u;
        spec.resolve = spec.resolution + 120; // trễ, worker đã đánh dấu từ sớm
        spec.resMark = true;
      } else {
        spec.reply = spec.fr + 60;
        spec.frMark = true;
        const wait = spec.fr + 80;
        spec.waits.push({ at: wait, resumeAt: wait + 45, customerReplyAt: wait + 42 });
        spec.resolve = wait + 45 + 0.2 * spec.resolution;
      }
      if (i % 2 === 0) spec.notes.push(0.6 * u);
      if (i % 4 === 1) spec.customerReplies.push(0.9 * u);
      if (group === "CLOSED") spec.close = spec.resolve! + 30 + 13 * i;
      spec.desiredAge = group === "CLOSED" ? 3000 + i * 1700 : 600 + i * 1100;
      specs.push(spec);
    }
  };
  finished("RESOLVED", DEMO_COUNTS.byGroup.RESOLVED);
  finished("CLOSED", DEMO_COUNTS.byGroup.CLOSED);
  return specs;
}

// ------------------------------------------------------------------------------------------------ dựng một ticket
interface TicketContext {
  now: Date;
  sla: SlaByPriority;
}

interface TicketHeader {
  number: number;
  type: string;
  projectCode: string;
  requesterKey: string;
}

const readAtFor = (createdAt: Date, now: Date, seed: number, force?: boolean): Date | null => {
  if (force === false) return null;
  const old = now.getTime() - createdAt.getTime() >= 3 * 3_600_000;
  if (!old) return null;
  if (force === true || seed % 3 !== 0) return addMs(createdAt, 2 * 3_600_000);
  return null;
};

function describe(header: TicketHeader, title: string) {
  return {
    subject: `${subjectPrefix(header.number)} ${header.type}: ${title}`,
    description:
      `Mô tả giả lập cho ticket demo số ${header.number} (${header.type}). ` +
      "Dữ liệu minh họa, không phải dữ liệu khách hàng thật.",
  };
}

function proposalFor(spec: { priority: Priority; adjusted: boolean; pct: number }, sla: SlaByPriority) {
  if (spec.adjusted) {
    // Customer đề xuất Priority khác, Admin chốt Priority của nhóm kèm lý do.
    const at = PRIORITIES.indexOf(spec.priority);
    const proposed = PRIORITIES[at < PRIORITIES.length - 1 ? at + 1 : at - 1]!;
    return {
      priority: proposed,
      first: sla[proposed].firstResponseTargetMinutes,
      resolution: sla[proposed].resolutionTargetMinutes,
    };
  }
  return {
    priority: spec.priority,
    first: targetMinutesFor(sla[spec.priority].firstResponseTargetMinutes, spec.pct),
    resolution: targetMinutesFor(sla[spec.priority].resolutionTargetMinutes, spec.pct),
  };
}

function buildIntakeOnly(
  header: TicketHeader,
  group: "PENDING_REVIEW" | "REJECTED",
  i: number,
  ctx: TicketContext,
): PlanTicket {
  const { now, sla } = ctx;
  const priority = PRIORITIES[(i * 3 + (group === "REJECTED" ? 1 : 0)) % 4]!;
  const pct = PCT_CYCLE[(i + 2) % PCT_CYCLE.length]!;
  const proposal = proposalFor({ priority, adjusted: false, pct }, sla);

  let age: number;
  if (group === "PENDING_REVIEW") age = 15 + i * i * 25;
  else age = i < 8 ? (2 + i) * 1440 : 90 + i * 30; // 8 đã đọc, 4 chưa đọc
  const createdAt = addMs(now, -ms(age));
  const decidedAt = group === "REJECTED" ? addMs(createdAt, ms(40 + 20 * i)) : null;
  const adminKey = keyOf("admin", (i % DEMO_COUNTS.admins) + 1);
  const { subject, description } = describe(header, TITLES[(header.number + i) % TITLES.length]!);
  const reason = "Yêu cầu nằm ngoài phạm vi hỗ trợ của gói dịch vụ hiện tại.";

  const events: PlanEvent[] = [
    {
      actorKey: header.requesterKey,
      eventType: "TICKET_CREATED",
      visibility: "CUSTOMER_VISIBLE",
      relatedMessageKey: null,
      beforeData: null,
      afterData: null,
      metadata: null,
      createdAt,
    },
  ];
  const notifications: PlanNotification[] = [];
  if (decidedAt) {
    events.push({
      actorKey: adminKey,
      eventType: "INTAKE_REJECTED",
      visibility: "CUSTOMER_VISIBLE",
      relatedMessageKey: null,
      beforeData: { intakeStatus: "PENDING_REVIEW" },
      afterData: { intakeStatus: "REJECTED" },
      metadata: null,
      createdAt: decidedAt,
    });
    notifications.push({
      recipientKey: header.requesterKey,
      eventType: "INTAKE_REJECTED",
      title: "Yêu cầu hỗ trợ của bạn đã bị từ chối",
      body: `Ticket #{{ticket}} đã bị từ chối. Lý do: ${reason}`,
      payload: null,
      createdAt: decidedAt,
      readAt: readAtFor(decidedAt, now, i, i < 8),
    });
  }
  return {
    number: header.number,
    subject,
    description,
    type: header.type,
    group,
    projectCode: header.projectCode,
    requesterKey: header.requesterKey,
    createdAt,
    updatedAt: decidedAt ?? createdAt,
    intakeStatus: group,
    processingStatus: null,
    priority: null,
    slaPolicyId: null,
    firstResponseTargetMinutes: null,
    resolutionTargetMinutes: null,
    acceptedAt: null,
    assignedAgentKey: null,
    review: {
      proposedPriority: proposal.priority,
      proposedFirstResponseTargetMinutes: proposal.first,
      proposedResolutionTargetMinutes: proposal.resolution,
      reviewedByKey: decidedAt ? adminKey : null,
      reviewedAt: decidedAt,
      adjustmentReason: null,
      rejectionReason: decidedAt ? reason : null,
      createdAt,
    },
    messages: [],
    cycles: [],
    claims: [],
    assignments: [],
    events,
    notifications,
  };
}

function lastOffset(spec: Spec): number {
  const values = [
    spec.assignAt ?? 0,
    spec.start ?? 0,
    spec.reply ?? 0,
    spec.resolve ?? 0,
    spec.close ?? 0,
    ...spec.notes,
    ...spec.customerReplies,
    ...spec.claims.flatMap((claim) => [claim.requestedAt, claim.reviewedAt ?? 0]),
    ...spec.waits.flatMap((wait) => [wait.at, wait.resumeAt ?? 0, wait.customerReplyAt ?? 0]),
  ];
  return Math.max(...values);
}

// Khoảng tuổi (phút kể từ accept đến now) mà ticket được phép có để mọi bất biến SLA đúng.
function ageBounds(spec: Spec, closedWait: number): { lo: number; hi: number } {
  const resDue = spec.resolution + closedWait;
  let lo = lastOffset(spec) + 10;
  let hi = Number.POSITIVE_INFINITY;
  const frDone = firstAgentPublic(spec);
  const resolved = spec.resolve !== undefined;
  const paused = spec.waits.length > 0 && spec.waits[spec.waits.length - 1]!.resumeAt === null;
  if (frDone === undefined) {
    if (spec.frOverdue) lo = Math.max(lo, spec.fr + 1);
    else hi = Math.min(hi, spec.fr - ACTIVE_RUNWAY_MS / MIN);
  }
  if (!resolved && !paused) {
    if (spec.resOverdue) lo = Math.max(lo, resDue + 1);
    else hi = Math.min(hi, resDue - ACTIVE_RUNWAY_MS / MIN);
  }
  return { lo, hi };
}

function firstAgentPublic(spec: Spec): number | undefined {
  const times = [spec.reply, ...spec.waits.map((wait) => wait.at), spec.resolve].filter(
    (value): value is number => value !== undefined,
  );
  return times.length > 0 ? Math.min(...times) : undefined;
}

function buildAccepted(spec: Spec, header: TicketHeader, ctx: TicketContext): PlanTicket {
  const { now, sla } = ctx;
  const agentKey = spec.agentIdx === null ? null : keyOf("agent", spec.agentIdx);
  const adminKey = keyOf("admin", (header.number % DEMO_COUNTS.admins) + 1);
  const closedWait = spec.waits.reduce(
    (sum, wait) => (wait.resumeAt === null ? sum : sum + (ms(wait.resumeAt) - ms(wait.at))),
    0,
  );
  const { lo, hi } = ageBounds(spec, closedWait / MIN);
  if (lo > hi) {
    throw new Error(`Ticket ${spec.group}#${spec.index}: tuổi tối thiểu ${lo} phút lớn hơn tối đa ${hi} phút.`);
  }
  const age = Math.min(Math.max(spec.desiredAge, lo), hi);
  const acceptedAt = addMs(now, -ms(age));
  const at = (offset: number) => addMs(acceptedAt, ms(offset));
  const createdAt = addMs(acceptedAt, -ms(25 + ((header.number * 37) % 200)));

  const policy = sla[spec.priority];
  const proposal = proposalFor(spec, sla);
  const decision = decideTargets({
    choice: spec.adjusted || spec.pct === 0 ? "DEFAULT" : "PROPOSED",
    priority: spec.priority,
    proposal: {
      priority: proposal.priority,
      firstResponseTargetMinutes: proposal.first,
      resolutionTargetMinutes: proposal.resolution,
    },
    policy: {
      firstResponseTargetMinutes: policy.firstResponseTargetMinutes,
      resolutionTargetMinutes: policy.resolutionTargetMinutes,
    },
  });
  if (
    decision.targets.firstResponseTargetMinutes !== spec.fr ||
    decision.targets.resolutionTargetMinutes !== spec.resolution ||
    decision.adjusted !== spec.adjusted
  ) {
    throw new Error(`Ticket ${spec.group}#${spec.index}: kết quả decideTargets lệch kịch bản.`);
  }
  const adjustmentReason = spec.adjusted
    ? "Admin đánh giá lại mức ảnh hưởng nên chốt Priority và mốc SLA mặc định của Priority này."
    : null;
  const acceptance = buildAcceptanceMessages({
    ticketId: "{{ticket}}",
    decidedAt: acceptedAt,
    slaDecision: spec.adjusted || spec.pct === 0 ? "DEFAULT" : "PROPOSED",
    slaPolicyId: policy.id,
    proposal: {
      priority: proposal.priority,
      firstResponseTargetMinutes: proposal.first,
      resolutionTargetMinutes: proposal.resolution,
    },
    confirmed: {
      priority: spec.priority,
      firstResponseTargetMinutes: spec.fr,
      resolutionTargetMinutes: spec.resolution,
    },
    adjusted: spec.adjusted,
    adjustmentReason,
  });

  const messages: PlanMessage[] = [];
  const events: PlanEvent[] = [];
  const notifications: PlanNotification[] = [];
  const claims: PlanClaim[] = [];
  const assignments: PlanAssignment[] = [];
  const event = (partial: Partial<PlanEvent> & Pick<PlanEvent, "eventType" | "createdAt">): void => {
    events.push({
      actorKey: null,
      visibility: "CUSTOMER_VISIBLE",
      relatedMessageKey: null,
      beforeData: null,
      afterData: null,
      metadata: null,
      ...partial,
    });
  };
  const notify = (
    recipientKey: string,
    eventType: string,
    title: string,
    body: string,
    createdAt: Date,
    payload: Json | null = null,
  ): void => {
    notifications.push({
      recipientKey,
      eventType,
      title,
      body,
      payload,
      createdAt,
      readAt: readAtFor(createdAt, now, header.number + notifications.length),
    });
  };
  const message = (
    key: string,
    authorKey: string,
    visibility: PlanMessage["visibility"],
    body: string,
    createdAt: Date,
  ): string => {
    messages.push({ key, authorKey, visibility, body, createdAt });
    return key;
  };
  const customerKey = header.requesterKey;

  event({ actorKey: customerKey, eventType: "TICKET_CREATED", createdAt });
  event({
    actorKey: adminKey,
    eventType: acceptance.eventType,
    beforeData: acceptance.event.beforeData,
    afterData: acceptance.event.afterData,
    metadata: acceptance.event.metadata,
    createdAt: acceptedAt,
  });
  notify(
    customerKey,
    acceptance.eventType,
    acceptance.notification.title,
    acceptance.notification.body,
    acceptedAt,
    acceptance.notification.payload as Json,
  );

  // ---- claim, phân công
  for (const claim of spec.claims) {
    const claimAgent = keyOf("agent", claim.agentIdx);
    claims.push({
      key: claim.key,
      agentKey: claimAgent,
      status: claim.status,
      requestedAt: at(claim.requestedAt),
      reviewedByKey: claim.reviewedAt === null ? null : adminKey,
      reviewedAt: claim.reviewedAt === null ? null : at(claim.reviewedAt),
      decisionReason: claim.reason,
    });
    event({
      actorKey: claimAgent,
      eventType: "CLAIM_REQUESTED",
      visibility: "STAFF_ONLY",
      afterData: { claimStatus: "PENDING" },
      metadata: { claimRequestId: `@claim:${claim.key}` },
      createdAt: at(claim.requestedAt),
    });
    if (claim.status === "REJECTED") {
      event({
        actorKey: adminKey,
        eventType: "CLAIM_REJECTED",
        visibility: "STAFF_ONLY",
        beforeData: { claimStatus: "PENDING" },
        afterData: { claimStatus: "REJECTED" },
        metadata: { claimRequestId: `@claim:${claim.key}` },
        createdAt: at(claim.reviewedAt!),
      });
      notify(
        claimAgent,
        "CLAIM_REJECTED",
        CLAIM_REJECTED_NOTIFICATION.title,
        CLAIM_REJECTED_NOTIFICATION.body,
        at(claim.reviewedAt!),
      );
    }
  }
  if (agentKey !== null && spec.assignAt !== null && spec.assignMode !== null) {
    const assignedAt = at(spec.assignAt);
    const cancelled = spec.claims.filter((claim) => claim.status === "CANCELLED");
    const viaClaim = spec.assignMode === "CLAIM";
    assignments.push({
      newAgentKey: agentKey,
      changedByKey: adminKey,
      claimKey: viaClaim ? "approved" : null,
      source: viaClaim ? "CLAIM_APPROVAL" : "ADMIN_DIRECT_ASSIGNMENT",
      reason: viaClaim ? null : "Phân công ban đầu theo năng lực và tải công việc của Agent.",
      changedAt: assignedAt,
    });
    if (viaClaim) {
      event({
        actorKey: adminKey,
        eventType: "CLAIM_APPROVED",
        visibility: "STAFF_ONLY",
        beforeData: { claimStatus: "PENDING" },
        afterData: { claimStatus: "APPROVED" },
        metadata: { claimRequestId: "@claim:approved", agentId: `@user:${agentKey}` },
        createdAt: assignedAt,
      });
    }
    event({
      actorKey: adminKey,
      eventType: "TICKET_ASSIGNED",
      visibility: "STAFF_ONLY",
      beforeData: { assignedAgentId: null },
      afterData: { assignedAgentId: `@user:${agentKey}` },
      metadata: viaClaim
        ? { source: "CLAIM_APPROVAL", claimRequestId: "@claim:approved", cancelledClaimCount: cancelled.length }
        : { source: "ADMIN_DIRECT_ASSIGNMENT", cancelledClaimCount: cancelled.length },
      createdAt: assignedAt,
    });
    for (const claim of cancelled) {
      event({
        actorKey: adminKey,
        eventType: "CLAIM_CANCELLED",
        visibility: "STAFF_ONLY",
        beforeData: { claimStatus: "PENDING" },
        afterData: { claimStatus: "CANCELLED" },
        metadata: { claimRequestId: `@claim:${claim.key}` },
        createdAt: assignedAt,
      });
    }
    notify(agentKey, "TICKET_ASSIGNED", "Bạn được phân công một ticket", "Ticket #{{ticket}} đã được phân công cho bạn.", assignedAt);
  }

  // ---- xử lý
  const agent = agentKey ?? "";
  let status: PlanTicket["processingStatus"] = "OPEN";
  const statusEvent = (from: string, to: string, createdAt: Date, relatedMessageKey: string | null = null) =>
    event({
      actorKey: agent,
      eventType: "STATUS_CHANGED",
      relatedMessageKey,
      beforeData: { processingStatus: from },
      afterData: { processingStatus: to },
      createdAt,
    });
  const publicReply = (key: string, authorKey: string, createdAt: Date, body: string) => {
    message(key, authorKey, "PUBLIC", body, createdAt);
    event({
      actorKey: authorKey,
      eventType: "PUBLIC_REPLY_ADDED",
      relatedMessageKey: key,
      beforeData: {},
      afterData: { messageVisibility: "PUBLIC" },
      createdAt,
    });
  };

  // Mọi thao tác xử lý đi theo trình tự thời gian; thao tác nào có mốc thì ghi đúng mốc đó.
  type Step = { at: number; run: () => void };
  const steps: Step[] = [];
  if (spec.start !== undefined) {
    steps.push({ at: spec.start, run: () => { statusEvent("OPEN", "IN_PROGRESS", at(spec.start!)); status = "IN_PROGRESS"; } });
  }
  if (spec.reply !== undefined) {
    steps.push({
      at: spec.reply,
      run: () => publicReply("reply", agent, at(spec.reply!), "Chúng tôi đã tiếp nhận và đang kiểm tra sự cố này. (nội dung demo)"),
    });
  }
  spec.notes.forEach((offset, index) =>
    steps.push({
      at: offset,
      run: () => {
        const key = `note${index}`;
        message(key, agent, "INTERNAL", "Ghi chú nội bộ: đã tái hiện lỗi trên môi trường thử nghiệm. (nội dung demo)", at(offset));
        event({
          actorKey: agent,
          eventType: "INTERNAL_NOTE_ADDED",
          visibility: "STAFF_ONLY",
          relatedMessageKey: key,
          beforeData: {},
          afterData: { messageVisibility: "INTERNAL" },
          createdAt: at(offset),
        });
      },
    }),
  );
  spec.customerReplies.forEach((offset, index) =>
    steps.push({
      at: offset,
      run: () => publicReply(`cust${index}`, customerKey, at(offset), "Khách hàng bổ sung thêm thông tin cho sự cố. (nội dung demo)"),
    }),
  );

  let resolutionDueMs = ms(spec.resolution);
  spec.waits.forEach((wait, index) => {
    steps.push({
      at: wait.at,
      run: () => {
        const key = `wait${index}`;
        message(key, agent, "PUBLIC", "Vui lòng bổ sung thêm thông tin để chúng tôi tiếp tục xử lý. (nội dung demo)", at(wait.at));
        statusEvent("IN_PROGRESS", "WAITING_FOR_CUSTOMER", at(wait.at), key);
        event({
          actorKey: agent,
          eventType: "SLA_PAUSED",
          beforeData: { slaStatus: "ACTIVE" },
          afterData: { slaStatus: "PAUSED" },
          createdAt: at(wait.at),
        });
        notify(
          customerKey,
          "INFO_REQUESTED",
          "Yêu cầu hỗ trợ cần bổ sung thông tin",
          "Ticket #{{ticket}} cần bạn bổ sung thông tin. Vui lòng xem lời nhắn trên ticket.",
          at(wait.at),
        );
        status = "WAITING_FOR_CUSTOMER";
      },
    });
    if (wait.customerReplyAt !== undefined) {
      steps.push({
        at: wait.customerReplyAt,
        run: () => publicReply(`waitreply${index}`, customerKey, at(wait.customerReplyAt!), "Khách hàng đã gửi bổ sung theo yêu cầu. (nội dung demo)"),
      });
    }
    if (wait.resumeAt !== null) {
      const waited = ms(wait.resumeAt) - ms(wait.at);
      const before = resolutionDueMs;
      resolutionDueMs += waited;
      const resumedBefore = new Date(acceptedAt.getTime() + before).toISOString();
      const resumedAfter = new Date(acceptedAt.getTime() + resolutionDueMs).toISOString();
      steps.push({
        at: wait.resumeAt,
        run: () => {
          statusEvent("WAITING_FOR_CUSTOMER", "IN_PROGRESS", at(wait.resumeAt!));
          event({
            actorKey: agent,
            eventType: "SLA_RESUMED",
            beforeData: { slaStatus: "PAUSED", dueAt: resumedBefore },
            afterData: { slaStatus: "ACTIVE", dueAt: resumedAfter },
            metadata: { waitedMilliseconds: waited },
            createdAt: at(wait.resumeAt!),
          });
          status = "IN_PROGRESS";
        },
      });
    }
  });
  if (spec.resolve !== undefined) {
    steps.push({
      at: spec.resolve,
      run: () => {
        message("summary", agent, "PUBLIC", "Đã khắc phục sự cố và kiểm tra lại với dữ liệu thật. (tóm tắt demo)", at(spec.resolve!));
        event({
          actorKey: agent,
          eventType: "TICKET_RESOLVED",
          relatedMessageKey: "summary",
          beforeData: { processingStatus: "IN_PROGRESS" },
          afterData: { processingStatus: "RESOLVED" },
          createdAt: at(spec.resolve!),
        });
        status = "RESOLVED";
      },
    });
  }
  if (spec.close !== undefined) {
    steps.push({
      at: spec.close,
      run: () => {
        event({
          actorKey: adminKey,
          eventType: "TICKET_CLOSED",
          beforeData: { processingStatus: "RESOLVED" },
          afterData: { processingStatus: "CLOSED" },
          createdAt: at(spec.close!),
        });
        notify(customerKey, "TICKET_CLOSED", "Ticket đã đóng", "Ticket #{{ticket}} đã được xử lý xong. Xem tóm tắt trong ticket.", at(spec.close!));
        status = "CLOSED";
      },
    });
  }
  steps.sort((a, b) => a.at - b.at);
  for (const step of steps) step.run();

  // ---- chu kỳ SLA
  const firstPublicAgent = (): PlanMessage | undefined =>
    messages.filter((item) => item.authorKey === agent && item.visibility === "PUBLIC").sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
  const frDone = firstAgentPublic(spec);
  const frDueAt = at(spec.fr);
  const slaEvent = (slaType: string, dueAt: Date, createdAt: Date, actorKey: string | null) =>
    event({
      actorKey,
      eventType: "SLA_BREACHED",
      visibility: "STAFF_ONLY",
      beforeData: { slaStatus: "ACTIVE" },
      afterData: { slaStatus: "BREACHED" },
      metadata: { slaType, dueAt: dueAt.toISOString() },
      createdAt,
    });
  const MARK_DELAY = 20_000; // worker đánh dấu sau hạn khoảng 20 giây

  const frCycle: PlanCycle = {
    slaType: "FIRST_RESPONSE",
    targetMinutes: spec.fr,
    startedAt: acceptedAt,
    dueAt: frDueAt,
    status: "ACTIVE",
    completedAt: null,
    breachedAt: null,
    qualifyingMessageKey: null,
    pauses: [],
  };
  if (frDone !== undefined) {
    const doneAt = at(frDone);
    frCycle.completedAt = doneAt;
    frCycle.qualifyingMessageKey = firstPublicAgent()?.key ?? null;
    if (doneAt.getTime() <= frDueAt.getTime()) frCycle.status = "MET";
    else {
      frCycle.status = "BREACHED";
      if (spec.frMark) {
        frCycle.breachedAt = addMs(frDueAt, MARK_DELAY);
        slaEvent("FIRST_RESPONSE", frDueAt, frCycle.breachedAt, null);
      } else {
        frCycle.breachedAt = doneAt;
        slaEvent("FIRST_RESPONSE", frDueAt, doneAt, agent);
      }
    }
  } else if (spec.frOverdue) {
    frCycle.status = "BREACHED";
    frCycle.breachedAt = addMs(frDueAt, MARK_DELAY);
    slaEvent("FIRST_RESPONSE", frDueAt, frCycle.breachedAt, null);
  }

  const resDueAt = new Date(acceptedAt.getTime() + resolutionDueMs);
  const resCycle: PlanCycle = {
    slaType: "RESOLUTION",
    targetMinutes: spec.resolution,
    startedAt: acceptedAt,
    dueAt: resDueAt,
    status: "ACTIVE",
    completedAt: null,
    breachedAt: null,
    qualifyingMessageKey: null,
    pauses: spec.waits.map((wait) => ({
      pausedAt: at(wait.at),
      resumedAt: wait.resumeAt === null ? null : at(wait.resumeAt),
    })),
  };
  const paused = spec.waits.length > 0 && spec.waits[spec.waits.length - 1]!.resumeAt === null;
  if (spec.resolve !== undefined) {
    const doneAt = at(spec.resolve);
    resCycle.completedAt = doneAt;
    if (doneAt.getTime() <= resDueAt.getTime()) resCycle.status = "MET";
    else {
      resCycle.status = "BREACHED";
      if (spec.resMark) {
        resCycle.breachedAt = addMs(resDueAt, MARK_DELAY);
        slaEvent("RESOLUTION", resDueAt, resCycle.breachedAt, null);
      } else {
        resCycle.breachedAt = doneAt;
        slaEvent("RESOLUTION", resDueAt, doneAt, agent);
      }
    }
  } else if (paused) {
    resCycle.status = "PAUSED";
  } else if (spec.resOverdue) {
    resCycle.status = "BREACHED";
    resCycle.breachedAt = addMs(resDueAt, MARK_DELAY);
    slaEvent("RESOLUTION", resDueAt, resCycle.breachedAt, null);
  }

  events.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  notifications.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const { subject, description } = describe(header, TITLES[(header.number * 3 + spec.index) % TITLES.length]!);
  const lastAt = events.reduce((max, item) => Math.max(max, item.createdAt.getTime()), createdAt.getTime());

  return {
    number: header.number,
    subject,
    description,
    type: header.type,
    group: spec.group,
    projectCode: header.projectCode,
    requesterKey: customerKey,
    createdAt,
    updatedAt: new Date(lastAt),
    intakeStatus: "ACCEPTED",
    processingStatus: status,
    priority: spec.priority,
    slaPolicyId: policy.id,
    firstResponseTargetMinutes: spec.fr,
    resolutionTargetMinutes: spec.resolution,
    acceptedAt,
    assignedAgentKey: agentKey,
    review: {
      proposedPriority: proposal.priority,
      proposedFirstResponseTargetMinutes: proposal.first,
      proposedResolutionTargetMinutes: proposal.resolution,
      reviewedByKey: adminKey,
      reviewedAt: acceptedAt,
      adjustmentReason,
      rejectionReason: null,
      createdAt,
    },
    messages: messages.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    cycles: [frCycle, resCycle],
    claims,
    assignments,
    events,
    notifications,
  };
}

// ------------------------------------------------------------------------------------------------ toàn bộ dữ liệu
export function buildDemoDataset(input: { now: Date; sla: SlaByPriority }): DemoDataset {
  const { now, sla } = input;
  const foundation = buildFoundation(now);
  const specs = buildSpecs(sla);

  // Danh sách nhóm theo thứ tự cố định rồi xáo tất định để số ticket không lộ nhóm.
  type Slot = { group: "PENDING_REVIEW" | "REJECTED"; i: number } | { spec: Spec };
  const slots: Slot[] = [
    ...Array.from({ length: DEMO_COUNTS.byGroup.PENDING_REVIEW }, (_, i): Slot => ({ group: "PENDING_REVIEW", i })),
    ...Array.from({ length: DEMO_COUNTS.byGroup.REJECTED }, (_, i): Slot => ({ group: "REJECTED", i })),
    ...specs.map((spec): Slot => ({ spec })),
  ];
  const random = mulberry32(20261209);
  for (let i = slots.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [slots[i], slots[j]] = [slots[j]!, slots[i]!];
  }

  const eligibleProjects = 45; // DEMO-P001..P045 đủ điều kiện và mang ticket
  const tickets = slots.map((slot, index) => {
    const number = index + 1;
    const projectIndex = ((number - 1) % eligibleProjects) + 1;
    const project = foundation.projects[projectIndex - 1]!;
    const header: TicketHeader = {
      number,
      type: TYPES[(number * 5) % TYPES.length]!,
      projectCode: project.code,
      requesterKey: project.customerKey,
    };
    return "spec" in slot
      ? buildAccepted(slot.spec, header, { now, sla })
      : buildIntakeOnly(header, slot.group, slot.i, { now, sla });
  });

  return { now, ...foundation, tickets, audits: foundation.audits };
}

// ------------------------------------------------------------------------------------------------ thống kê
export interface DatasetSummary {
  users: Record<"ADMIN" | "AGENT" | "CUSTOMER", number>;
  projects: number;
  tickets: number;
  byStatus: Record<string, number>;
  assigned: number;
  openUnassigned: number;
  perAgentMin: number;
  perAgentMax: number;
  claims: Record<string, number>;
  messages: { public: number; internal: number };
  events: number;
  notifications: { total: number; read: number; unread: number };
  audits: number;
  cycles: Record<string, number>;
  byPriority: Record<string, number>;
  byType: Record<string, number>;
}

const bump = (record: Record<string, number>, key: string) => {
  record[key] = (record[key] ?? 0) + 1;
};

export function summarizeDataset(dataset: DemoDataset): DatasetSummary {
  const users = { ADMIN: 0, AGENT: 0, CUSTOMER: 0 };
  for (const user of dataset.users) users[user.role] += 1;
  const byStatus: Record<string, number> = {};
  const claims: Record<string, number> = {};
  const cycles: Record<string, number> = {};
  const byPriority: Record<string, number> = {};
  const byType: Record<string, number> = {};
  const perAgent = new Map<string, number>(
    dataset.users.filter((user) => user.role === "AGENT").map((user) => [user.key, 0]),
  );
  const summary = { messagesPublic: 0, messagesInternal: 0, events: 0, total: 0, read: 0 };
  let assigned = 0;
  let openUnassigned = 0;
  for (const ticket of dataset.tickets) {
    bump(byStatus, ticket.processingStatus ?? ticket.intakeStatus);
    bump(byType, ticket.type);
    if (ticket.priority) bump(byPriority, ticket.priority);
    if (ticket.assignedAgentKey) {
      assigned += 1;
      perAgent.set(ticket.assignedAgentKey, (perAgent.get(ticket.assignedAgentKey) ?? 0) + 1);
    } else if (ticket.processingStatus === "OPEN") openUnassigned += 1;
    for (const claim of ticket.claims) bump(claims, claim.status);
    for (const cycle of ticket.cycles) {
      bump(cycles, `${cycle.slaType}:${cycle.status}`);
      if (cycle.status === "BREACHED") bump(cycles, `${cycle.slaType}:BREACHED_${cycle.completedAt ? "COMPLETED" : "INCOMPLETE"}`);
    }
    for (const message of ticket.messages) {
      if (message.visibility === "PUBLIC") summary.messagesPublic += 1;
      else summary.messagesInternal += 1;
    }
    summary.events += ticket.events.length;
    for (const notification of ticket.notifications) {
      summary.total += 1;
      if (notification.readAt) summary.read += 1;
    }
  }
  const counts = [...perAgent.values()];
  return {
    users,
    projects: dataset.projects.length,
    tickets: dataset.tickets.length,
    byStatus,
    assigned,
    openUnassigned,
    perAgentMin: Math.min(...counts),
    perAgentMax: Math.max(...counts),
    claims,
    messages: { public: summary.messagesPublic, internal: summary.messagesInternal },
    events: summary.events,
    notifications: { total: summary.total, read: summary.read, unread: summary.total - summary.read },
    audits: dataset.audits.length,
    cycles,
    byPriority,
    byType,
  };
}

// ------------------------------------------------------------------------------------------------ kiểm bất biến
// Trả danh sách lỗi (rỗng nghĩa là hợp lệ). Chạy trước khi ghi để dữ liệu sai không bao giờ chạm DB.
export function validateDemoDataset(dataset: DemoDataset): string[] {
  const problems: string[] = [];
  const fail = (message: string) => problems.push(message);
  const nowMs = dataset.now.getTime();
  const summary = summarizeDataset(dataset);

  if (summary.users.ADMIN !== 2 || summary.users.AGENT !== 40 || summary.users.CUSTOMER !== 25) fail("Số tài khoản theo vai trò sai.");
  if (summary.projects !== 50) fail("Số dự án sai.");
  for (const [group, expected] of Object.entries(DEMO_COUNTS.byGroup)) {
    const actual = summary.byStatus[group] ?? 0;
    if (actual !== expected) fail(`Số ticket ${group} là ${actual}, cần ${expected}.`);
  }
  if (summary.tickets !== DEMO_COUNTS.tickets) fail("Tổng số ticket sai.");
  if (summary.assigned !== DEMO_COUNTS.assigned) fail(`Số ticket đã phân công là ${summary.assigned}, cần ${DEMO_COUNTS.assigned}.`);
  if (summary.openUnassigned !== DEMO_COUNTS.openUnassigned) fail("Số OPEN chưa phân công sai.");
  if (summary.perAgentMin !== 2 || summary.perAgentMax !== 2) fail("Mỗi Agent phải phụ trách đúng 2 ticket.");

  const emails = new Set(dataset.users.map((user) => user.email));
  if (emails.size !== dataset.users.length) fail("Email trùng.");
  const userKeys = new Map(dataset.users.map((user) => [user.key, user]));
  const projectByCode = new Map(dataset.projects.map((project) => [project.code, project]));
  if (projectByCode.size !== dataset.projects.length) fail("Mã dự án trùng.");
  const perCustomer = new Map<string, number>();
  for (const project of dataset.projects) {
    if (userKeys.get(project.customerKey)?.role !== "CUSTOMER") fail(`Dự án ${project.code} không thuộc Customer.`);
    perCustomer.set(project.customerKey, (perCustomer.get(project.customerKey) ?? 0) + 1);
  }
  if ([...perCustomer.values()].some((count) => count !== 2)) fail("Mỗi Customer phải có đúng 2 dự án.");

  const subjects = new Set<string>();
  for (const ticket of dataset.tickets) {
    const label = `Ticket ${ticket.number} (${ticket.group})`;
    if (subjects.has(ticket.subject)) fail(`${label}: subject trùng.`);
    subjects.add(ticket.subject);
    if (ticket.subject.length > 200) fail(`${label}: subject quá dài.`);
    const project = projectByCode.get(ticket.projectCode);
    if (!project || project.customerKey !== ticket.requesterKey) fail(`${label}: dự án không thuộc requester.`);
    if (!project?.handedOverAt) fail(`${label}: dự án chưa bàn giao.`);
    for (const stamp of [ticket.createdAt, ticket.updatedAt]) {
      if (stamp.getTime() > nowMs) fail(`${label}: mốc thời gian ở tương lai.`);
    }

    const messageKeys = new Map(ticket.messages.map((message) => [message.key, message]));
    if (messageKeys.size !== ticket.messages.length) fail(`${label}: key tin nhắn trùng.`);
    for (const message of ticket.messages) {
      if (message.createdAt.getTime() > nowMs) fail(`${label}: tin nhắn ở tương lai.`);
      if (message.visibility === "INTERNAL" && userKeys.get(message.authorKey)?.role === "CUSTOMER") {
        fail(`${label}: Customer không được viết ghi chú nội bộ.`);
      }
    }
    for (const item of ticket.events) {
      if (item.createdAt.getTime() > nowMs) fail(`${label}: sự kiện ${item.eventType} ở tương lai.`);
      if (item.createdAt.getTime() < ticket.createdAt.getTime()) fail(`${label}: sự kiện ${item.eventType} trước khi tạo ticket.`);
      if (item.relatedMessageKey && !messageKeys.has(item.relatedMessageKey)) fail(`${label}: sự kiện tham chiếu tin nhắn không có.`);
      const related = item.relatedMessageKey ? messageKeys.get(item.relatedMessageKey) : undefined;
      if (item.visibility === "CUSTOMER_VISIBLE" && related?.visibility === "INTERNAL") fail(`${label}: sự kiện công khai trỏ vào ghi chú nội bộ.`);
      if (item.eventType === "INTERNAL_NOTE_ADDED" && (item.visibility !== "STAFF_ONLY" || related?.visibility !== "INTERNAL")) {
        fail(`${label}: INTERNAL_NOTE_ADDED sai mức hiển thị.`);
      }
      if (item.eventType.startsWith("CLAIM_") || item.eventType === "TICKET_ASSIGNED" || item.eventType === "SLA_BREACHED") {
        if (item.visibility !== "STAFF_ONLY") fail(`${label}: ${item.eventType} phải là STAFF_ONLY.`);
      }
    }
    for (const notification of ticket.notifications) {
      if (notification.createdAt.getTime() > nowMs) fail(`${label}: thông báo ở tương lai.`);
      if (notification.readAt && (notification.readAt.getTime() > nowMs || notification.readAt < notification.createdAt)) {
        fail(`${label}: readAt không hợp lệ.`);
      }
      // Nội dung CLAIM_REJECTED là câu chung không chứa ID ticket; mọi thông báo khác phải nêu mã ticket.
      if (notification.eventType !== "CLAIM_REJECTED" && !notification.body.includes("{{ticket}}")) {
        fail(`${label}: thông báo ${notification.eventType} thiếu mã ticket.`);
      }
    }

    if (ticket.intakeStatus !== "ACCEPTED") {
      if (
        ticket.processingStatus !== null ||
        ticket.priority !== null ||
        ticket.slaPolicyId !== null ||
        ticket.firstResponseTargetMinutes !== null ||
        ticket.resolutionTargetMinutes !== null ||
        ticket.acceptedAt !== null ||
        ticket.assignedAgentKey !== null
      ) {
        fail(`${label}: ticket chưa/không accept không được có trạng thái xử lý, SLA hay assignee.`);
      }
      if (ticket.cycles.length > 0 || ticket.claims.length > 0 || ticket.assignments.length > 0) fail(`${label}: có dữ liệu xử lý.`);
      if (ticket.intakeStatus === "REJECTED" && !ticket.review.rejectionReason) fail(`${label}: thiếu lý do từ chối.`);
      if (ticket.intakeStatus === "PENDING_REVIEW" && ticket.review.reviewedAt !== null) fail(`${label}: PENDING_REVIEW đã có người duyệt.`);
      continue;
    }

    // ---- ticket đã accept
    if (ticket.cycles.length !== 2) fail(`${label}: phải có đúng hai chu kỳ SLA.`);
    if (!ticket.acceptedAt || ticket.review.reviewedAt?.getTime() !== ticket.acceptedAt.getTime()) fail(`${label}: reviewedAt phải bằng acceptedAt.`);
    if (ticket.review.adjustmentReason !== null && ticket.review.adjustmentReason.length === 0) fail(`${label}: lý do điều chỉnh rỗng.`);
    const adjusted =
      ticket.priority !== ticket.review.proposedPriority ||
      ticket.firstResponseTargetMinutes !== ticket.review.proposedFirstResponseTargetMinutes ||
      ticket.resolutionTargetMinutes !== ticket.review.proposedResolutionTargetMinutes;
    if (adjusted !== (ticket.review.adjustmentReason !== null)) fail(`${label}: lý do điều chỉnh không khớp việc có điều chỉnh.`);

    const first = ticket.cycles.find((cycle) => cycle.slaType === "FIRST_RESPONSE");
    const resolution = ticket.cycles.find((cycle) => cycle.slaType === "RESOLUTION");
    if (!first || !resolution) {
      fail(`${label}: thiếu chu kỳ.`);
      continue;
    }
    if (first.status === "PAUSED") fail(`${label}: First Response không bao giờ PAUSED.`);
    if (first.startedAt.getTime() !== ticket.acceptedAt?.getTime() || resolution.startedAt.getTime() !== ticket.acceptedAt?.getTime()) {
      fail(`${label}: hai chu kỳ phải bắt đầu đúng lúc accept.`);
    }
    for (const cycle of ticket.cycles) {
      const tag = `${label} ${cycle.slaType}`;
      const dueMs = cycle.dueAt.getTime();
      if (cycle.status === "ACTIVE") {
        if (cycle.completedAt || cycle.breachedAt) fail(`${tag}: ACTIVE nhưng đã có completedAt/breachedAt.`);
        if (dueMs < nowMs + ACTIVE_RUNWAY_MS) fail(`${tag}: ACTIVE còn chưa đủ ${ACTIVE_RUNWAY_MS / 3_600_000} giờ nên worker sẽ đổi dữ liệu khi khởi động.`);
      }
      if (cycle.status === "PAUSED") {
        if (cycle.slaType !== "RESOLUTION") fail(`${tag}: chỉ Resolution được PAUSED.`);
        if (cycle.completedAt) fail(`${tag}: PAUSED mà đã hoàn tất.`);
      }
      if (cycle.status === "MET" && (!cycle.completedAt || cycle.completedAt.getTime() > dueMs || cycle.breachedAt)) fail(`${tag}: MET không hợp lệ.`);
      if (cycle.status === "BREACHED") {
        if (!cycle.breachedAt || cycle.breachedAt.getTime() < dueMs) fail(`${tag}: BREACHED thiếu hoặc sai breachedAt.`);
        if (cycle.breachedAt && cycle.breachedAt.getTime() > nowMs) fail(`${tag}: breachedAt ở tương lai.`);
        if (!cycle.completedAt && dueMs >= nowMs) fail(`${tag}: BREACHED chưa hoàn tất nhưng hạn chưa tới.`);
        if (cycle.completedAt && cycle.completedAt.getTime() <= dueMs) fail(`${tag}: BREACHED nhưng hoàn tất đúng hạn.`);
      }
      if (cycle.completedAt) {
        if (cycle.completedAt.getTime() > nowMs || cycle.completedAt < cycle.startedAt) fail(`${tag}: completedAt không hợp lệ.`);
        if (cycle.status !== "MET" && cycle.status !== "BREACHED") fail(`${tag}: đã hoàn tất mà trạng thái ${cycle.status}.`);
      }
      const openPauses = cycle.pauses.filter((pause) => pause.resumedAt === null);
      if (openPauses.length > (cycle.status === "PAUSED" ? 1 : 0)) fail(`${tag}: số khoảng chờ đang mở sai.`);
      if (cycle.status === "PAUSED" && openPauses.length !== 1) fail(`${tag}: PAUSED cần đúng một khoảng chờ mở.`);
      if (cycle.slaType === "FIRST_RESPONSE" && cycle.pauses.length > 0) fail(`${tag}: First Response không có khoảng chờ.`);
      for (const pause of cycle.pauses) {
        if (pause.pausedAt > dataset.now || (pause.resumedAt && (pause.resumedAt < pause.pausedAt || pause.resumedAt > dataset.now))) {
          fail(`${tag}: khoảng chờ sai thứ tự.`);
        }
      }
      if (cycle.qualifyingMessageKey !== null) {
        const message = ticket.messages.find((item) => item.key === cycle.qualifyingMessageKey);
        if (!message || message.visibility !== "PUBLIC" || message.authorKey !== ticket.assignedAgentKey) {
          fail(`${tag}: tin nhắn đáp ứng phải là phản hồi công khai của Agent phụ trách.`);
        }
        if (message && cycle.completedAt && message.createdAt.getTime() !== cycle.completedAt.getTime()) fail(`${tag}: completedAt phải bằng thời điểm tin nhắn đáp ứng.`);
      }
    }
    if (first.completedAt && !first.qualifyingMessageKey) fail(`${label}: First Response hoàn tất mà thiếu tin nhắn đáp ứng.`);
    if (resolution.completedAt && resolution.qualifyingMessageKey !== null) fail(`${label}: Resolution không có tin nhắn đáp ứng.`);

    const status = ticket.processingStatus;
    const assigned = ticket.assignedAgentKey !== null;
    if (status === "WAITING_FOR_CUSTOMER" && resolution.status !== "PAUSED") fail(`${label}: WAITING phải có Resolution PAUSED.`);
    if (status !== "WAITING_FOR_CUSTOMER" && resolution.status === "PAUSED") fail(`${label}: Resolution PAUSED ngoài WAITING.`);
    if ((status === "RESOLVED" || status === "CLOSED") && (!first.completedAt || !resolution.completedAt)) fail(`${label}: ${status} phải hoàn tất cả hai SLA.`);
    if ((status === "RESOLVED" || status === "CLOSED")) {
      const resolved = ticket.events.find((item) => item.eventType === "TICKET_RESOLVED");
      const summary = resolved?.relatedMessageKey ? ticket.messages.find((item) => item.key === resolved.relatedMessageKey) : undefined;
      if (!summary || summary.visibility !== "PUBLIC") fail(`${label}: thiếu tóm tắt công khai khi resolve.`);
    }
    if (status === "CLOSED" && !ticket.events.some((item) => item.eventType === "TICKET_CLOSED")) fail(`${label}: CLOSED thiếu sự kiện đóng.`);
    if (status !== "CLOSED" && ticket.events.some((item) => item.eventType === "TICKET_CLOSED")) fail(`${label}: có sự kiện đóng khi chưa CLOSED.`);
    if (status === "OPEN" && resolution.completedAt) fail(`${label}: OPEN mà Resolution đã hoàn tất.`);
    if (status !== "OPEN" && !assigned) fail(`${label}: ticket đang xử lý phải có assignee.`);

    // ---- claim, phân công
    const approved = ticket.claims.filter((claim) => claim.status === "APPROVED");
    const pending = ticket.claims.filter((claim) => claim.status === "PENDING");
    if (assigned) {
      if (pending.length > 0) fail(`${label}: ticket đã phân công không được còn claim PENDING.`);
      if (ticket.assignments.length !== 1) fail(`${label}: phải có đúng một dòng lịch sử phân công.`);
      const assignment = ticket.assignments[0];
      if (assignment) {
        if (assignment.newAgentKey !== ticket.assignedAgentKey) fail(`${label}: lịch sử phân công khác assignee.`);
        if ((assignment.source === "CLAIM_APPROVAL") !== (approved.length === 1) || (assignment.claimKey !== null) !== (approved.length === 1)) {
          fail(`${label}: nguồn phân công không khớp claim được duyệt.`);
        }
        if (assignment.changedAt < (ticket.acceptedAt ?? dataset.now)) fail(`${label}: phân công trước khi accept.`);
      }
      if (approved.length > 1) fail(`${label}: nhiều hơn một claim APPROVED.`);
    } else {
      if (ticket.assignments.length > 0 || approved.length > 0) fail(`${label}: ticket chưa phân công mà có phân công/claim APPROVED.`);
    }
    const agentsSeen = new Set<string>();
    for (const claim of ticket.claims) {
      if (userKeys.get(claim.agentKey)?.role !== "AGENT") fail(`${label}: claim của tài khoản không phải Agent.`);
      if (claim.status === "PENDING" && agentsSeen.has(claim.agentKey)) fail(`${label}: một Agent có nhiều claim PENDING.`);
      agentsSeen.add(claim.agentKey);
      if ((claim.status === "PENDING") !== (claim.reviewedAt === null)) fail(`${label}: reviewedAt của claim không khớp trạng thái.`);
      if (ticket.acceptedAt && claim.requestedAt < ticket.acceptedAt) fail(`${label}: claim trước khi accept.`);
    }
    if (pending.length > 0 && !(status === "OPEN" && !assigned)) fail(`${label}: claim PENDING chỉ tồn tại trên ticket OPEN chưa phân công.`);
  }

  for (const user of dataset.users) {
    if (!user.email.endsWith(`@${DEMO_EMAIL_DOMAIN}`)) fail(`Email ${user.email} ngoài miền demo.`);
  }
  return problems;
}
