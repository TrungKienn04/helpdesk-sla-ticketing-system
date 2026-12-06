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

  return {
    async findLoginRecordByEmail(email) {
      const user = await prisma.user.findUnique({
        where: { email },
        select: { ...profileSelect, passwordHash: true },
      });
      return user && { ...user, id: String(user.id) };
    },
    findProfileById,
    async findAccount(userId) {
      const profile = await findProfileById(userId);
      return profile && { id: profile.id, role: profile.role, status: profile.status, authVersion: profile.authVersion };
    },
  };
}
