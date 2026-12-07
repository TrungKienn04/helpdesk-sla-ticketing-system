import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock adapter và Prisma Client để kiểm cấu hình mà không kết nối database.
const mocks = vi.hoisted(() => ({ adapterConfigs: [] as Record<string, unknown>[] }));

vi.mock("@prisma/adapter-mariadb", () => ({
  PrismaMariaDb: class {
    constructor(config: Record<string, unknown>) {
      mocks.adapterConfigs.push(config);
    }
  },
}));
vi.mock("../../src/generated/prisma/client.js", () => ({
  PrismaClient: class {
    constructor(readonly options: unknown) {}
  },
}));

const { createPrismaClient, DbConfigError } = await import("../../src/shared/db.js");

const SECRET = "bi-mat-gia";
const url = (host: string, suffix = "") => `mysql://helpdesk_app:${SECRET}@${host}:3306/railway${suffix}`;

function rejection(databaseUrl: string, allow: boolean): string {
  try {
    createPrismaClient(databaseUrl, { allowPublicKeyRetrieval: allow });
  } catch (error) {
    expect(error).toBeInstanceOf(DbConfigError);
    const message = (error as Error).message;
    expect(message).not.toContain(SECRET);
    return message;
  }
  throw new Error("Cấu hình lẽ ra phải bị từ chối.");
}

beforeEach(() => {
  mocks.adapterConfigs.length = 0;
});

describe("createPrismaClient: allowPublicKeyRetrieval", () => {
  it("mặc định tắt, kể cả khi host là loopback, Railway hoặc công khai", () => {
    for (const host of ["127.0.0.1", "mysql.railway.internal", "db.example.test"]) {
      createPrismaClient(url(host));
      createPrismaClient(url(host), {});
      createPrismaClient(url(host), { allowPublicKeyRetrieval: false });
    }
    expect(mocks.adapterConfigs).toHaveLength(9);
    expect(mocks.adapterConfigs.every((config) => config.allowPublicKeyRetrieval === false)).toBe(true);
  });

  it.each(["127.0.0.1", "[::1]", "localhost", "mysql.railway.internal", "a-b.c.railway.internal", "MySQL.Railway.Internal"])(
    "nhận host %s khi bật cờ và truyền cờ xuống adapter",
    (host) => {
      createPrismaClient(url(host), { allowPublicKeyRetrieval: true });
      expect(mocks.adapterConfigs).toHaveLength(1);
      expect(mocks.adapterConfigs[0]).toMatchObject({ allowPublicKeyRetrieval: true, user: "helpdesk_app", database: "railway" });
    },
  );

  it.each([
    ["host công khai", "db.example.test"],
    ["IP riêng", "10.0.0.5"],
    ["chỉ có railway.internal", "railway.internal"],
    ["thiếu nhãn", ".railway.internal"],
    ["dính liền hậu tố", "evilrailway.internal"],
    ["hậu tố giả", "mysql.railway.internal.evil.example"],
    ["dấu chấm cuối", "mysql.railway.internal."],
    ["gạch dưới", "my_sql.railway.internal"],
    ["nhãn bắt đầu bằng gạch ngang", "-x.railway.internal"],
    ["nhãn kết thúc bằng gạch ngang", "x-.railway.internal"],
    ["mã hóa phần trăm", "mysql%2eRailway.internal"],
    ["tên miền khác", "mysql.railway.app"],
  ])("từ chối %s khi bật cờ", (_name, host) => {
    expect(rejection(url(host), true)).toBe(
      "Chỉ được bật allowPublicKeyRetrieval với host loopback hoặc *.railway.internal.",
    );
    expect(mocks.adapterConfigs).toHaveLength(0);
  });

  it("không bị đánh lừa bởi userinfo chứa hậu tố Railway", () => {
    const tricked = `mysql://mysql.railway.internal:${SECRET}@db.example.test:3306/railway`;
    rejection(tricked, true);
    expect(mocks.adapterConfigs).toHaveLength(0);
  });

  it("host công khai vẫn được tạo client khi cờ tắt", () => {
    createPrismaClient(url("db.example.test"));
    expect(mocks.adapterConfigs).toHaveLength(1);
  });

  it.each([["query", "?sslmode=none"], ["fragment", "#x"]])(
    "vẫn từ chối %s ở host Railway khi bật cờ",
    (_name, suffix) => {
      expect(rejection(url("mysql.railway.internal", suffix), true)).toBe("Chuỗi kết nối chưa hỗ trợ tham số bổ sung.");
      expect(mocks.adapterConfigs).toHaveLength(0);
    },
  );

  it("vẫn từ chối giao thức khác và thiếu thành phần bắt buộc", () => {
    rejection(`postgres://u:${SECRET}@mysql.railway.internal:3306/railway`, true);
    rejection(`mysql://:${SECRET}@mysql.railway.internal:3306/railway`, true);
    rejection(`mysql://u:${SECRET}@mysql.railway.internal:3306`, true);
    expect(mocks.adapterConfigs).toHaveLength(0);
  });
});
