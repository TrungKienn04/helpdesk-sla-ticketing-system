import type { PrismaClient } from "../../generated/prisma/client.js";
import type { ProjectForCustomer } from "../tickets/ticket.repository.js";

export interface ProjectRepository {
  // Mọi dự án của đúng Customer này (scope áp ngay trong truy vấn), kèm dữ kiện để kiểm điều kiện hỗ trợ.
  // KHÔNG lọc điều kiện ở đây: quy tắc đủ điều kiện chỉ nằm ở isProjectEligible (ticket.service.ts).
  // Thứ tự cố định theo mã dự án.
  findByCustomer(customerId: string): Promise<ProjectForCustomer[]>;
}

// Giới hạn an toàn cho một Customer; vượt là dữ liệu bất thường, không phải trường hợp sản phẩm.
const MAX_PROJECTS_PER_CUSTOMER = 1000;

export function createProjectRepository(prisma: Pick<PrismaClient, "project">): ProjectRepository {
  return {
    async findByCustomer(customerId) {
      const rows = await prisma.project.findMany({
        where: { customerId: BigInt(customerId) },
        orderBy: [{ code: "asc" }, { id: "asc" }],
        take: MAX_PROJECTS_PER_CUSTOMER,
        select: {
          id: true,
          code: true,
          name: true,
          handedOverAt: true,
          supportPolicy: { select: { status: true, warrantyDurationDays: true } },
        },
      });
      return rows.map((row) => ({
        id: String(row.id),
        code: row.code,
        name: row.name,
        handedOverAt: row.handedOverAt,
        supportPolicyStatus: row.supportPolicy.status,
        warrantyDurationDays: row.supportPolicy.warrantyDurationDays,
      }));
    },
  };
}
