// Ghi kế hoạch demo (demo-dataset.ts) vào DB bằng Prisma fixture trong MỘT transaction do người gọi mở.
// Idempotent: chưa có gì → ghi toàn bộ; đã đủ đúng bộ → không ghi gì; có một phần hoặc khác bộ → SeedConflictError TRƯỚC lệnh ghi đầu tiên.
// Không có xóa, không sửa bản ghi sẵn có. Dùng ID thật qua bảng ánh xạ key → id và thay giữ chỗ trong JSON/chuỗi.
import type { Prisma } from "../../src/generated/prisma/client.js";
import {
  buildDemoDataset,
  DEFAULT_SLA_MINUTES,
  DEMO_COUNTS,
  DEMO_EMAIL_DOMAIN,
  type DemoDataset,
  type Json,
  PROJECT_CODE_PREFIX,
  SLA_POLICY_PREFIX,
  type SlaByPriority,
  SUPPORT_POLICY_PREFIX,
  validateDemoDataset,
} from "./demo-dataset.js";
import { SeedConflictError } from "./demo-seed.js";

export type PasswordHashes = (userKey: string) => string;

export interface DatasetWriteReport {
  status: "WRITTEN" | "ALREADY_PRESENT";
  created: Record<string, number>;
}

const PRIORITIES_IN_ORDER = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
const lower = (value: string) => value.toLowerCase();

// SLA ACTIVE hiện có được giữ nguyên (và dùng làm mốc). Thiếu Priority nào thì bộ demo tạo policy theo README.
async function readSlaPlan(tx: Prisma.TransactionClient) {
  const active = await tx.slaPolicy.findMany({ where: { status: "ACTIVE" } });
  const byPriority = new Map(active.map((policy) => [policy.priority, policy]));
  const missing: (typeof PRIORITIES_IN_ORDER)[number][] = [];
  const sla = {} as SlaByPriority;
  for (const priority of PRIORITIES_IN_ORDER) {
    const existing = byPriority.get(priority);
    if (!existing) missing.push(priority);
    sla[priority] = {
      id: `@sla:${priority}`,
      firstResponseTargetMinutes: existing?.firstResponseTargetMinutes ?? DEFAULT_SLA_MINUTES[priority].first,
      resolutionTargetMinutes: existing?.resolutionTargetMinutes ?? DEFAULT_SLA_MINUTES[priority].resolution,
    };
  }
  return { sla, missing, existingIds: new Map(active.map((policy) => [policy.priority, String(policy.id)])) };
}

// Điều kiện nào của "đã đủ bộ" cũng phải khớp; khớp một phần là xung đột.
async function preflight(tx: Prisma.TransactionClient, dataset: DemoDataset): Promise<"EMPTY" | "COMPLETE"> {
  const emails = dataset.users.map((user) => user.email);
  const users = await tx.user.findMany({
    where: { OR: [{ email: { in: emails } }, { email: { endsWith: `@${DEMO_EMAIL_DOMAIN}` } }] },
    select: { id: true, email: true, role: true, status: true },
  });
  const codes = dataset.projects.map((project) => project.code);
  const projects = await tx.project.findMany({
    where: { OR: [{ code: { in: codes } }, { code: { startsWith: PROJECT_CODE_PREFIX } }] },
    select: { code: true, customer: { select: { email: true } } },
  });
  const tickets = await tx.ticket.findMany({ where: { subject: { startsWith: "[DEMO-" } }, select: { subject: true } });
  const policies = await tx.supportPolicy.findMany({
    where: { name: { startsWith: SUPPORT_POLICY_PREFIX } },
    select: { name: true },
  });

  if (users.length + projects.length + tickets.length + policies.length === 0) return "EMPTY";

  const conflicts: string[] = [];
  const expectedUsers = new Map(dataset.users.map((user) => [lower(user.email), user]));
  const foundUsers = new Map(users.map((user) => [lower(user.email), user]));
  for (const [email, planned] of expectedUsers) {
    const found = foundUsers.get(email);
    if (!found) conflicts.push(`Thiếu tài khoản ${email} trong khi bộ demo đã có một phần.`);
    else if (found.role !== planned.role || found.status !== "ACTIVE") conflicts.push(`Tài khoản ${email} khác vai trò hoặc trạng thái so với bộ demo.`);
  }
  for (const email of foundUsers.keys()) {
    if (!expectedUsers.has(email)) conflicts.push(`Có tài khoản ${email} trong miền demo nhưng không thuộc bộ demo.`);
  }
  const customerByKey = new Map(dataset.users.map((user) => [user.key, user.email]));
  const foundProjects = new Map(projects.map((project) => [lower(project.code), project]));
  for (const planned of dataset.projects) {
    const found = foundProjects.get(lower(planned.code));
    if (!found) conflicts.push(`Thiếu dự án ${planned.code}.`);
    else if (lower(found.customer.email) !== lower(customerByKey.get(planned.customerKey)!)) conflicts.push(`Dự án ${planned.code} thuộc Customer khác bộ demo.`);
  }
  if (foundProjects.size !== dataset.projects.length) conflicts.push(`Số dự án mã ${PROJECT_CODE_PREFIX}* là ${foundProjects.size}, bộ demo cần ${dataset.projects.length}.`);
  const foundSubjects = new Set(tickets.map((ticket) => lower(ticket.subject)));
  const missingTickets = dataset.tickets.filter((ticket) => !foundSubjects.has(lower(ticket.subject))).length;
  if (missingTickets > 0 || tickets.length !== dataset.tickets.length) {
    conflicts.push(`Có ${tickets.length} ticket đánh dấu [DEMO-*], bộ demo cần đúng ${dataset.tickets.length} (thiếu ${missingTickets}).`);
  }
  const expectedPolicies = new Set(dataset.supportPolicies.map((policy) => lower(policy.name)));
  if (policies.length !== expectedPolicies.size || policies.some((policy) => !expectedPolicies.has(lower(policy.name)))) {
    conflicts.push("Chính sách hỗ trợ có tiền tố [Demo] không khớp bộ demo.");
  }
  if (conflicts.length > 0) throw new SeedConflictError(conflicts);
  return "COMPLETE";
}

