// Kiểm cấu hình đích test và cấu trúc database sau migration. Chỉ đọc.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { connectTestDatabase, readTestDbConfig, type TestDatabase, TestDbConfigError } from "./helpers.js";

const TABLES = [
  "audit_logs",
  "projects",
  "sla_policies",
  "support_policies",
  "ticket_assignment_history",
  "ticket_claim_requests",
  "ticket_events",
  "ticket_intake_reviews",
  "ticket_messages",
  "ticket_sla_cycles",
  "ticket_sla_pauses",
  "tickets",
  "user_notifications",
  "users",
];

const CHECKS = [
  "sla_policies_first_response_target_chk",
  "sla_policies_resolution_target_chk",
  "support_policies_warranty_days_chk",
  "ticket_intake_reviews_decision_pair_chk",
  "ticket_intake_reviews_first_response_target_chk",
  "ticket_intake_reviews_resolution_target_chk",
  "ticket_sla_cycles_cycle_number_chk",
  "ticket_sla_cycles_target_minutes_chk",
  "ticket_sla_pauses_resume_order_chk",
  "tickets_first_response_target_chk",
  "tickets_intake_fields_chk",
  "tickets_intake_refs_chk",
  "tickets_resolution_target_chk",
];

describe("cấu hình đích test", () => {
  const url = (user: string, host: string, database: string) =>
    `mysql://${user}:matkhaugia@${host}:3307/${database}`;
  const valid = url("helpdesk_app", "127.0.0.1", "helpdesk_test");

  it("nhận đích loopback, đúng database và tài khoản", () => {
    expect(readTestDbConfig({ TEST_DATABASE_URL: valid })).toEqual({ url: valid, disposable: false });
    expect(readTestDbConfig({ TEST_DATABASE_URL: valid, TEST_DB_DISPOSABLE: "1" }).disposable).toBe(true);
  });

  it("không dùng DATABASE_URL thay cho TEST_DATABASE_URL", () => {
    expect(() => readTestDbConfig({ DATABASE_URL: valid })).toThrow(TestDbConfigError);
  });

  it.each([
    ["host ngoài loopback", url("helpdesk_app", "db.example.test", "helpdesk_test")],
    ["địa chỉ LAN", url("helpdesk_app", "192.168.1.10", "helpdesk_test")],
    ["database dev", url("helpdesk_app", "127.0.0.1", "helpdesk_dev")],
    ["tài khoản migrator", url("helpdesk_migrator", "127.0.0.1", "helpdesk_test")],
    ["tài khoản root", url("root", "127.0.0.1", "helpdesk_test")],
    ["giao thức khác", valid.replace("mysql:", "mariadb:")],
    ["tham số bổ sung", `${valid}?ssl=false`],
    ["chuỗi không đọc được", "khong-phai-url-matkhaugia"],
  ])("từ chối %s và không in chuỗi kết nối", (_label, value) => {
    let caught: unknown;
    try {
      readTestDbConfig({ TEST_DATABASE_URL: value });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TestDbConfigError);
    expect(String(caught)).not.toContain("matkhaugia");
  });

  it("từ chối giá trị lạ của TEST_DB_DISPOSABLE", () => {
    expect(() => readTestDbConfig({ TEST_DATABASE_URL: valid, TEST_DB_DISPOSABLE: "true" })).toThrow(
      TestDbConfigError,
    );
  });
});

