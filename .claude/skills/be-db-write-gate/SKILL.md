---
name: be-db-write-gate
description: Cổng kiểm trước khi ghi DB trong backend helpdesk. Dùng khi sắp chạy hoặc đề xuất test:db, seed, prisma migrate deploy, soạn hay áp migration, thao tác SQL ghi, hoặc khởi động container MySQL của dự án. Không dùng cho đọc code, prisma validate, typecheck hay test không chạm DB.
---

# Cổng trước khi ghi DB (backend)

Nguồn quy tắc: AGENTS.md §1 (mặc định chỉ đọc), §2 ("Duyệt riêng trước thao tác nhạy cảm"),
§5 (secret, DB test/dev cô lập, tài khoản quyền tối thiểu), §7 (giao dịch, schema, seed), §8 (kiểm chứng).
Skill này không thay thế AGENTS.md. Khi lệch, AGENTS.md thắng.

## Bước 1. Phân loại
- Chỉ đọc (SELECT, `prisma validate`, đọc schema): không cần cổng này.
- Ghi DB, áp migration, seed, test ghi DB, sinh snapshot/coverage: tiếp tục.
- Soạn migration và áp migration là hai lần duyệt riêng (§2).

## Bước 2. Xác nhận đích trước khi xin duyệt
Ghi rõ trong đề xuất, không suy đoán:
1. Môi trường: `helpdesk_test` hay `helpdesk_dev`; host/cổng (README: 127.0.0.1:3307).
2. Container MySQL: project `helpdesk-sla`, container `helpdesk-sla-mysql-1`, volume `helpdesk-sla_mysql-data`.
   Container không có restart policy: sau khi khởi động lại Docker phải xin duyệt `docker compose start mysql`.
3. Tài khoản: `helpdesk_app` (SELECT/INSERT/UPDATE/DELETE) cho test/seed;
   `helpdesk_migrator` chỉ cho migration. Không dùng chéo.
4. Tác động: bảng nào, số hàng dự kiến, có khóa hàng hay Serializable không.
5. Cách phục hồi: rollback giao dịch, hay xóa dữ liệu giả đã tạo, hay dựng lại volume (chỉ khi được duyệt).

## Bước 3. Dùng helper hiện có, không viết mới
- Test DB: `server/test/db/helpers.ts`: `readTestDbConfig`, `connectTestDatabase`, `inRollback`,
  `createUser`, `seedBase`, `createPendingTicket`, `createAcceptedTicket`, `rejectedByMysql`.
  Bọc ca ghi trong `inRollback` để không để lại dữ liệu.
- Kiểm đích DB: `server/scripts/check-db.ts` (chạy bằng `npm run db:check`).
- Client: `createPrismaClient(url, { allowPublicKeyRetrieval })` trong `server/src/shared/db.ts`.
- Seed: `server/scripts/seed-demo.ts` + `server/scripts/seed/demo-seed.ts`
  (một giao dịch Serializable, chỉ tạo bản ghi còn thiếu, dừng khi xung đột, báo khác biệt).
  `SEED_DEMO_PASSWORD` chỉ dùng khi tạo tài khoản mới.
- Hash mật khẩu: `server/src/shared/password.ts` (`hashPassword`, `verifyPassword`).

## Bước 4. Không bao giờ
- Đọc hay in `.env` thật, mật khẩu, bản băm `$argon2…`, chuỗi kết nối (§5). Che trước khi in.
- Tự sửa migration đã áp dụng hoặc xóa dây chuyền lịch sử (§7).
- Chạy lệnh ghi khi chủ repo chưa duyệt rõ lệnh, thư mục chạy và đích DB.
- Biến mock, test bị skip hay kiểm tra kiểu thành bằng chứng DB đã hoạt động (§8).

## Bước 5. Báo cáo
Tiếng Việt, nêu: đích DB đã xác nhận bằng cách nào, lệnh đã chạy và kết quả, số hàng trước/sau,
phần chưa kiểm chứng. Dừng chờ duyệt bước kế tiếp.

## Khi cần ghi
Gộp trong một lần xin duyệt, không chia nhỏ: thao tác, đường dẫn hoặc đích DB, tài khoản,
tác động, cách phục hồi, và toàn bộ lệnh cần chạy theo thứ tự cùng thư mục chạy.
Chỉ chạy đúng phần được duyệt. Cần lệnh hoặc đích mới thì dừng và xin bổ sung.
Soạn migration và áp migration vẫn là hai lần duyệt riêng (AGENTS.md §2).

## Lệnh tham chiếu (chỉ chạy khi đã được duyệt, từ thư mục `server/` trừ khi ghi khác)
- `npm run db:validate`, `npm run db:generate`, `npm run db:check`
- `npm run test:db`
- `npm run db:seed -- --database=helpdesk_dev --allow-public-key-retrieval`
- Từ thư mục gốc repo: `docker compose up -d --wait mysql`, `docker compose start mysql`
- `CHECKPOINT_DISABLE=1 MIGRATE_TARGET_DATABASE=helpdesk_dev npx --no-install prisma migrate deploy`
- Chạy Vitest từ đường dẫn `D:\` viết hoa trên Windows.
