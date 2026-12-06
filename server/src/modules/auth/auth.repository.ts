import type { PrismaClient } from "../../generated/prisma/client.js";
import type { FindAccount, Role } from "../../shared/auth/authenticate.js";

export interface LoginRecord {
  id: string;
  fullName: string;
  email: string;
  passwordHash: string;
  role: Role;
  status: "ACTIVE" | "INACTIVE";
  authVersion: number;
}

export type Profile = Omit<LoginRecord, "passwordHash">;

export interface AuthRepository {
  findLoginRecordByEmail(email: string): Promise<LoginRecord | null>;
  findProfileById(userId: string): Promise<Profile | null>;
  // Cùng dạng với findLoginRecordByEmail nhưng tra theo id, để xác minh mật khẩu hiện tại.
  findCredentialsById(userId: string): Promise<LoginRecord | null>;
  // Hai hàm ghi chỉ cập nhật khi tài khoản còn ACTIVE và đúng authVersion đã xác minh.
  // Trả false khi không có dòng nào khớp điều kiện (tài khoản hoặc phiên bản đã đổi).
  // Ghi fullName và tăng authVersion trong cùng một lệnh UPDATE.
  updateFullName(input: { userId: string; authVersion: number; fullName: string }): Promise<boolean>;
  // Ghi hash mới và tăng authVersion trong cùng một lệnh UPDATE.
  changePassword(input: { userId: string; authVersion: number; passwordHash: string }): Promise<boolean>;
  findAccount: FindAccount;
}

const profileSelect = {
  id: true,
  fullName: true,
  email: true,
  role: true,
  status: true,
  authVersion: true,
} as const;

export function createAuthRepository(prisma: Pick<PrismaClient, "user">): AuthRepository {
  const findProfileById = async (userId: string): Promise<Profile | null> => {
    const user = await prisma.user.findUnique({ where: { id: BigInt(userId) }, select: profileSelect });
    return user && { ...user, id: String(user.id) };
  };

  const findCredentialsById = async (userId: string): Promise<LoginRecord | null> => {
    const user = await prisma.user.findUnique({
      where: { id: BigInt(userId) },
      select: { ...profileSelect, passwordHash: true },
    });
    return user && { ...user, id: String(user.id) };
  };

  return {
    async findLoginRecordByEmail(email) {
      const user = await prisma.user.findUnique({
        where: { email },
        select: { ...profileSelect, passwordHash: true },
      });
      return user && { ...user, id: String(user.id) };
    },
    findProfileById,
    findCredentialsById,
    async updateFullName({ userId, authVersion, fullName }) {
      const { count } = await prisma.user.updateMany({
        where: { id: BigInt(userId), status: "ACTIVE", authVersion },
        data: { fullName, authVersion: { increment: 1 } },
      });
      return count === 1;
    },
    async changePassword({ userId, authVersion, passwordHash }) {
      const { count } = await prisma.user.updateMany({
        where: { id: BigInt(userId), status: "ACTIVE", authVersion },
        data: { passwordHash, authVersion: { increment: 1 } },
      });
      return count === 1;
    },
    async findAccount(userId) {
      const profile = await findProfileById(userId);
      return profile && { id: profile.id, role: profile.role, status: profile.status, authVersion: profile.authVersion };
    },
  };
}
