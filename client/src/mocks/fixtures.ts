import type { Role, User } from "../api/types";

// Dữ liệu giả chỉ cho test. Token là chuỗi opaque, không phải JWT thật.
export const PASSWORD = "correct-password-1";

export const USERS: Record<Role, User> = {
  CUSTOMER: { id: "11", fullName: "Khách hàng demo A", email: "customer@example.test", role: "CUSTOMER" },
  AGENT: { id: "12", fullName: "Agent demo A", email: "agent@example.test", role: "AGENT" },
  ADMIN: { id: "13", fullName: "Quản trị viên demo", email: "admin@example.test", role: "ADMIN" },
};

export const tokenFor = (role: Role, n = 1): string => `token-${role.toLowerCase()}-${n}`;

export function userForToken(authorization: string | null): User | undefined {
  const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1];
  return (Object.keys(USERS) as Role[]).map((role) => USERS[role]).find((user) => token?.startsWith(`token-${user.role.toLowerCase()}-`));
}
