---
name: be-api-handover
description: Mẫu bàn giao API cho frontend. Dùng khi hoàn tất hoặc thay đổi một endpoint trong server/ và cần báo method, vai trò, request, response, mã lỗi, commit, ca đã chạy; hoặc khi đối chiếu docs/05-api-design.md với handler và test. Không dùng cho việc nội bộ không đổi hợp đồng API.
---

# Bàn giao API cho frontend

Nguồn: AGENTS.md §2 ("Bàn giao API", phối hợp backend/frontend), §4.1 (hợp đồng API), §4.3 (tích hợp), §5 (quyền, projection).
Hợp đồng gốc: docs/05-api-design.md; quyền: docs/02; workflow/SLA: docs/03. Khi lệch, AGENTS.md thắng.

## Trước khi bàn giao
1. Đối chiếu docs/05 với handler, validation và test thực tế. Chỉ báo phần code đã làm và test đã chạy.
2. Nếu docs/05, OpenAPI, handler hoặc mẫu UI lệch nhau: nêu file/mục, caller bị ảnh hưởng,
   phương án đề xuất. Không tự sửa hợp đồng hay tài liệu dùng chung (§2: chủ repo giao nhóm phụ trách).
3. Không bàn giao endpoint chưa có test cho ca được phép và ca bị từ chối.

## Mẫu bàn giao (điền cho từng endpoint)
- Endpoint và method: `/api/v1/...`
- Vai trò được phép; điều kiện ownership/assignee/trạng thái
- Request: body, query, params (kiểu, giới hạn, trường bắt buộc); header xác thực
- Response thành công: mã HTTP, envelope `data` / `pagination`, trường nullable, khác biệt theo vai trò
- Lỗi: mã HTTP + `error.code` + `error.details`
  (VALIDATION_ERROR, AUTH_REQUIRED, INVALID_TOKEN, FORBIDDEN, RATE_LIMITED, STATE_CONFLICT, ALREADY_ASSIGNED… theo docs/05)
- Header đặc biệt (Retry-After, WWW-Authenticate, Cache-Control) nếu có
- Commit (hash) chứa thay đổi; đã push/CI chưa
- Ca đã chạy: tách "mock/unit", "API thật (Supertest/MySQL)", "UI → API → MySQL"

## Quy ước cần giữ (§4.1, §4.3)
- JSON `camelCase`, timestamp ISO 8601 UTC, ID là chuỗi số thập phân dương (không chuyển sang number).
- Chỉ gửi field endpoint chấp nhận. Thời gian chỉ định dạng ở lớp hiển thị.
- Customer: không lộ ghi chú nội bộ, sự kiện chỉ dành cho nhân viên, audit, metadata nội bộ.
  Tài nguyên ngoài phạm vi trả lỗi che sự tồn tại theo docs/05.
- Khi `STATE_CONFLICT` hoặc `ALREADY_ASSIGNED`, frontend tải lại tài nguyên; không tự retry mutation.
- Frontend có thể dựng bằng mock theo hợp đồng, nhưng nghiệm thu tích hợp phải qua API thật.

## Khi cần ghi
Bản bàn giao mặc định trình trong chat. Nếu cần sửa docs/05, OpenAPI hay README, nêu file, mục,
nội dung đề xuất và tác động trong cùng lần xin duyệt; chỉ sửa đúng phần được duyệt.
Sửa hợp đồng dùng chung vẫn do chủ repo giao một phiên phụ trách (AGENTS.md §2).

## Lệnh tham chiếu (chỉ đọc hoặc không ghi DB)
- `git log -1 --format=%H` để lấy commit
- Từ `server/`: `npm test` cho test API dùng `createApp()` (không chạm DB)
- `npm run test:db` chỉ khi đã được duyệt riêng (xem be-db-write-gate)