// Giữ chỗ → ID thật. Chuỗi "@x:y" nguyên văn được thay trọn; "{{ticket}}" được thay trong chuỗi.
type Resolver = (value: Json) => Json;
function makeResolver(maps: { user: Map<string, string>; policy: Map<string, string>; sla: Map<string, string>; claim: Map<string, string> }, ticketId: string): Resolver {
  const lookup = (token: string): string => {
    const match = /^@(user|policy|sla|claim):(.+)$/.exec(token);
    if (!match) return token.replaceAll("{{ticket}}", ticketId);
    const id = maps[match[1] as "user" | "policy" | "sla" | "claim"].get(match[2]!);
    if (id === undefined) throw new Error(`Giữ chỗ ${token} không có ID tương ứng.`);
    return id;
  };
  const resolve = (value: Json): Json => {
    if (typeof value === "string") return lookup(value);
    if (Array.isArray(value)) return value.map(resolve);
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item)]));
    }
    return value;
  };
  return resolve;
}

const json = (value: Json | null): Prisma.InputJsonValue | undefined => (value === null ? undefined : (value as Prisma.InputJsonValue));

// Chỉ cho phép ghi vào DB không có tài khoản ngoài miền test: chặn nhầm sang môi trường có dữ liệu thật.
export async function assertSandboxDatabase(tx: Prisma.TransactionClient): Promise<void> {
  const real = await tx.user.count({ where: { NOT: { email: { endsWith: ".test" } } } });
  if (real > 0) {
    throw new SeedConflictError([`Database có ${real} tài khoản không thuộc miền .test nên không phải môi trường sandbox. Seed từ chối ghi.`]);
  }
}