describe("cấu trúc database sau migration", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await connectTestDatabase();
  });

  afterAll(async () => {
    await db?.client.$disconnect();
  });

  it("hai migration đã áp xong theo đúng thứ tự", async () => {
    const rows = await db.client.$queryRaw<{ name: string; finished: bigint; rolledBack: bigint }[]>`
      SELECT CAST(migration_name AS CHAR) AS name,
             (finished_at IS NOT NULL) AS finished,
             (rolled_back_at IS NOT NULL) AS rolledBack
      FROM _prisma_migrations
      ORDER BY migration_name
    `;
    expect(rows.map((row) => [row.name, Number(row.finished), Number(row.rolledBack)])).toEqual([
      ["20261205163645_init", 1, 0],
      ["20261206121302_add_user_auth_version", 1, 0],
    ]);
  });

  it("users.auth_version là INT UNSIGNED NOT NULL DEFAULT 0", async () => {
    const rows = await db.client.$queryRaw<{ type: string; nullable: string; def: string | null }[]>`
      SELECT CAST(COLUMN_TYPE AS CHAR) AS type,
             CAST(IS_NULLABLE AS CHAR) AS nullable,
             CAST(COLUMN_DEFAULT AS CHAR) AS def
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'auth_version'
    `;
    expect(rows).toEqual([{ type: "int unsigned", nullable: "NO", def: "0" }]);
  });

  it("có đúng 14 bảng, đều dùng utf8mb4_0900_ai_ci", async () => {
    const rows = await db.client.$queryRaw<{ name: string; collation: string }[]>`
      SELECT CAST(TABLE_NAME AS CHAR) AS name, CAST(TABLE_COLLATION AS CHAR) AS collation
      FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> '_prisma_migrations'
    `;
    expect(rows.map((row) => row.name).sort()).toEqual(TABLES);
    expect(new Set(rows.map((row) => row.collation))).toEqual(new Set(["utf8mb4_0900_ai_ci"]));
  });

  it("mọi cột chuỗi dùng utf8mb4_0900_ai_ci", async () => {
    const rows = await db.client.$queryRaw<{ collation: string }[]>`
      SELECT DISTINCT CAST(COLLATION_NAME AS CHAR) AS collation
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> '_prisma_migrations' AND COLLATION_NAME IS NOT NULL
    `;
    expect(rows.map((row) => row.collation)).toEqual(["utf8mb4_0900_ai_ci"]);
  });

  it("đúng ba marker là cột generated dạng virtual", async () => {
    const rows = await db.client.$queryRaw<{ name: string }[]>`
      SELECT CAST(CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS CHAR) AS name
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND EXTRA LIKE '%VIRTUAL GENERATED%'
    `;
    expect(rows.map((row) => row.name).sort()).toEqual([
      "sla_policies.active_marker",
      "ticket_claim_requests.pending_marker",
      "ticket_sla_pauses.open_marker",
    ]);
  });

  it("ba unique có điều kiện đúng cột và đúng thứ tự", async () => {
    const rows = await db.client.$queryRaw<{ name: string; columnList: string }[]>`
      SELECT CAST(INDEX_NAME AS CHAR) AS name,
             CAST(GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS CHAR) AS columnList
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND NON_UNIQUE = 0 AND INDEX_NAME LIKE '%marker_key'
      GROUP BY INDEX_NAME
    `;
    expect(Object.fromEntries(rows.map((row) => [row.name, row.columnList]))).toEqual({
      sla_policies_priority_active_marker_key: "priority,active_marker",
      ticket_claim_requests_ticket_id_agent_id_pending_marker_key: "ticket_id,agent_id,pending_marker",
      ticket_sla_pauses_sla_cycle_id_open_marker_key: "sla_cycle_id,open_marker",
    });
  });

  it("đủ 13 CHECK và đều được thực thi", async () => {
    const rows = await db.client.$queryRaw<{ name: string; enforced: string }[]>`
      SELECT CAST(CONSTRAINT_NAME AS CHAR) AS name, CAST(ENFORCED AS CHAR) AS enforced
      FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'CHECK'
    `;
    expect(rows.map((row) => row.name).sort()).toEqual(CHECKS);
    expect(new Set(rows.map((row) => row.enforced))).toEqual(new Set(["YES"]));
  });

  it("đủ 31 khóa ngoại, đều RESTRICT khi xóa và cập nhật", async () => {
    const rows = await db.client.$queryRaw<{ deleteRule: string; updateRule: string }[]>`
      SELECT CAST(DELETE_RULE AS CHAR) AS deleteRule, CAST(UPDATE_RULE AS CHAR) AS updateRule
      FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE()
    `;
    expect(rows).toHaveLength(31);
    expect(new Set(rows.map((row) => `${row.deleteRule}/${row.updateRule}`))).toEqual(new Set(["RESTRICT/RESTRICT"]));
  });

  it("tài khoản app chỉ có quyền đọc, ghi dữ liệu", async () => {
    const rows = await db.client.$queryRawUnsafe<Record<string, unknown>[]>("SHOW GRANTS");
    const grants = rows.map((row) => String(Object.values(row)[0]));
    expect(grants.length).toBeGreaterThan(1);
    for (const grant of grants) {
      expect(grant).toMatch(
        /^GRANT (USAGE ON \*\.\*|SELECT, INSERT, UPDATE, DELETE ON `helpdesk\\?_(dev|test|demo)`\.\*) TO /,
      );
      expect(grant).not.toContain("WITH GRANT OPTION");
    }
  });
});
