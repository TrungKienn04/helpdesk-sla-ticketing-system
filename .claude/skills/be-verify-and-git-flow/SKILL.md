---
name: be-verify-and-git-flow
description: Quy trình kiểm chứng và Git cho phiên backend. Dùng khi hoàn tất một nhóm thay đổi trong server/ và cần chạy typecheck, build hoặc test, đọc baseline git, soạn commit message, stage, commit, push hoặc theo dõi CI trên SHA. Không dùng cho khảo sát code thông thường hay khi chưa có thay đổi nào cần kiểm.
---

# Kiểm chứng và quy trình Git (backend)

Nguồn: AGENTS.md §1 (tác giả, commit), §2 (quy trình 5 bước, Git cần duyệt), §8 (kiểm chứng và bàn giao).
Khi lệch, AGENTS.md thắng.

## A. Khảo sát baseline (chỉ đọc)
- `git status --short --branch`, `git diff --name-only`, `git diff --cached --name-only`.
- Xem cả file untracked và diff liên quan. Xác định entry point, caller, test hiện có.
- Ghi lại thay đổi local của người khác. Không stage, không sửa, không khôi phục chúng.

## B. Kiểm sau khi sửa (từ `server/`)
Chỉ chạy script có thật trong `server/package.json`:
- `npm run typecheck`, `npm run build`, `npm test` (vitest run, không chạm DB).
- `npm run test:db` ghi vào MySQL thật nên phải qua be-db-write-gate và được duyệt riêng.
Báo tách ba mức: ca chỉ kiểm bằng mock/unit, ca kiểm qua API, ca chạy trọn từ UI.
Không coi typecheck, test bị skip hay mock là bằng chứng API/DB.

## C. Stage và commit theo nhóm (xin duyệt, chưa tự làm)
Trình stage và commit của từng nhóm trong một lần xin duyệt:
1. Danh sách file chính xác của nhóm, các lệnh `git add` theo từng đường dẫn, toàn bộ commit message
   (kể cả trailer nếu có), nhánh và HEAD hiện tại.
2. Không thêm Co-Authored-By hay tên/email agent. Dùng author đã cấu hình trong Git, không đổi.
3. Trước khi stage: xác nhận nhánh, HEAD, index ban đầu rỗng.
4. Sau khi stage: danh sách staged khớp từng đường dẫn; `git diff --cached --check` đạt.
5. Giữ ngoài commit mọi thay đổi local của người khác và mọi file `.env` thật.
6. Sau commit: báo hash và `git status`, rồi dừng trước push.

## D. Push và CI (duyệt riêng, sau khi báo hash)
- Push, tạo PR, đổi nhánh, merge/rebase, stash, reset, clean: không tự làm, chỉ làm khi được duyệt rõ.
- Workflow `.github/workflows` chạy khi push lên `feat/mvp-demo` và PR vào `main`. PR vào `feat/mvp-demo` chưa được phủ.
- Theo dõi đúng SHA vừa push. Hai job: "Server typecheck, build and test" và
  "Server migration and database tests". Khi CI đỏ, báo trước khi sửa.
- CI không đọc được log hay số test nếu chưa xác thực: ghi rõ phần chưa kiểm chứng.

## E. Bàn giao
Tiếng Việt, ngắn: kết quả, file, lệnh thực sự chạy và kết quả, mục chưa kiểm chứng, quyết định tiếp theo.
Không tuyên bố MVP hoàn tất khi chưa chạy kịch bản nghiệm thu (§8).

## Khi cần ghi
Stage, commit và push là các thao tác Git cần duyệt. Trình trong một lần: danh sách file chính xác,
toàn bộ commit message (kể cả trailer), nhánh, HEAD hiện tại và các lệnh git theo thứ tự.
Phần stage/commit dừng sau khi báo hash; push xin duyệt riêng. Chỉ làm đúng phần được duyệt;
phần không nêu thì dừng. Không thêm trailer hay đổi tác giả (AGENTS.md §1).

## Lệnh tham chiếu
- Chỉ đọc: `git status --short --branch`, `git diff --name-only`, `git diff --cached --name-only`,
  `git diff --check`, `git diff --cached --check`, `git log -1 --format=%H`
- Từ `server/`: `npm run typecheck`, `npm run build`, `npm test`
- Cần duyệt riêng: `npm run test:db`; mọi lệnh `git add`, `git commit`, `git push`
