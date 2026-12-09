import { createApp } from "./app.js";
import { type AppConfig, loadAppConfig } from "./config/app-config.js";
import { ConfigError } from "./config/env.js";
import { createAdminRepository } from "./modules/admin/admin.repository.js";
import { createAuthRepository } from "./modules/auth/auth.repository.js";
import { createProjectRepository } from "./modules/projects/project.repository.js";
import { createReportRepository } from "./modules/reports/report.repository.js";
import { createSlaRepository } from "./modules/sla/sla.repository.js";
import { createSlaBreachRepository } from "./modules/sla/sla-breach.repository.js";
import { createSlaBreachWorker } from "./modules/sla/sla-breach-worker.js";
import { createTicketRepository } from "./modules/tickets/ticket.repository.js";
import { DbConfigError, createPrismaClient } from "./shared/db.js";

// Mặc định chỉ nghe loopback. Môi trường deploy đặt HOST=0.0.0.0 để nhận kết nối từ proxy của nền tảng.
const HOST = process.env.HOST || "127.0.0.1";

function readConfig(): AppConfig | null {
  try {
    return loadAppConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    return null;
  }
}

async function start(config: AppConfig): Promise<void> {
  let prisma;
  try {
    prisma = createPrismaClient(config.databaseUrl, {
      allowPublicKeyRetrieval: config.allowPublicKeyRetrieval,
    });
  } catch (error) {
    if (!(error instanceof DbConfigError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  // Kiểm kết nối trước khi nhận request. Không in lỗi gốc vì có thể chứa chuỗi kết nối.
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    console.error("Không kết nối được database. Kiểm tra DATABASE_URL và container MySQL.");
    await prisma.$disconnect();
    process.exitCode = 1;
    return;
  }

  const app = createApp({
    authConfig: config.auth,
    authRepository: createAuthRepository(prisma),
    slaRepository: createSlaRepository(prisma),
    ticketRepository: createTicketRepository(prisma),
    adminRepository: createAdminRepository(prisma),
    reportRepository: createReportRepository(prisma),
    projectRepository: createProjectRepository(prisma),
  });
  const slaBreachWorker = createSlaBreachWorker(createSlaBreachRepository(prisma));
  const server = app.listen(config.port, HOST, () => {
    console.log(`API đang nghe tại http://${HOST}:${config.port}`);
    slaBreachWorker.start();
  });

  server.on("error", (error) => {
    console.error(`Không khởi động được server: ${error.message}`);
    process.exitCode = 1;
    void prisma.$disconnect();
  });

  const shutdown = () => {
    void slaBreachWorker.stop().finally(() => {
      server.close(() => void prisma.$disconnect());
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

const config = readConfig();

if (config === null) {
  process.exitCode = 1;
} else {
  await start(config);
}