export async function writeDemoDataset(
  tx: Prisma.TransactionClient,
  options: { now: Date; passwordHash: PasswordHashes },
): Promise<DatasetWriteReport> {
  const { now } = options;
  const slaPlan = await readSlaPlan(tx);
  const dataset = buildDemoDataset({ now, sla: slaPlan.sla });
  const problems = validateDemoDataset(dataset);
  if (problems.length > 0) {
    throw new Error(`Kế hoạch dữ liệu demo vi phạm ${problems.length} bất biến, ví dụ: ${problems.slice(0, 3).join(" | ")}`);
  }

  if ((await preflight(tx, dataset)) === "COMPLETE") return { status: "ALREADY_PRESENT", created: {} };

  const created: Record<string, number> = {};
  const count = (name: string, n = 1) => {
    created[name] = (created[name] ?? 0) + n;
  };
  const maps = { user: new Map<string, string>(), policy: new Map<string, string>(), sla: new Map<string, string>(), claim: new Map<string, string>() };

  // ---- tài khoản
  for (const user of dataset.users) {
    const row = await tx.user.create({
      data: {
        fullName: user.fullName,
        email: user.email,
        passwordHash: options.passwordHash(user.key),
        role: user.role,
        status: "ACTIVE",
        createdAt: user.createdAt,
        updatedAt: user.createdAt,
      },
      select: { id: true },
    });
    maps.user.set(user.key, String(row.id));
    count("users");
  }
  const adminId = BigInt(maps.user.get("admin01")!);

  // ---- SLA policy: dùng bản ACTIVE hiện có, thiếu thì tạo theo README
  for (const priority of PRIORITIES_IN_ORDER) {
    const existing = slaPlan.existingIds.get(priority);
    if (existing) {
      maps.sla.set(priority, existing);
      continue;
    }
    const targets = slaPlan.sla[priority];
    const row = await tx.slaPolicy.create({
      data: {
        name: `${SLA_POLICY_PREFIX}${priority}`,
        priority,
        firstResponseTargetMinutes: targets.firstResponseTargetMinutes,
        resolutionTargetMinutes: targets.resolutionTargetMinutes,
        status: "ACTIVE",
        createdByUserId: adminId,
        updatedByUserId: adminId,
        createdAt: new Date(now.getTime() - 199 * 86_400_000),
        updatedAt: new Date(now.getTime() - 199 * 86_400_000),
      },
      select: { id: true },
    });
    maps.sla.set(priority, String(row.id));
    count("slaPolicies");
    await tx.auditLog.create({
      data: {
        actorUserId: adminId,
        action: "SLA_POLICY_CREATED",
        targetType: "SLA_POLICY",
        targetId: String(row.id),
        afterData: {
          priority,
          firstResponseTargetMinutes: targets.firstResponseTargetMinutes,
          resolutionTargetMinutes: targets.resolutionTargetMinutes,
          status: "ACTIVE",
        },
        createdAt: new Date(now.getTime() - 199 * 86_400_000),
      },
    });
    count("audits");
  }

  // ---- chính sách hỗ trợ, dự án
  for (const policy of dataset.supportPolicies) {
    const row = await tx.supportPolicy.create({
      data: {
        name: policy.name,
        coverageScope: "Sửa lỗi phần mềm đã bàn giao (dữ liệu demo).",
        exclusions: "Thiết bị vật lý và hạ tầng của Customer.",
        warrantyDurationDays: policy.warrantyDurationDays,
        status: policy.status,
      },
      select: { id: true },
    });
    maps.policy.set(policy.key, String(row.id));
    count("supportPolicies");
  }
  const projectIds = new Map<string, bigint>();
  for (const project of dataset.projects) {
    const row = await tx.project.create({
      data: {
        code: project.code,
        name: project.name,
        customerId: BigInt(maps.user.get(project.customerKey)!),
        supportPolicyId: BigInt(maps.policy.get(project.supportPolicyKey)!),
        completedAt: project.handedOverAt,
        handedOverAt: project.handedOverAt,
      },
      select: { id: true },
    });
    projectIds.set(project.code, row.id);
    count("projects");
  }

  // ---- audit của phần nền
  const nameTargets = (ref: string): string => {
    if (ref.startsWith("@")) return makeResolver(maps, "0")(ref) as string;
    return String(projectIds.get(ref));
  };
  for (const audit of dataset.audits) {
    await tx.auditLog.create({
      data: {
        actorUserId: audit.actorKey === null ? null : BigInt(maps.user.get(audit.actorKey)!),
        action: audit.action,
        targetType: audit.targetType,
        targetId: nameTargets(audit.targetRef),
        afterData: makeResolver(maps, "0")(audit.afterData) as Prisma.InputJsonValue,
        createdAt: audit.createdAt,
      },
    });
    count("audits");
  }

  // ---- ticket, theo đúng số thứ tự để ID tăng cùng số DEMO-nnn
  for (const ticket of dataset.tickets.slice().sort((a, b) => a.number - b.number)) {
    maps.claim.clear();
    const userId = (key: string) => BigInt(maps.user.get(key)!);
    const row = await tx.ticket.create({
      data: {
        projectId: projectIds.get(ticket.projectCode)!,
        requesterId: userId(ticket.requesterKey),
        createdByUserId: userId(ticket.requesterKey),
        subject: ticket.subject,
        description: ticket.description,
        intakeStatus: ticket.intakeStatus,
        processingStatus: ticket.processingStatus,
        priority: ticket.priority,
        slaPolicyId: ticket.priority === null ? null : BigInt(maps.sla.get(ticket.priority)!),
        firstResponseTargetMinutes: ticket.firstResponseTargetMinutes,
        resolutionTargetMinutes: ticket.resolutionTargetMinutes,
        acceptedAt: ticket.acceptedAt,
        assignedAgentId: ticket.assignedAgentKey === null ? null : userId(ticket.assignedAgentKey),
        createdAt: ticket.createdAt,
        updatedAt: ticket.updatedAt,
      },
      select: { id: true },
    });
    const ticketId = row.id;
    const resolve = makeResolver(maps, String(ticketId));
    count("tickets");

    // Proposed SLA policy của review là policy ACTIVE ứng với Priority đề xuất.
    await tx.ticketIntakeReview.create({
      data: {
        ticketId,
        proposedPriority: ticket.review.proposedPriority,
        proposedSlaPolicyId: BigInt(maps.sla.get(ticket.review.proposedPriority)!),
        proposedFirstResponseTargetMinutes: ticket.review.proposedFirstResponseTargetMinutes,
        proposedResolutionTargetMinutes: ticket.review.proposedResolutionTargetMinutes,
        reviewedByUserId: ticket.review.reviewedByKey === null ? null : userId(ticket.review.reviewedByKey),
        reviewedAt: ticket.review.reviewedAt,
        adjustmentReason: ticket.review.adjustmentReason,
        rejectionReason: ticket.review.rejectionReason,
        createdAt: ticket.review.createdAt,
        updatedAt: ticket.review.reviewedAt ?? ticket.review.createdAt,
      },
    });
    count("intakeReviews");

    const messageIds = new Map<string, bigint>();
    for (const message of ticket.messages) {
      const created = await tx.ticketMessage.create({
        data: {
          ticketId,
          authorUserId: userId(message.authorKey),
          visibility: message.visibility,
          body: message.body,
          createdAt: message.createdAt,
          updatedAt: message.createdAt,
        },
        select: { id: true },
      });
      messageIds.set(message.key, created.id);
      count("messages");
    }

    for (const claim of ticket.claims) {
      const created = await tx.ticketClaimRequest.create({
        data: {
          ticketId,
          agentId: userId(claim.agentKey),
          status: claim.status,
          requestedAt: claim.requestedAt,
          reviewedByUserId: claim.reviewedByKey === null ? null : userId(claim.reviewedByKey),
          reviewedAt: claim.reviewedAt,
          decisionReason: claim.decisionReason,
          createdAt: claim.requestedAt,
          updatedAt: claim.reviewedAt ?? claim.requestedAt,
        },
        select: { id: true },
      });
      maps.claim.set(claim.key, String(created.id));
      count("claims");
    }
    for (const assignment of ticket.assignments) {
      await tx.ticketAssignmentHistory.create({
        data: {
          ticketId,
          newAgentId: userId(assignment.newAgentKey),
          changedByUserId: userId(assignment.changedByKey),
          claimRequestId: assignment.claimKey === null ? null : BigInt(maps.claim.get(assignment.claimKey)!),
          source: assignment.source,
          reason: assignment.reason,
          changedAt: assignment.changedAt,
        },
      });
      count("assignments");
    }

    for (const cycle of ticket.cycles) {
      const created = await tx.ticketSlaCycle.create({
        data: {
          ticketId,
          slaType: cycle.slaType,
          cycleNumber: 1,
          targetMinutes: cycle.targetMinutes,
          startedAt: cycle.startedAt,
          dueAt: cycle.dueAt,
          status: cycle.status,
          completedAt: cycle.completedAt,
          breachedAt: cycle.breachedAt,
          qualifyingMessageId: cycle.qualifyingMessageKey === null ? null : messageIds.get(cycle.qualifyingMessageKey)!,
          createdAt: cycle.startedAt,
          updatedAt: cycle.completedAt ?? cycle.breachedAt ?? cycle.startedAt,
        },
        select: { id: true },
      });
      count("slaCycles");
      for (const pause of cycle.pauses) {
        await tx.ticketSlaPause.create({
          data: {
            slaCycleId: created.id,
            pausedAt: pause.pausedAt,
            resumedAt: pause.resumedAt,
            createdAt: pause.pausedAt,
            updatedAt: pause.resumedAt ?? pause.pausedAt,
          },
        });
        count("slaPauses");
      }
    }

    for (const event of ticket.events) {
      await tx.ticketEvent.create({
        data: {
          ticketId,
          actorUserId: event.actorKey === null ? null : userId(event.actorKey),
          eventType: event.eventType,
          visibility: event.visibility,
          relatedMessageId: event.relatedMessageKey === null ? null : messageIds.get(event.relatedMessageKey)!,
          beforeData: json(event.beforeData === null ? null : resolve(event.beforeData)),
          afterData: json(event.afterData === null ? null : resolve(event.afterData)),
          metadata: json(event.metadata === null ? null : resolve(event.metadata)),
          createdAt: event.createdAt,
        },
      });
      count("events");
    }
    for (const notification of ticket.notifications) {
      await tx.userNotification.create({
        data: {
          recipientUserId: userId(notification.recipientKey),
          ticketId,
          eventType: notification.eventType,
          title: resolve(notification.title) as string,
          body: resolve(notification.body) as string,
          payload: json(notification.payload === null ? null : resolve(notification.payload)),
          readAt: notification.readAt,
          createdAt: notification.createdAt,
        },
      });
      count("notifications");
    }
  }

  const expected = DEMO_COUNTS.tickets;
  if (created.tickets !== expected) throw new Error(`Đã ghi ${created.tickets} ticket, cần ${expected}.`);
  return { status: "WRITTEN", created };
}
