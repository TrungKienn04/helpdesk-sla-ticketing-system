import { PrismaMariaDb } from "@prisma/adapter-mariadb";

import { PrismaClient } from "../generated/prisma/client.js";

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "localhost"]);

// Host nội bộ của Railway: ít nhất một nhãn DNS hợp lệ trước `railway.internal`, không dấu chấm cuối.
// Không phân biệt hoa thường vì URL không chuẩn hóa host của scheme mysql://.
const RAILWAY_INTERNAL_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+railway\.internal$/i;

function allowsPublicKeyRetrieval(host: string): boolean {
  return LOOPBACK_HOSTS.has(host) || RAILWAY_INTERNAL_HOST.test(host);
}

// Thông báo của lỗi này không chứa URL hay mật khẩu nên in ra được.
export class DbConfigError extends Error {
  override name = "DbConfigError";
}

export interface DbClientOptions {
  // Mặc định tắt. Chỉ được bật khi host là loopback hoặc *.railway.internal.
  allowPublicKeyRetrieval?: boolean;
}

function parseDatabaseUrl(databaseUrl: string) {
  try {
    const url = new URL(databaseUrl);
    return {
      protocol: url.protocol,
      host: url.hostname.replace(/^\[(.*)\]$/, "$1"),
      port: url.port === "" ? 3306 : Number(url.port),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.slice(1)),
      hasExtras: url.search !== "" || url.hash !== "",
    };
  } catch {
    // Bỏ lỗi gốc vì nó có thể chứa nguyên chuỗi kết nối.
    throw new DbConfigError("Chuỗi kết nối database không đọc được.");
  }
}

export function createPrismaClient(databaseUrl: string, options: DbClientOptions = {}): PrismaClient {
  const { protocol, hasExtras, ...connection } = parseDatabaseUrl(databaseUrl);

  if (protocol !== "mysql:") {
    throw new DbConfigError("Chuỗi kết nối phải dùng giao thức mysql://.");
  }
  if (connection.host === "" || connection.user === "" || connection.database === "") {
    throw new DbConfigError("Chuỗi kết nối phải có host, user và tên database.");
  }
  if (hasExtras) {
    throw new DbConfigError("Chuỗi kết nối chưa hỗ trợ tham số bổ sung.");
  }

  const allowPublicKeyRetrieval = options.allowPublicKeyRetrieval === true;
  if (allowPublicKeyRetrieval && !allowsPublicKeyRetrieval(connection.host)) {
    throw new DbConfigError("Chỉ được bật allowPublicKeyRetrieval với host loopback hoặc *.railway.internal.");
  }

  const adapter = new PrismaMariaDb({ ...connection, allowPublicKeyRetrieval });
  return new PrismaClient({ adapter });
}
