# 05 — Thiết kế REST API

Hợp đồng dự kiến cho MVP một workspace. Tài liệu này quy định đường dẫn, dữ liệu trao đổi và lỗi. Phạm vi, quyền, quy trình và mô hình dữ liệu được quy định tại [01 — Phạm vi](01-project-scope.md), [02 — Phân quyền](02-roles-and-permissions.md), [03 — Quy trình và SLA](03-workflow-and-sla.md) và [04 — Mô hình dữ liệu](04-data-model.md).

Xem [kiểu dữ liệu dùng chung](#10-kiểu-dữ-liệu-dùng-chung-cho-frontend), [tham chiếu từng endpoint](#11-tham-chiếu-request-và-response-theo-endpoint) và [ví dụ response](#12-ví-dụ-response-theo-luồng-demo).

## 1. Quy ước chung

- Tiền tố API là `/api/v1`. Các đường dẫn bên dưới được viết tương đối so với tiền tố này.
- API nhận và trả JSON. Tên trường JSON dùng `camelCase`. Tên cột trong MySQL giữ theo file 04.
- ID dùng chuỗi số thập phân dương trong URL và JSON, ví dụ `"104"`. Backend kiểm tra phạm vi `BIGINT UNSIGNED` rồi mới chuyển kiểu. Frontend giữ ID dưới dạng chuỗi.
- Thời điểm trả về theo ISO 8601 UTC, ví dụ `2026-12-01T08:00:00.000Z`. Backend xác định các thời điểm nghiệp vụ từ đồng hồ server. Client chỉ gửi thời điểm hoàn thành và bàn giao trong API quản trị hồ sơ dự án.
- Zod kiểm tra body, params và query theo danh sách trường cho phép. Body có trường ngoài hợp đồng bị từ chối. Các thao tác không cần body có thể gửi body trống hoặc `{}`.
- Giới hạn API dự kiến cho MVP là 32 KiB mỗi body JSON, tiêu đề tối đa 200 ký tự, mã dự án tối đa 64 ký tự, mô tả, tin nhắn và lý do tối đa 4.000 ký tự. Các trường nội dung bắt buộc phải còn nội dung sau khi bỏ khoảng trắng đầu cuối.
- Thành công trả `200`, hoặc `201` khi tạo tài nguyên mới. Tạo ticket trả `Location: /api/v1/tickets/{ticketId}`. Phản hồi chỉ được gửi sau khi thao tác ghi đã commit.
- Phản hồi thành công có dạng `{ "data": ... }`. Danh sách trả `{ "data": [...], "pagination": { "page": 1, "pageSize": 20, "total": 42 } }`. Số trang bắt đầu từ 1, mặc định 20 mục, tối đa 100. Bộ lọc theo quyền được áp dụng trước khi truy vấn và đếm tổng.

## 2. Xác thực và quyền truy cập

| Endpoint           | Ai được gọi | Đầu vào và kết quả                                                                                                                                                                  |
| ------------------ | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`      | Công khai   | `200` với `data.status = "ok"` khi API hoạt động.                                                                                                                                   |
| `POST /auth/login` | Công khai   | `{ email, password }` → `200` với `data: { accessToken, tokenType, expiresIn, user }`. `tokenType` là `Bearer`, `expiresIn` tính bằng giây. `user` gồm `id, fullName, email, role`. |
| `GET /auth/me`     | Đã xác thực | `200` với thông tin tài khoản hiện tại, cùng cấu trúc `user` của đăng nhập.                                                                                                         |
| `PATCH /auth/me` | Đã xác thực | `{ fullName }` → `200` với `Success<User>` đã cập nhật. |
| `POST /auth/change-password` | Đã xác thực | `{ currentPassword, newPassword }` → `200` với `data: { reauthenticationRequired: true }`. |

- Client gửi `Authorization: Bearer <accessToken>` trên mọi endpoint cần xác thực. Backend kiểm tra chữ ký, thuật toán được cấu hình, thời hạn, issuer và audience. Danh tính lấy từ `sub` đã xác minh. Vai trò và trạng thái hoạt động được đọc từ tài khoản hiện tại.
- Login dùng bản băm mật khẩu và giới hạn số lần thử. Email sai, mật khẩu sai hoặc tài khoản không hoạt động trả cùng lỗi `INVALID_CREDENTIALS`. Kết quả đăng nhập và dữ liệu theo tài khoản dùng `Cache-Control: no-store`.
- MVP dùng access token có thời hạn. Khi token hết hạn, người dùng đăng nhập lại. Key ký JWT chỉ ở backend.
- Cấp tài khoản qua `POST /admin/users` là thao tác của Admin. MVP không có API tự đăng ký công khai. Demo dùng tài khoản seed trong lúc API quản trị tài khoản chưa triển khai.
- Đăng xuất là thao tác phía client. Xóa access token và dữ liệu theo tài khoản, bỏ qua response đến muộn thuộc phiên cũ rồi chuyển về đăng nhập. MVP không có endpoint logout hay ghi thay đổi phiên xuống DB khi đăng xuất. Token đã cấp vẫn được kiểm theo thời hạn, trạng thái tài khoản và `authVersion`.
- Customer, Agent và Admin đang hoạt động có thể gọi hai endpoint tự phục vụ của Account settings. Server lấy tài khoản đích từ `sub`, chỉ chấp nhận đúng các trường body được liệt kê. Email, vai trò và trạng thái chỉ đọc qua nhóm endpoint này. Áp dụng `Cache-Control: no-store` cho phản hồi liên quan tài khoản.
- Access token có claim số nguyên không âm `authVersion`. Sau khi xác minh JWT, backend đối chiếu claim với `users.auth_version` của tài khoản hiện tại. Claim thiếu, sai kiểu hoặc không khớp trả `401 INVALID_TOKEN`. Theo hợp đồng cập nhật, đổi tên hiển thị ghi `fullName` và tăng phiên bản trong một lần cập nhật có điều kiện trên tài khoản đang hoạt động và phiên bản đã xác minh. Sau thành công, token cũ mất hiệu lực. Client xóa phiên và dữ liệu theo tài khoản rồi chuyển về đăng nhập.
- Đổi mật khẩu dùng mật khẩu hiện tại để xác nhận và cùng chính sách mật khẩu mới với tạo tài khoản. Cập nhật bản băm và tăng phiên bản trong một lần ghi có điều kiện theo docs/04 §4.1. Khi thành công mọi token phiên bản cũ mất hiệu lực. Frontend xóa phiên và dữ liệu theo tài khoản, rồi chuyển về đăng nhập. API không phát token mới trong phản hồi đổi mật khẩu. Giới hạn số lần thử và không ghi mật khẩu hoặc bản băm vào log hay dữ liệu trả về.
- Customer chỉ đọc ticket mình gửi, phản hồi công khai, sự kiện được phép và thông báo gửi cho mình. Agent đọc không đồng nghĩa có quyền xử lý. Admin có quyền quản trị trong phạm vi workflow.
- Để áp dụng quyền đọc Agent cho demo, danh sách và chi tiết ticket bao gồm ticket được giao cho chính Agent và ticket `ACCEPTED/OPEN` chưa có người phụ trách để đăng ký nhận. Trước khi có phân công, Agent chỉ thấy dữ liệu cần để chọn việc, gồm tiêu đề, mô tả, Priority và trạng thái xử lý. Nội dung trao đổi và lịch sử của ticket chưa giao chỉ dành cho Customer sở hữu và Admin. Admin xem toàn bộ hàng đợi xét duyệt.
- Backend kiểm tra quyền trên tài nguyên cha trước khi trả tin nhắn, sự kiện hoặc yêu cầu đăng ký. Claim phải thuộc đúng ticket trong URL. Customer ngoài phạm vi ticket và người dùng ngoài phạm vi thông báo nhận cùng `404` như tài nguyên không tồn tại. Ticket không tồn tại hoặc ngoài phạm vi đọc của người gọi trả `404`, cho cả đọc và thao tác. Thấy được ticket nhưng thiếu quyền thao tác trả `403`. Sai vai trò của endpoint bị chặn `403` trước khi tra tài nguyên.
- Trả dữ liệu theo danh sách trường công khai cho từng vai trò. API Customer loại bỏ ghi chú `INTERNAL`, sự kiện `STAFF_ONLY`, dữ liệu kiểm toán và metadata nội bộ. Nội dung sự kiện trả qua projection do server xác định, kể cả khi sự kiện được phép hiển thị.

## 3. Hợp đồng lỗi

Ví dụ trả lỗi khi mã dự án không có trong phạm vi của Customer đã đăng nhập:

```json
{
  "error": {
    "code": "PROJECT_CODE_INVALID",
    "message": "Mã dự án không hợp lệ.",
    "requestId": "req-demo-001"
  }
}
```

| HTTP  | Mã lỗi                                                                            | Khi dùng                                                                                                               |
| ----- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `400` | `INVALID_REQUEST`                                                                 | JSON sai cú pháp hoặc params/query sai định dạng.                                                                      |
| `401` | `AUTH_REQUIRED`, `INVALID_TOKEN`, `INVALID_CREDENTIALS`                           | Thiếu hoặc sai token, tài khoản không còn hiệu lực, hoặc đăng nhập thất bại.                                           |
| `403` | `FORBIDDEN`                                                                       | Tài khoản thiếu vai trò hoặc quyền thực hiện thao tác trên tài nguyên được phép xem.                                   |
| `404` | `NOT_FOUND`                                                                       | Tài nguyên không tồn tại hoặc nằm ngoài phạm vi được phép tiết lộ.                                                     |
| `404` | `PROJECT_CODE_INVALID`                                                            | Cùng một phản hồi cho mã dự án không tồn tại và mã thuộc Customer khác.                                                |
| `409` | `STATE_CONFLICT`, `ALREADY_ASSIGNED`, `CLAIM_ALREADY_PENDING`, `DUPLICATE_VALUE`  | Sai trạng thái hiện tại, thao tác cạnh tranh thua, đăng ký đang chờ đã tồn tại hoặc giá trị duy nhất bị trùng.         |
| `413` | `PAYLOAD_TOO_LARGE`                                                               | Body vượt giới hạn.                                                                                                    |
| `422` | `VALIDATION_ERROR`, `PROJECT_NOT_ELIGIBLE`, `SLA_OPTION_INVALID`, `INVALID_AGENT` | Body hợp lệ về cú pháp nhưng dữ liệu không đạt quy tắc. `PROJECT_NOT_ELIGIBLE` chỉ dùng khi dự án thuộc đúng Customer. |
| `429` | `RATE_LIMITED`                                                                    | Vượt giới hạn yêu cầu, gồm giới hạn thử đăng nhập.                                                                     |
| `500` | `INTERNAL_ERROR`                                                                  | Lỗi bất ngờ. Chi tiết kỹ thuật chỉ ghi trong log phù hợp quyền.                                                        |

`PROJECT_NOT_ELIGIBLE` có thông báo “Dự án này hiện không đủ điều kiện hỗ trợ.” Với lỗi validation, có thể trả thêm `error.details` gồm danh sách `{ field, message }`. Trường hợp `401` trên endpoint Bearer trả header `WWW-Authenticate: Bearer`. Server tạo request ID để đối chiếu lỗi và log, không trả stack trace, truy vấn SQL hay thông tin xác thực. Quy ước HTTP tham chiếu [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html#name-client-error-4xx).

## 4. Customer tạo và theo dõi ticket

| Endpoint                         | Ai được gọi                                | Đầu vào và kết quả                                                                                                                                                                                                                                                                                     |
| -------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /sla-options?priority=HIGH` | Customer, Admin                            | `200` với `priority`, `defaults` và hai danh sách `options.firstResponseMinutes`, `options.resolutionMinutes`. Mỗi mục trong danh sách gồm `adjustmentPercent` và `targetMinutes`.                                                                                                                     |
| `GET /projects/eligible-for-ticket` | Customer                                | Không có query. `200` với danh sách `{ id, code, name }` các dự án của chính Customer đang đủ điều kiện tạo ticket, dùng để chọn `projectCode`. `POST /tickets` vẫn kiểm lại quyền sở hữu và điều kiện. |
| `POST /tickets`                  | Customer                                   | Body theo mẫu dưới đây. `201` với ticket ở `PENDING_REVIEW` và thông tin đề xuất đã lưu.                                                                                                                                                                                                               |
| `GET /tickets`                   | Customer, Agent, Admin                     | `200` với danh sách đã lọc theo quyền. Hỗ trợ `page`, `pageSize`, `q` tìm theo tiêu đề, `intakeStatus`, `processingStatus`, `priority` đã xác nhận và `sort`. Giá trị sort hợp lệ là `createdAt:desc`, `createdAt:asc`, `updatedAt:desc`, `updatedAt:asc`. Mặc định mới tạo trước, dùng ID để phá hòa. |
| `GET /tickets/{ticketId}`        | Customer sở hữu, Agent có quyền xem, Admin | `200` với chi tiết ticket và các phần được phép xem.                                                                                                                                                                                                                                                   |

```json
{
  "projectCode": "PRJ-DEMO-001",
  "subject": "Không xuất được báo cáo",
  "description": "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
  "priority": "HIGH",
  "firstResponseTargetMinutes": 54,
  "resolutionTargetMinutes": 480
}
```

- Backend trả 41 mức theo thứ tự từ `−20%` đến `+20%` với bước `1%` riêng cho mỗi mốc, trong đó `0%` là mặc định. Giá trị được làm tròn nửa lên đến phút nguyên, tối thiểu 1: `max(1, floor((base × (100 + p) + 50) / 100))`. Trong đó `base` là số phút mặc định, `p` là phần trăm điều chỉnh. Ví dụ 15 phút giảm 10% thành 14 phút và 60 phút tăng 13% thành 68 phút. Giữ đủ 41 mục trong mỗi danh sách dù một số mức cho cùng `targetMinutes` sau làm tròn.
- Body tạo ticket tiếp tục nhận hai số phút nguyên. Trong giao dịch tạo ticket, backend kiểm tra từng số phút theo tập lựa chọn hiện hành của đúng mốc. Nếu thiếu cấu hình hoạt động hoặc thay đổi cấu hình khiến số phút đề xuất hết hợp lệ, trả `422 SLA_OPTION_INVALID` và không tạo ticket. Giao diện giữ nội dung đã nhập, tải lại lựa chọn và để Customer xác nhận lại.
- Tạo ticket tra theo `projects.code` và `projects.customer_id` của Customer đã xác thực. Dự án phải đã bàn giao, có chính sách hỗ trợ đang hoạt động và còn hạn nếu chính sách quy định số ngày bảo hành tính từ lúc bàn giao. Sau khi kiểm tra mới lưu `projects.id` vào `tickets.project_id`. Admin đánh giá nội dung sự cố ở bước xét duyệt.
- Ticket mới, bản ghi đề xuất `ticket_intake_reviews` và sự kiện `TICKET_CREATED` được ghi trong cùng giao dịch. `intakeStatus` là `PENDING_REVIEW`. `processingStatus`, `priority` chính thức, `assignedAgentId`, `acceptedAt` và hai mốc chính thức chưa có giá trị. Chưa tạo chu kỳ SLA.
- Phần chung của ticket gồm `id, subject, intakeStatus, processingStatus, priority, createdAt, updatedAt`. Phần chi tiết theo quyền có thể gồm `description`, thông tin dự án được công bố, `acceptedAt`, `review` và `sla`. `review` gồm Priority và số phút đề xuất, giá trị chính thức, thời điểm quyết định, lý do điều chỉnh hoặc từ chối. Admin có thêm thông tin người xét duyệt và người phụ trách dành cho vận hành.
- `sla` là danh sách các chu kỳ được phép xem. Mỗi chu kỳ trả `type, status, targetMinutes, startedAt, dueAt, completedAt, breachedAt`. Chu kỳ Resolution đang chờ có thể trả thêm `pausedAt` từ khoảng tạm dừng đang mở. `GET` không ghi dữ liệu và tính `status` hiệu lực tại thời điểm đọc: chu kỳ `ACTIVE` chưa hoàn tất đã quá `dueAt` được trả là `BREACHED` dù `breachedAt` vẫn `null` cho đến khi hệ thống ghi nhận vi phạm. Frontend dựa vào `status` để hiển thị và không giả định `BREACHED` luôn đi kèm `breachedAt`. Chu kỳ `PAUSED` không bị tính quá hạn. Khi chưa được chấp nhận, danh sách SLA rỗng. Ticket `CLOSED` vẫn xem được theo quyền.

## 5. Admin xét duyệt và phân công ban đầu

| Endpoint                                                    | Ai được gọi          | Đầu vào và kết quả                                                                                                                                                  |
| ----------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /tickets/{ticketId}/accept`                           | Admin                | `{ priority, slaDecision, adjustmentReason? }` → `200` với ticket `ACCEPTED/OPEN`, giá trị chính thức và hai chu kỳ SLA.                                            |
| `POST /tickets/{ticketId}/reject`                           | Admin                | `{ rejectionReason }` → `200` với ticket `REJECTED` và lý do.                                                                                                       |
| `POST /tickets/{ticketId}/claim-requests`                   | Agent đang hoạt động | Body trống → `201` với yêu cầu `PENDING`.                                                                                                                           |
| `GET /me/claim-requests`                                    | Agent                | `200` với danh sách yêu cầu của Agent hiện tại, lọc tùy chọn theo `status` và `ticketId`. Vẫn xem được quyết định với yêu cầu cũ mà không mở rộng quyền đọc ticket. |
| `GET /tickets/{ticketId}/claim-requests`                    | Admin                | `200` với danh sách yêu cầu trên ticket.                                                                                                                            |
| `POST /tickets/{ticketId}/claim-requests/{claimId}/approve` | Admin                | Body trống → `200` với `{ claim, assignment }`: yêu cầu `APPROVED` và phân công.                                                                                    |
| `POST /tickets/{ticketId}/claim-requests/{claimId}/reject`  | Admin                | `{ decisionReason }` bắt buộc → `200` với yêu cầu `REJECTED`.                                                                                                               |
| `POST /tickets/{ticketId}/assignment`                       | Admin                | `{ agentId, reason? }` → `201` với thông tin phân công ban đầu.                                                                                                     |

- **Chấp nhận.** Chỉ từ `PENDING_REVIEW`. Admin chọn `PROPOSED` hoặc `DEFAULT` cho `slaDecision`. Trong giao dịch, backend đọc cấu hình hoạt động của Priority cuối. Với `PROPOSED`, giữ đề xuất khi Priority không đổi và cả hai số phút vẫn thuộc tập lựa chọn hiện hành tương ứng. Nếu chọn `DEFAULT`, đổi Priority hoặc đề xuất hết hợp lệ, dùng cặp mặc định của Priority cuối. Nếu giá trị cuối khác đề xuất, yêu cầu `adjustmentReason`. Thiếu lý do hoặc thiếu cấu hình hoạt động trả `422 VALIDATION_ERROR`, giữ `PENDING_REVIEW` và không tạo SLA. API trả giá trị thực tế đã áp dụng để giao diện hiển thị đúng.
- Cùng giao dịch chấp nhận, lưu Priority và thời lượng chính thức, `acceptedAt`, trạng thái `ACCEPTED/OPEN`, quyết định, sự kiện và thông báo cho Customer. Tạo hai chu kỳ `FIRST_RESPONSE` và `RESOLUTION` với cùng thời điểm bắt đầu. Hai SLA chạy từ lúc chấp nhận, kể cả khi chưa phân công.
- **Từ chối.** Chỉ từ `PENDING_REVIEW`. Lưu lý do, người duyệt, thời điểm, sự kiện và thông báo Customer cùng giao dịch. Ticket vẫn truy cập được theo quyền, giữ `processingStatus = null` và không tạo chu kỳ SLA.
- **Đăng ký và phân công.** Chỉ ticket `ACCEPTED/OPEN` chưa có người phụ trách. Agent đang hoạt động chỉ có một claim `PENDING` trên cùng một ticket tại một thời điểm. Xử lý yêu cầu lặp lại trả `CLAIM_ALREADY_PENDING`. Claim đang chờ không cấp quyền xử lý. Phạm vi đọc của Agent được xác định khi server tiếp nhận yêu cầu. Ticket không tồn tại hoặc ngoài phạm vi trả `404`. Ticket trong phạm vi lúc tiếp nhận nhưng được yêu cầu khác phân công trước, hoặc chính Agent đã phụ trách, trả `409 ALREADY_ASSIGNED`. Các điều kiện có thể đổi được kiểm lại trong giao dịch bằng khóa hoặc cập nhật có điều kiện. Lần kiểm khi tiếp nhận không đủ để cho phép ghi.
- **Duyệt claim hoặc giao trực tiếp.** Kiểm tra lại quyền, trạng thái, Agent hoạt động và ticket chưa có người phụ trách trong giao dịch. Khi có thao tác thắng trước, thao tác cạnh tranh trả `409`. Cùng giao dịch, ghi phân công ban đầu, lịch sử, sự kiện và chuyển các claim đang chờ còn lại sang `CANCELLED`. Duyệt claim đặt claim được chọn thành `APPROVED` trước khi hủy các claim cạnh tranh. Agent theo dõi kết quả qua danh sách yêu cầu của mình. Khi Admin từ chối claim, Agent gửi yêu cầu nhận thông báo. Claim bị `CANCELLED` do phân công không tạo thông báo, Agent xem kết quả qua danh sách yêu cầu của mình. Phân công trực tiếp hoặc duyệt claim tạo đúng một thông báo `TICKET_ASSIGNED` cho Agent được giao, không có thông báo duyệt claim riêng. Các thông báo bắt buộc này được ghi trong cùng giao dịch với quyết định.
- Đọc chi tiết ticket sau quyết định qua `GET /tickets/{ticketId}`. MVP không có API đổi hoặc bỏ phân công, sửa mốc đã xác nhận hay xét duyệt lại.

Bản ghi claim trả `id, ticketId, agentId, status, requestedAt, reviewedAt, decisionReason` theo quyền. Phân công trực tiếp trả `ticketId, assignedAgentId, assignedAt`. Duyệt claim trả `claim` và `assignment` theo hai cấu trúc tương ứng.

## 6. Xử lý, trao đổi và đóng ticket

| Endpoint                                     | Ai được gọi                                                       | Đầu vào                           | Kết quả                                                          |
| -------------------------------------------- | ----------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------- |
| `POST /tickets/{ticketId}/start`             | Agent đang phụ trách                                              | Trống                             | `200`. `OPEN → IN_PROGRESS`.                                     |
| `POST /tickets/{ticketId}/wait-for-customer` | Agent đang phụ trách                                              | `{ message }` công khai, bắt buộc | `200`. `IN_PROGRESS → WAITING_FOR_CUSTOMER`.                     |
| `POST /tickets/{ticketId}/resume`            | Agent đang phụ trách                                              | Trống                             | `200`. `WAITING_FOR_CUSTOMER → IN_PROGRESS`.                     |
| `POST /tickets/{ticketId}/resolve`           | Agent đang phụ trách                                              | `{ summary }` công khai, bắt buộc | `200`. `IN_PROGRESS → RESOLVED`.                                 |
| `POST /tickets/{ticketId}/close`             | Admin                                                             | Trống                             | `200`. `RESOLVED → CLOSED`.                                      |
| `GET /tickets/{ticketId}/messages`           | Người có quyền xem trao đổi                                       | Phân trang                        | `200`. Danh sách tin nhắn theo `createdAt, id` tăng dần.         |
| `POST /tickets/{ticketId}/messages`          | Customer sở hữu, Agent đang phụ trách, Admin có quyền theo mục 02 | `{ body }`                        | `201`. Tin nhắn công khai.                                       |
| `POST /tickets/{ticketId}/internal-notes`    | Agent đang phụ trách hoặc Admin                                   | `{ body }`                        | `201`. Ghi chú nội bộ.                                           |
| `GET /tickets/{ticketId}/events`             | Người có quyền xem lịch sử                                        | Phân trang                        | `200`. Sự kiện theo `createdAt, id` tăng dần, đã lọc theo quyền. |

Trong hợp đồng MVP, dùng endpoint tin nhắn và ghi chú khi ticket đã `ACCEPTED` và còn mở, ở `OPEN`, `IN_PROGRESS` hoặc `WAITING_FOR_CUSTOMER`. Customer gửi thêm thông tin khi đang chờ qua endpoint tin nhắn. Chỉ Agent đang phụ trách gọi `resume` để tiếp tục xử lý. Ticket `RESOLVED` và `CLOSED` giữ nội dung trao đổi ở chế độ xem lịch sử. Endpoint chuyên biệt quyết định mức hiển thị của tin nhắn. Admin được gửi phản hồi công khai trên ticket `ACCEPTED` ở `OPEN`, `IN_PROGRESS` hoặc `WAITING_FOR_CUSTOMER`. Phản hồi này không hoàn tất First Response.

- **Chờ Customer.** Trong cùng giao dịch, kiểm tra Agent đang phụ trách, lưu `message` công khai, đổi trạng thái, mở khoảng tạm dừng Resolution, ghi sự kiện và thông báo cho Customer. Nếu đây là phản hồi hợp lệ đầu tiên của Agent đang phụ trách, ghi nhận First Response trong cùng giao dịch. Chu kỳ First Response chưa hoàn tất tiếp tục chạy và phản hồi sau không ghi đè lần đầu.
- **Tiếp tục.** Đóng khoảng tạm dừng đang mở, gia hạn Resolution theo thời lượng đã chờ và giữ thông tin vi phạm trước đó. Ghi chuyển trạng thái cùng sự kiện.
- **Xử lý xong.** Lưu `summary` thành tin nhắn công khai, lưu `completedAt` và kết quả Resolution, rồi ghi sự kiện `TICKET_RESOLVED` tham chiếu tóm tắt. Customer xem tóm tắt ngay sau commit. Tóm tắt được tính là First Response nếu đủ điều kiện và chưa có phản hồi hợp lệ trước đó.
- **Đóng.** Kiểm tra tóm tắt xử lý đã có. Lưu `CLOSED`, sự kiện `TICKET_CLOSED` mang thời điểm đóng và thông báo hoàn tất cho Customer trong cùng giao dịch. Giữ ticket cùng lịch sử và kết quả SLA. Danh sách công việc đang mở lọc bỏ ticket đã đóng.
- Khi có phản hồi hoặc xử lý xong trước hoặc đúng hạn, chu kỳ là `MET`. Quá hạn là `BREACHED`. Hoàn thành trễ giữ `BREACHED` và ghi `completedAt`. Nếu chưa hoàn thành thì để `completedAt = null`. Chỉ khoảng chờ Customer kéo dài hạn Resolution.
- Backend từ chối chuyển sai trạng thái. MVP không có API chuyển thẳng từ `WAITING_FOR_CUSTOMER` sang `RESOLVED`, mở lại ticket đã `RESOLVED` hoặc xóa ticket đóng.

Các thao tác chuyển trạng thái trả `data: { ticketId, processingStatus, occurredAt, messageId?, sla? }`. Đọc nội dung trao đổi qua endpoint tin nhắn. Mỗi tin nhắn trả `id, ticketId, body, visibility, createdAt` và thông tin tác giả được phép công bố. Dòng thời gian trả `id, eventType, createdAt` và dữ liệu liên quan đã lọc. ID tin nhắn trong sự kiện chỉ trả khi người xem có quyền đọc tin nhắn đó.

## 7. Thông báo trong ứng dụng

| Endpoint                                   | Ai được gọi | Đầu vào và kết quả                                                                 |
| ------------------------------------------ | ----------- | ---------------------------------------------------------------------------------- |
| `GET /notifications`                       | Đã xác thực | Danh sách của chính người dùng. Hỗ trợ `unreadOnly` và phân trang, mới nhất trước. |
| `PUT /notifications/{notificationId}/read` | Người nhận  | Body trống → `200`. Lần gọi đầu ghi `readAt`. Gọi lại giữ nguyên giá trị đã ghi.   |

Thông báo trả `id, eventType, title, body, ticketId, readAt, createdAt`. Giao diện dùng `ticketId` để mở chi tiết. Backend lọc quyền trước khi gửi liên kết hay nội dung ticket. Chỉ mục đọc theo người nhận hỗ trợ truy vấn danh sách và chưa đọc. Khi người nhận không còn quyền xem ticket, trả `ticketId = null`. ID được trả lại nếu quyền được khôi phục, dữ liệu đã lưu giữ nguyên.

Thông báo bắt buộc cho Customer gồm chấp nhận, từ chối, cần bổ sung (`INFO_REQUESTED`) và hoàn tất khi đóng (`TICKET_CLOSED`). Thông báo chấp nhận ghi giá trị chính thức. Khi có điều chỉnh, `body` nêu giá trị đề xuất, giá trị chính thức và lý do. `payload` chỉ dùng nội bộ. Thông báo từ chối ghi lý do. Bước `RESOLVED` cho phép xem tóm tắt trên ticket, còn thông báo hoàn tất được tạo ở `CLOSED`.

Hai thông báo của luồng xử lý dùng nội dung cố định, không chép lời nhắn hay tóm tắt của Agent. Cả hai ghi cùng giao dịch với thao tác và chỉ gửi cho Customer gửi ticket:

| `eventType`      | Thời điểm                                   | `title`                                | `body`                                                                       |
| ---------------- | ------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------- |
| `INFO_REQUESTED` | Agent đưa ticket vào `WAITING_FOR_CUSTOMER` | `Yêu cầu hỗ trợ cần bổ sung thông tin` | `Ticket #<id> cần bạn bổ sung thông tin. Vui lòng xem lời nhắn trên ticket.` |
| `TICKET_CLOSED`  | Admin đóng ticket từ `RESOLVED`             | `Ticket đã đóng`                       | `Ticket #<id> đã được xử lý xong. Xem tóm tắt trong ticket.`                 |

`<id>` là `ticketId`. Customer đọc lời nhắn hoặc tóm tắt qua `GET /tickets/{ticketId}/messages`. Thông báo không trả `payload`. Nếu người nhận không còn quyền xem ticket, `ticketId` là `null` còn `title` và `body` giữ nguyên.

Khi Admin từ chối claim, Agent gửi yêu cầu nhận thông báo. Claim bị `CANCELLED` do phân công không tạo thông báo, Agent xem kết quả qua danh sách yêu cầu của mình. Phân công trực tiếp hoặc duyệt claim tạo đúng một thông báo `TICKET_ASSIGNED` cho Agent được giao, không có thông báo duyệt claim riêng. Các thông báo bắt buộc này được ghi trong cùng giao dịch với quyết định. Thông báo từ chối claim dùng `eventType` `CLAIM_REJECTED` với câu chung, không chép `decisionReason`, tiêu đề hoặc mô tả ticket. Agent xem lý do qua `GET /me/claim-requests`. Thông báo `TICKET_ASSIGNED` cũng không chép tiêu đề hoặc mô tả ticket.

## 8. Quản trị dữ liệu và báo cáo

Các endpoint dưới đây thuộc hợp đồng quản trị cơ bản. Dữ liệu giả có thể seed trước để chạy luồng demo chính trong khi triển khai màn hình quản trị.

| Endpoint                                     | Ai được gọi  | Dữ liệu chính                                                                                                                                                                                          |
| -------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /admin/users`                           | Admin        | Danh sách tài khoản theo quyền, lọc `role` và `status`.                                                                                                                                                |
| `POST /admin/users`                          | Admin        | `{ fullName, email, password, role }`. `201` với thông tin tài khoản đã loại bỏ mật khẩu và bản băm.                                                                                                   |
| `PATCH /admin/users/{userId}`                | Admin        | Các trường được sửa gồm `fullName`, `role` hoặc `status`. Vô hiệu hóa thay cho xóa tài khoản.                                                                                                          |
| `GET /admin/projects`                        | Admin        | Danh sách dự án, có thể lọc theo `customerId`.                                                                                                                                                         |
| `POST /admin/projects`                       | Admin        | `{ code, name, customerId, supportPolicyId, completedAt?, handedOverAt? }`. `201` với hồ sơ dự án.                                                                                                     |
| `PATCH /admin/projects/{projectId}`          | Admin        | Các trường cập nhật gồm `name`, `completedAt`, `handedOverAt` hoặc `supportPolicyId`. Quy trình chuyển một dự án đã có ticket sang Customer khác cần được thiết kế riêng.                              |
| `GET /admin/support-policies`                | Admin        | Danh sách chính sách hỗ trợ, lọc tùy chọn theo `status`.                                                                                                                                               |
| `POST /admin/support-policies`               | Admin        | `{ name, coverageScope, exclusions?, warrantyDurationDays? }`. `201` với chính sách được tạo.                                                                                                          |
| `PATCH /admin/support-policies/{policyId}`   | Admin        | Cập nhật tên, phạm vi, loại trừ, số ngày bảo hành hoặc trạng thái.                                                                                                                                     |
| `GET /admin/sla-policies`                    | Admin        | Danh sách cấu hình mặc định theo Priority, gồm cả cấu hình đã vô hiệu hóa khi lọc tương ứng.                                                                                                           |
| `PUT /admin/sla-policies/{priority}/default` | Admin        | `{ firstResponseTargetMinutes, resolutionTargetMinutes }`. `200` khi giữ hoặc thay cấu hình, `201` khi thiết lập lần đầu. Trả cấu hình đang có hiệu lực. Giữ bản ghi hiện hành nếu cặp mốc giữ nguyên. |
| `GET /reports/tickets`                       | Admin, Agent | Đếm theo trạng thái trong phạm vi quyền. Admin xem workspace, Agent xem ticket mình phụ trách.                                                                                                         |
| `GET /reports/sla`                           | Admin, Agent | Tổng hợp theo loại SLA trong phạm vi quyền như trên. Tách đạt hạn, trễ đã hoàn thành và trễ chưa hoàn thành dựa vào `status` và `completedAt`.                                                         |
| `GET /admin/audit-logs`                      | Admin        | Lịch sử quản trị, lọc tùy chọn theo `targetType`, `targetId` và `actorUserId`.                                                                                                                         |

- Mọi danh sách dài áp dụng phân trang mục 1. API cập nhật trả `200` với tài nguyên đã lưu. ID và tên trường theo mục 1, các giá trị vai trò và trạng thái theo file 04. Cột cho phép `null` có thể nhận `null` để xóa giá trị tùy chọn.
- Kiểm tra Customer của dự án, khóa ngoại, mã dự án và email duy nhất. Khi thay cặp SLA mặc định, duy trì đúng một cấu hình đang hoạt động cho mỗi Priority được hỗ trợ và giữ tham chiếu lịch sử. Mỗi lần thay đổi nghiệp vụ quản trị cần lưu vết qua `audit_logs`. Phép tính SLA của ticket đã chấp nhận dùng số phút đã lưu trên ticket.
- Phạm vi đọc báo cáo không rộng hơn quyền trên các ticket liên quan. Kết quả kiểm toán loại bỏ bí mật, bản băm mật khẩu và dữ liệu cá nhân không cần thiết.
- Admin Overview và Agent My report dùng các số liệu trả về từ hai endpoint báo cáo. Giữ nhóm xét duyệt và nhóm xử lý riêng khi hiển thị. Agent chỉ thấy số liệu ticket mình phụ trách.

## 9. Đối chiếu giao dịch và kiểm thử

| Thao tác                      | Các bản ghi phải nhất quán                                                                                                                                                             |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gửi ticket                    | `tickets`, `ticket_intake_reviews`, `ticket_events`.                                                                                                                                   |
| Chấp nhận hoặc từ chối        | `tickets`, `ticket_intake_reviews`, `ticket_events`, `user_notifications`. Chấp nhận tạo thêm hai chu kỳ `ticket_sla_cycles`.                                                          |
| Tạo, duyệt hoặc từ chối claim | `ticket_claim_requests` và `ticket_events`. Từ chối ghi thêm `user_notifications`. Duyệt thành công ghi thêm `tickets`, `ticket_assignment_history`, `user_notifications` và hủy claim cạnh tranh. Phân công trực tiếp dùng cùng quy tắc giao việc, gồm `user_notifications`. |
| Phản hồi hoặc chuyển sang chờ | `ticket_messages`, `ticket_events` và First Response nếu đủ điều kiện. Khi chuyển sang chờ, ghi thêm trạng thái ticket, khoảng tạm dừng Resolution và thông báo yêu cầu bổ sung.       |
| Tiếp tục hoặc xử lý xong      | `tickets`, `ticket_events`, `ticket_sla_cycles`. Tiếp tục đóng khoảng tạm dừng. Xử lý xong lưu thêm tóm tắt công khai.                                                                 |
| Đóng ticket                   | `tickets`, `ticket_events`, `user_notifications`.                                                                                                                                      |

Kiểm tra lại điều kiện trong giao dịch bằng khóa hoặc cập nhật có điều kiện. Với thao tác xét duyệt, phân công hoặc chuyển trạng thái đã được thực hiện, trả lỗi xung đột khi điều kiện ban đầu không còn đúng. Tránh sinh sự kiện, phân công hoặc thông báo trùng. API chứng minh được hai luồng sau bằng dữ liệu giả:

1. **Từ chối.** Customer gửi ticket hợp lệ về dự án của mình. Admin từ chối kèm lý do. Customer thấy thông báo và ticket `REJECTED`. Ticket không được phân công và không có chu kỳ SLA.
2. **Hoàn tất.** Customer gửi đề xuất. Admin chấp nhận và phân công. Agent bắt đầu, chuyển sang chờ bằng lời nhắn công khai, nhận thông tin, tiếp tục và ghi tóm tắt để `RESOLVED`. Customer xem tóm tắt. Admin đóng `CLOSED` và Customer nhận thông báo hoàn tất.

Các ca kiểm thử ưu tiên gồm mã dự án sai hoặc của Customer khác, đọc trái quyền, Agent chưa được giao, hai phân công cạnh tranh, quyền đóng, tạm dừng Resolution, phản hồi đầu không bị ghi đè, thời điểm hoàn thành trước/đúng/sau hạn và rollback khi ghi thông báo bắt buộc thất bại.

Ca kiểm thử cho claim, thông báo và timeline:

- Agent B đăng ký nhận ticket đã giao Agent A, đang chờ duyệt, đã bị từ chối hoặc ID không tồn tại: nhận `404`, không sinh claim hay sự kiện.
- Cạnh tranh: giao dịch kiểm thử giữ khóa ticket, gửi claim của Agent B, rồi giao ticket cho Agent A và commit. Agent B nhận `409 ALREADY_ASSIGNED`. Claim gửi sau đó nhận `404`.
- Claim lặp, tuần tự và đồng thời: đúng một yêu cầu `PENDING`, yêu cầu còn lại nhận `409 CLAIM_ALREADY_PENDING`.
- Từ chối claim tạo đúng một thông báo. Nếu ghi thông báo thất bại, claim vẫn `PENDING`. Sau khi ticket được giao cho Agent khác, thông báo trả `ticketId = null`.
- Duyệt claim hoặc giao trực tiếp tạo đúng một thông báo cho Agent được giao, không tạo thông báo cho claim bị hủy hoặc cho Customer.
- Timeline của Customer không có `TICKET_ASSIGNED` và `SLA_BREACHED`, kể cả trong `total`. Kết quả SLA vẫn có trong `sla` của chi tiết ticket.

## 10. Kiểu dữ liệu dùng chung cho frontend

Đây là hợp đồng Markdown. Các kiểu dưới đây mô tả JSON trên đường truyền. Ký hiệu `?` nghĩa là có thể không xuất hiện. `null` nghĩa là trường có mặt nhưng chưa có giá trị. Trường trả về mặc định là bắt buộc, trừ khi kiểu ghi rõ `?`. Khi triển khai Swagger, mỗi kiểu dùng chung có thể đưa vào `components.schemas`.

| Kiểu                | Giá trị                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `Id`                | Chuỗi số thập phân từ `"1"` đến `"18446744073709551615"`, không có số 0 ở đầu. Frontend giữ nguyên kiểu chuỗi. |
| `UtcDateTime`       | Chuỗi thời điểm ISO 8601 theo UTC, ví dụ `2026-12-01T08:00:00.000Z`.                                           |
| `Minutes`           | Số nguyên dương, đơn vị phút.                                                                                  |
| `Priority`          | `LOW`, `MEDIUM`, `HIGH`, `URGENT`.                                                                             |
| `Role`              | `CUSTOMER`, `AGENT`, `ADMIN`.                                                                                  |
| `AccountStatus`     | `ACTIVE`, `INACTIVE`. Dùng cho tài khoản và chính sách có trạng thái tương ứng.                                |
| `IntakeStatus`      | `PENDING_REVIEW`, `ACCEPTED`, `REJECTED`.                                                                      |
| `ProcessingStatus`  | `OPEN`, `IN_PROGRESS`, `WAITING_FOR_CUSTOMER`, `RESOLVED`, `CLOSED`.                                           |
| `ClaimStatus`       | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`.                                                                |
| `SlaType`           | `FIRST_RESPONSE`, `RESOLUTION`.                                                                                |
| `SlaStatus`         | `ACTIVE`, `PAUSED`, `MET`, `BREACHED`, `CANCELLED`.                                                            |
| `MessageVisibility` | `PUBLIC`, `INTERNAL`. Mức hiển thị do endpoint quyết định.                                                     |
| `TicketSort`        | `createdAt:desc`, `createdAt:asc`, `updatedAt:desc`, `updatedAt:asc`.                                          |

```ts
type Success<T> = { data: T };

type List<T> = {
  data: T[];
  pagination: { page: number; pageSize: number; total: number };
};

type ApiError = {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: { field: string; message: string }[];
  };
};

type User = { id: Id; fullName: string; email: string; role: Role };
type AdminUser = User & { status: AccountStatus };
type LoginResult = {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  user: User;
};

type Targets = {
  firstResponseTargetMinutes: Minutes;
  resolutionTargetMinutes: Minutes;
};
type SlaOption = {
  adjustmentPercent: number; // Số nguyên từ -20 đến 20.
  targetMinutes: Minutes;
};
type SlaOptions = {
  priority: Priority;
  defaults: Targets;
  options: {
    firstResponseMinutes: SlaOption[];
    resolutionMinutes: SlaOption[];
  };
};

type TicketSummary = {
  id: Id;
  subject: string;
  intakeStatus: IntakeStatus;
  processingStatus: ProcessingStatus | null;
  priority: Priority | null;
  createdAt: UtcDateTime;
  updatedAt: UtcDateTime;
};

// Agent xem trước khi được giao. Projection này chỉ dùng với ticket
// ACCEPTED/OPEN chưa có người phụ trách.
type TicketCandidate = Pick<TicketSummary, "id" | "subject"> & {
  description: string;
  priority: Priority;
  processingStatus: "OPEN";
};

type Review = {
  proposed: Targets & { priority: Priority };
  confirmed: (Targets & { priority: Priority }) | null;
  reviewedAt: UtcDateTime | null;
  adjustmentReason: string | null;
  rejectionReason: string | null;
};

type SlaCycle = {
  type: SlaType;
  status: SlaStatus;
  targetMinutes: Minutes;
  startedAt: UtcDateTime;
  dueAt: UtcDateTime;
  completedAt: UtcDateTime | null;
  breachedAt: UtcDateTime | null;
  pausedAt?: UtcDateTime;
};

type TicketDetail = TicketSummary & {
  description: string;
  project: { code: string; name: string; handedOverAt: UtcDateTime };
  acceptedAt: UtcDateTime | null;
  review: Review;
  sla: SlaCycle[];
};

type AdminTicketDetail = TicketDetail & {
  requesterId: Id;
  assignedAgentId: Id | null;
  review: Review & { reviewedByUserId: Id | null };
};

type Claim = {
  id: Id;
  ticketId: Id;
  agentId: Id;
  status: ClaimStatus;
  requestedAt: UtcDateTime;
  reviewedAt: UtcDateTime | null;
  decisionReason: string | null;
};
type Assignment = {
  ticketId: Id;
  assignedAgentId: Id;
  assignedAt: UtcDateTime;
};
type ClaimApproval = { claim: Claim; assignment: Assignment };

type TransitionResult = {
  ticketId: Id;
  processingStatus: ProcessingStatus;
  occurredAt: UtcDateTime;
  messageId?: Id;
  sla?: SlaCycle[];
};

type Message = {
  id: Id;
  ticketId: Id;
  body: string;
  visibility: MessageVisibility;
  createdAt: UtcDateTime;
  author: { fullName: string; role: Role };
};

type TicketEvent = {
  id: Id;
  eventType: string;
  createdAt: UtcDateTime;
  // Chỉ có mặt nếu phản hồi liên quan được phép hiển thị.
  relatedMessageId?: Id;
  beforeStatus?: ProcessingStatus;
  afterStatus?: ProcessingStatus;
};

type Notification = {
  id: Id;
  eventType: string;
  title: string;
  body: string;
  ticketId: Id | null;
  readAt: UtcDateTime | null;
  createdAt: UtcDateTime;
};

type Project = {
  id: Id;
  code: string;
  name: string;
  customerId: Id;
  supportPolicyId: Id;
  completedAt: UtcDateTime | null;
  handedOverAt: UtcDateTime | null;
};
type SupportPolicy = {
  id: Id;
  name: string;
  coverageScope: string;
  exclusions: string | null;
  warrantyDurationDays: number | null;
  status: AccountStatus;
};
type SlaPolicy = Targets & {
  id: Id;
  priority: Priority;
  status: AccountStatus;
};
type TicketReport = {
  total: number;
  byIntakeStatus: Record<IntakeStatus, number>;
  byProcessingStatus: Record<ProcessingStatus, number>;
};
type SlaReport = {
  byType: Record<
    SlaType,
    {
      met: number;
      breachedCompleted: number;
      breachedIncomplete: number;
    }
  >;
};
type AuditLog = {
  id: Id;
  actorUserId: Id | null;
  action: string;
  targetType: string;
  targetId: string;
  createdAt: UtcDateTime;
};
```

### Quy tắc dùng kiểu trả về

- Danh sách ticket dùng `TicketSummary`. Với Agent, một mục chưa có người phụ trách có thể dùng `TicketCandidate`. Chi tiết của Customer hoặc Agent được giao dùng `TicketDetail`. Chi tiết Admin dùng `AdminTicketDetail`. Chi tiết ticket chưa giao mà Agent được phép xem dùng `TicketCandidate`.
- Khi tạo ticket, `review.confirmed` là `null`, SLA là `[]`. Khi từ chối, `review.rejectionReason` có lý do và `review.confirmed` vẫn là `null`. Trạng thái xử lý chỉ xuất hiện sau khi chấp nhận.
- `pausedAt` chỉ xuất hiện trên Resolution khi còn khoảng tạm dừng mở, kể cả khi kết quả vi phạm đã được ghi trước khi chờ. Khi đã quá hạn nhưng chưa hoàn thành, `completedAt` vẫn là `null`.
- `TransitionResult.messageId` xuất hiện khi thao tác tạo lời nhắn công khai. `sla` xuất hiện khi thao tác có ghi nhận hoặc cập nhật SLA. Để đọc nội dung và lịch sử đầy đủ, frontend gọi endpoint tương ứng.
- Với báo cáo, mọi nhóm trạng thái được khai báo đều có giá trị, dùng `0` khi chưa có bản ghi. `total` đếm tất cả ticket trong phạm vi được phép. Ticket chưa có trạng thái xử lý chỉ được đếm ở nhóm xét duyệt. Các nhóm trong `SlaReport` chỉ tính đạt hoặc đã vi phạm, kể cả khi còn dang dở.
- Mã sự kiện của timeline và thông báo là chuỗi do backend quản lý. Nội dung hiển thị của thông báo lấy từ `title` và `body`. API chỉ trả ô trạng thái trong sự kiện nếu dữ liệu đó được phép công bố. API kiểm toán dùng bản tóm tắt trên danh sách, không trả JSON kiểm toán thô. Sự kiện phân công và vi phạm SLA là `STAFF_ONLY`. Customer vẫn xem `status`, `breachedAt` và `completedAt` trong `sla` của chi tiết ticket.

## 11. Tham chiếu request và response theo endpoint

Mọi ví dụ dùng tiền tố `/api/v1`. Tham số `{ticketId}` trong tài liệu tương ứng với `:ticketId` trong Express. Client thay giá trị thật vào URL, ví dụ `/api/v1/tickets/104`. Các endpoint cần đăng nhập dùng header `Authorization: Bearer <accessToken>`. Khi gửi body JSON, dùng `Content-Type: application/json`. Với `GET`, gửi bộ lọc qua query và không gửi body.

Trong từng endpoint, trường có dấu `?` được phép bỏ. Các tham số `page?` và `pageSize?` là số nguyên, theo giới hạn mục 1. Các lỗi nêu bên dưới là lỗi chính của từng thao tác, cộng với xác thực, validation, kích thước body và lỗi server theo mục 3. Ví dụ dùng dữ liệu giả.

Ví dụ Axios gọi luồng Customer chọn Priority và gửi ticket:

```ts
const headers = { Authorization: "Bearer " + accessToken };

const optionsResponse = await axios.get<Success<SlaOptions>>(
  "/api/v1/sla-options",
  { headers, params: { priority: "HIGH" } },
);
const options = optionsResponse.data.data;

const ticketResponse = await axios.post<Success<TicketDetail>>(
  "/api/v1/tickets",
  {
    projectCode: "PRJ-DEMO-001",
    subject: "Không xuất được báo cáo",
    description: "Màn hình báo cáo báo lỗi khi xuất tệp.",
    priority: options.priority,
    firstResponseTargetMinutes: 54,
    resolutionTargetMinutes: 480,
  },
  { headers },
);
const ticketId = ticketResponse.data.data.id;
```

Ví dụ chọn 54 và 480 phút dựa trên cặp mặc định 60 và 480 phút của bộ dữ liệu demo. Form thực tế lấy số phút từ các lựa chọn server trả về.

### 11.1 Xác thực và trạng thái API

#### 1. `GET /health`

**Quyền** Công khai.

| Thành phần  | Hợp đồng                              |
| ----------- | ------------------------------------- |
| Path params | —                                     |
| Query       | —                                     |
| Body        | Trống.                                |
| Thành công  | `200` với `Success<{ status: "ok" }>` |
| Lỗi chính   | —                                     |

```http
GET /api/v1/health
```

#### 2. `POST /auth/login`

**Quyền** Công khai.

| Thành phần  | Hợp đồng                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------- |
| Path params | —                                                                                         |
| Query       | —                                                                                         |
| Body        | `email: string` bắt buộc, định dạng email, tối đa 254 ký tự. `password: string` bắt buộc. |
| Thành công  | `200` với `Success<LoginResult>`                                                          |
| Lỗi chính   | 401 INVALID_CREDENTIALS, 429 RATE_LIMITED.                                                |

```http
POST /api/v1/auth/login
Content-Type: application/json

{
  "email": "customer@example.test",
  "password": "demo-password"
}
```

#### 3. `GET /auth/me`

**Quyền** Đã đăng nhập.

| Thành phần  | Hợp đồng                              |
| ----------- | ------------------------------------- |
| Path params | —                                     |
| Query       | —                                     |
| Body        | Trống.                                |
| Thành công  | `200` với `Success<User>`             |
| Lỗi chính   | 401 AUTH_REQUIRED hoặc INVALID_TOKEN. |

```http
GET /api/v1/auth/me
Authorization: Bearer <accessToken>
```

#### 3a. `PATCH /auth/me`

**Quyền** Customer, Agent hoặc Admin đang hoạt động, chỉ trên tài khoản hiện tại.

| Thành phần | Hợp đồng |
| --- | --- |
| Path params / Query | — |
| Body | `fullName: string` bắt buộc. Bỏ khoảng trắng ở hai đầu, sau đó tên phải có từ 1 đến 150 ký tự. |
| Thành công | `200` với `Success<User>`, giữ cấu trúc `id, fullName, email, role`. Client yêu cầu đăng nhập lại sau `200`. Response không cấp token mới. |
| Lỗi chính | `401 AUTH_REQUIRED` hoặc `INVALID_TOKEN`, `422 VALIDATION_ERROR` nếu tên không hợp lệ hoặc có trường ngoài hợp đồng. |

Nếu ghi có điều kiện thất bại do phiên bản hoặc trạng thái tài khoản đã đổi, trả `401 INVALID_TOKEN` và giữ nguyên tên. Đổi tên thành công tăng `authVersion` đúng một lần nên token cũ mất hiệu lực, giống đổi mật khẩu, và người dùng đăng nhập lại bằng mật khẩu hiện tại. Backend đã triển khai và kiểm trên MySQL `helpdesk_test`.

#### 3b. `POST /auth/change-password`

**Quyền** Customer, Agent hoặc Admin đang hoạt động, chỉ trên tài khoản hiện tại.

| Thành phần | Hợp đồng |
| --- | --- |
| Path params / Query | — |
| Body | `currentPassword: string` và `newPassword: string` bắt buộc. Giữ nguyên chuỗi khi xác minh và băm. Ô xác nhận mật khẩu mới được kiểm ở UI. |
| Thành công | `200` với `{ "data": { "reauthenticationRequired": true } }` sau khi đã lưu. |
| Lỗi chính | `401 AUTH_REQUIRED` hoặc `INVALID_TOKEN`, `422 VALIDATION_ERROR` nếu mật khẩu hiện tại sai, mật khẩu mới không hợp lệ hoặc có trường ngoài hợp đồng. `429 RATE_LIMITED` khi vượt giới hạn thử. |

Với mật khẩu hiện tại sai, `error.details` chỉ định trường `currentPassword` để form hiện lỗi đúng ô. Nếu ghi có điều kiện thất bại do phiên bản hoặc trạng thái tài khoản đã đổi, trả `401 INVALID_TOKEN` và không cập nhật mật khẩu. Các ca nghiệm thu gồm cả ba vai trò, tài khoản vô hiệu hóa, body cố sửa email hoặc role, mật khẩu sai, token cũ bị từ chối sau đổi mật khẩu và hai yêu cầu đổi đồng thời.

### 11.2 Khởi tạo và đọc ticket

#### 4. `GET /sla-options`

**Quyền** Customer, Admin.

| Thành phần  | Hợp đồng                                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------------------- |
| Path params | —                                                                                                           |
| Query       | `priority: Priority` bắt buộc.                                                                              |
| Body        | Trống.                                                                                                      |
| Thành công  | `200` với `Success<SlaOptions>`                                                                             |
| Lỗi chính   | 400 INVALID_REQUEST nếu thiếu hoặc sai Priority, 404 NOT_FOUND nếu chưa có cấu hình hoạt động của Priority. |

```http
GET /api/v1/sla-options?priority=HIGH
Authorization: Bearer <accessToken>
```

#### 4a. `GET /projects/eligible-for-ticket`

**Quyền** Customer. Agent và Admin nhận `403 FORBIDDEN`.

| Thành phần  | Hợp đồng                                                                                                                                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Path params | —                                                                                                                                                                                                                                                                         |
| Query       | Không nhận tham số nào. Phạm vi lấy từ danh tính đã xác thực, `customerId` hay `page` đều bị từ chối `400 INVALID_REQUEST`.                                                                                                                                              |
| Body        | Trống.                                                                                                                                                                                                                                                                    |
| Thành công  | `200` với `List<{ id: string; code: string; name: string }>`, sắp xếp theo `code` tăng dần. Mỗi mục là dự án của chính Customer, đã bàn giao, có chính sách hỗ trợ đang hoạt động và còn hạn bảo hành theo đúng quy tắc của `POST /tickets`. `pagination` là `{ page: 1, pageSize: 100, total }`: trả tối đa 100 mục, `total` là số dự án đủ điều kiện. |
| Lỗi chính   | 401 AUTH_REQUIRED hoặc INVALID_TOKEN, 403 FORBIDDEN, 400 INVALID_REQUEST.                                                                                                                                                                                                                  |

Danh sách chỉ để gợi ý lựa chọn: không cấp quyền. `POST /tickets` vẫn gửi `projectCode` và kiểm quyền sở hữu cùng điều kiện hỗ trợ tại thời điểm tạo, nên dự án có thể hết đủ điều kiện giữa hai lần gọi (`422 PROJECT_NOT_ELIGIBLE`). Customer chưa có dự án đủ điều kiện nhận danh sách rỗng.

```http
GET /api/v1/projects/eligible-for-ticket
Authorization: Bearer <accessToken>
```

```json
{
  "data": [{ "id": "10", "code": "PRJ-DEMO-001", "name": "Cổng đặt lịch" }],
  "pagination": { "page": 1, "pageSize": 100, "total": 1 }
}
```

#### 5. `POST /tickets`

**Quyền** Customer.

| Thành phần  | Hợp đồng                                                                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Path params | —                                                                                                                                                                                                                              |
| Query       | —                                                                                                                                                                                                                              |
| Body        | `projectCode: string` tối đa 64 ký tự, `subject: string` tối đa 200, `description: string` tối đa 4.000, `priority: Priority`, `firstResponseTargetMinutes: Minutes`, `resolutionTargetMinutes: Minutes`. Tất cả đều bắt buộc. |
| Thành công  | `201` với `Success<TicketDetail>` ở PENDING_REVIEW, kèm header Location.                                                                                                                                                       |
| Lỗi chính   | 404 PROJECT_CODE_INVALID, 422 PROJECT_NOT_ELIGIBLE hoặc SLA_OPTION_INVALID.                                                                                                                                                    |

```http
POST /api/v1/tickets
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "projectCode": "PRJ-DEMO-001",
  "subject": "Không xuất được báo cáo",
  "description": "Màn hình báo cáo báo lỗi khi xuất tệp.",
  "priority": "HIGH",
  "firstResponseTargetMinutes": 54,
  "resolutionTargetMinutes": 480
}
```

#### 6. `GET /tickets`

**Quyền** Customer, Agent, Admin.

| Thành phần  | Hợp đồng                                                                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Path params | —                                                                                                                                                                  |
| Query       | Phân trang. Tùy chọn `q: string` (tối đa 200 ký tự), `intakeStatus: IntakeStatus`, `processingStatus: ProcessingStatus`, `priority: Priority`, `sort: TicketSort`. |
| Body        | Trống.                                                                                                                                                             |
| Thành công  | `200` với `List<TicketSummary \| TicketCandidate>`. `TicketCandidate` chỉ xuất hiện với Agent có quyền xem trước khi nhận.                                         |
| Lỗi chính   | 400 INVALID_REQUEST nếu query sai. Ngoài phạm vi quyền được lọc khỏi danh sách và tổng.                                                                            |

```http
GET /api/v1/tickets?page=1&pageSize=20&intakeStatus=ACCEPTED&processingStatus=OPEN&sort=createdAt%3Adesc
Authorization: Bearer <accessToken>
```

#### 7. `GET /tickets/{ticketId}`

**Quyền** Customer sở hữu, Agent có quyền xem, Admin.

| Thành phần  | Hợp đồng                                                                   |
| ----------- | -------------------------------------------------------------------------- |
| Path params | `ticketId: Id`                                                             |
| Query       | —                                                                          |
| Body        | Trống.                                                                     |
| Thành công  | `200` với `Success<TicketDetail \| AdminTicketDetail \| TicketCandidate>`. |
| Lỗi chính   | 404 NOT_FOUND nếu không tồn tại hoặc không được phép xem.                  |

```http
GET /api/v1/tickets/104
Authorization: Bearer <accessToken>
```

### 11.3 Xét duyệt và phân công

#### 8. `POST /tickets/{ticketId}/accept`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                                                                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Path params | `ticketId: Id`                                                                                                                                                                                                                                 |
| Query       | —                                                                                                                                                                                                                                              |
| Body        | `priority: Priority` và `slaDecision: "PROPOSED" hoặc "DEFAULT"` bắt buộc. `adjustmentReason?: string` bắt buộc khi Priority hoặc phút SLA chính thức khác đề xuất. Server có thể áp dụng mặc định theo mục 5 kể cả khi client gửi `PROPOSED`. |
| Thành công  | `200` với `Success<AdminTicketDetail>` ở ACCEPTED/OPEN với hai chu kỳ SLA.                                                                                                                                                                     |
| Lỗi chính   | 409 STATE_CONFLICT nếu đã xét duyệt, 422 VALIDATION_ERROR nếu thiếu lý do khi giá trị đổi, Priority cuối thiếu cấu hình SLA đang hoạt động hoặc yêu cầu chưa đủ điều kiện chấp nhận. |

```http
POST /api/v1/tickets/104/accept
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "priority": "HIGH",
  "slaDecision": "DEFAULT",
  "adjustmentReason": "Giữ mốc mặc định vì cần thời gian tái hiện lỗi."
}
```

#### 9. `POST /tickets/{ticketId}/reject`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                   |
| ----------- | -------------------------------------------------------------------------- |
| Path params | `ticketId: Id`                                                             |
| Query       | —                                                                          |
| Body        | `rejectionReason: string` bắt buộc.                                        |
| Thành công  | `200` với `Success<AdminTicketDetail>` ở REJECTED.                         |
| Lỗi chính   | 409 STATE_CONFLICT nếu đã xét duyệt, 422 VALIDATION_ERROR nếu thiếu lý do. |

```http
POST /api/v1/tickets/104/reject
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "rejectionReason": "Vấn đề thuộc phần cứng của khách hàng."
}
```

#### 10. `POST /tickets/{ticketId}/claim-requests`

**Quyền** Agent đang hoạt động.

| Thành phần  | Hợp đồng                                                         |
| ----------- | ---------------------------------------------------------------- |
| Path params | `ticketId: Id`                                                   |
| Query       | —                                                                |
| Body        | Trống.                                                           |
| Thành công  | `201` với `Success<Claim>` ở PENDING.                            |
| Lỗi chính   | 404 NOT_FOUND nếu ticket không tồn tại hoặc ngoài phạm vi đọc. 409 ALREADY_ASSIGNED nếu thua phân công cạnh tranh hoặc chính Agent đã phụ trách. 409 CLAIM_ALREADY_PENDING nếu claim đang chờ bị lặp. |

```http
POST /api/v1/tickets/104/claim-requests
Authorization: Bearer <accessToken>
```

#### 11. `GET /me/claim-requests`

**Quyền** Agent.

| Thành phần  | Hợp đồng                                                      |
| ----------- | ------------------------------------------------------------- |
| Path params | —                                                             |
| Query       | Phân trang. Tùy chọn `status: ClaimStatus` và `ticketId: Id`. |
| Body        | Trống.                                                        |
| Thành công  | `200` với `List<Claim>` của chính Agent.                      |
| Lỗi chính   | 400 INVALID_REQUEST nếu query sai.                            |

```http
GET /api/v1/me/claim-requests?status=PENDING&page=1
Authorization: Bearer <accessToken>
```

#### 12. `GET /tickets/{ticketId}/claim-requests`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                |
| ----------- | --------------------------------------- |
| Path params | `ticketId: Id`                          |
| Query       | `page`, `pageSize`. Không có `status`, `ticketId` hay `sort`. |
| Body        | Trống.                                  |
| Thành công  | `200` với `List<Claim>` trên ticket, mọi trạng thái claim, thứ tự cố định `requestedAt` giảm dần rồi `id` giảm dần. Ticket chưa có claim hoặc trang vượt cuối trả `data` rỗng, `total` giữ nguyên. |
| Lỗi chính   | 404 NOT_FOUND nếu ticket không tồn tại. |

```http
GET /api/v1/tickets/104/claim-requests?page=1
Authorization: Bearer <accessToken>
```

#### 13. `POST /tickets/{ticketId}/claim-requests/{claimId}/approve`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| Path params | `ticketId: Id`, `claimId: Id`                                                                            |
| Query       | —                                                                                                        |
| Body        | Trống.                                                                                                   |
| Thành công  | `200` với `Success<ClaimApproval>`.                                                                      |
| Lỗi chính   | 404 NOT_FOUND nếu ticket không tồn tại hoặc claim không thuộc ticket, 409 ALREADY_ASSIGNED nếu ticket đã có người phụ trách, 409 STATE_CONFLICT nếu claim không còn `PENDING` hoặc ticket không ở `ACCEPTED/OPEN`, 422 INVALID_AGENT nếu Agent đăng ký không còn hoạt động. |

**Thứ tự lỗi** 404 → `ALREADY_ASSIGNED` → `STATE_CONFLICT` → `INVALID_AGENT`. Bên thua cuộc đua với phân công khác nhận `ALREADY_ASSIGNED`. Khi `INVALID_AGENT`, thao tác rollback và claim giữ `PENDING` để Admin xử lý. Claim cạnh tranh bị hủy mang `decisionReason` là `Ticket đã được phân công cho Agent khác.`.

**Thông báo** Đúng một `TICKET_ASSIGNED` cho Agent được giao, ghi cùng giao dịch. Claim bị hủy không tạo thông báo.

```http
POST /api/v1/tickets/104/claim-requests/301/approve
Authorization: Bearer <accessToken>
```

#### 14. `POST /tickets/{ticketId}/claim-requests/{claimId}/reject`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                                |
| ----------- | --------------------------------------------------------------------------------------- |
| Path params | `ticketId: Id`, `claimId: Id`                                                           |
| Query       | —                                                                                       |
| Body        | `decisionReason: string` bắt buộc, trim trước khi kiểm, 1 đến 4.000 code point. Thiếu, rỗng hoặc có trường ngoài hợp đồng trả 422. |
| Thành công  | `200` với `Success<Claim>` ở REJECTED.                                                  |
| Lỗi chính   | 404 NOT_FOUND nếu ticket không tồn tại hoặc claim không thuộc ticket, 409 STATE_CONFLICT nếu claim không còn chờ, 422 VALIDATION_ERROR nếu `decisionReason` thiếu, rỗng sau khi trim hoặc quá dài. |

**Thông báo** Một `CLAIM_REJECTED` cho Agent gửi yêu cầu, nội dung `Yêu cầu nhận ticket của bạn đã bị từ chối.`, không chép `decisionReason`, ghi cùng giao dịch. Sự kiện `CLAIM_REJECTED` của nhân viên cũng không chứa `decisionReason`. Thao tác không ghi bảng `tickets`.

```http
POST /api/v1/tickets/104/claim-requests/301/reject
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "decisionReason": "Đã chọn Agent khác phù hợp với yêu cầu."
}
```

#### 15. `POST /tickets/{ticketId}/assignment`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                     |
| ----------- | ------------------------------------------------------------ |
| Path params | `ticketId: Id`                                               |
| Query       | —                                                            |
| Body        | `agentId: Id` bắt buộc, `reason?: string`.                   |
| Thành công  | `201` với `Success<Assignment>`.                             |
| Lỗi chính   | 409 STATE_CONFLICT hoặc ALREADY_ASSIGNED, 422 INVALID_AGENT. |

**Thông báo** Đúng một `TICKET_ASSIGNED` cho Agent được giao, ghi cùng giao dịch. Claim bị hủy không tạo thông báo.

```http
POST /api/v1/tickets/104/assignment
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "agentId": "17",
  "reason": "Agent phụ trách nhóm báo cáo."
}
```

### 11.4 Xử lý ticket, trao đổi và lịch sử

#### 16. `POST /tickets/{ticketId}/start`

**Quyền** Agent đang phụ trách.

| Thành phần  | Hợp đồng                                                                       |
| ----------- | ------------------------------------------------------------------------------ |
| Path params | `ticketId: Id`                                                                 |
| Query       | —                                                                              |
| Body        | Trống.                                                                         |
| Thành công  | `200` với `Success<TransitionResult>` ở IN_PROGRESS.                           |
| Lỗi chính   | 403 FORBIDDEN nếu sai vai trò, hoặc thấy ticket nhưng không phụ trách. 404 NOT_FOUND nếu ngoài phạm vi đọc. 409 STATE_CONFLICT nếu ticket không ở OPEN. |

```http
POST /api/v1/tickets/104/start
Authorization: Bearer <accessToken>
```

#### 17. `POST /tickets/{ticketId}/wait-for-customer`

**Quyền** Agent đang phụ trách.

| Thành phần  | Hợp đồng                                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Path params | `ticketId: Id`                                                                                                                     |
| Query       | —                                                                                                                                  |
| Body        | `message: string` bắt buộc, tối đa 4.000 ký tự. Dùng chính trường này để lưu lời nhắn công khai trong giao dịch chuyển trạng thái. |
| Thành công  | `200` với `Success<TransitionResult>` ở WAITING_FOR_CUSTOMER, có messageId và SLA đã cập nhật.                                     |
| Lỗi chính   | 403 FORBIDDEN nếu sai vai trò, hoặc thấy ticket nhưng không phụ trách. 404 NOT_FOUND nếu ngoài phạm vi đọc. 409 STATE_CONFLICT. 422 VALIDATION_ERROR nếu thiếu lời nhắn. |

```http
POST /api/v1/tickets/104/wait-for-customer
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "message": "Bạn vui lòng gửi thời điểm xảy ra lỗi và tên báo cáo cần xuất."
}
```

#### 18. `POST /tickets/{ticketId}/resume`

**Quyền** Agent đang phụ trách.

| Thành phần  | Hợp đồng                                                                 |
| ----------- | ------------------------------------------------------------------------ |
| Path params | `ticketId: Id`                                                           |
| Query       | —                                                                        |
| Body        | Trống.                                                                   |
| Thành công  | `200` với `Success<TransitionResult>` ở IN_PROGRESS, có SLA đã cập nhật. |
| Lỗi chính   | 403 FORBIDDEN nếu sai vai trò, hoặc thấy ticket nhưng không phụ trách. 404 NOT_FOUND nếu ngoài phạm vi đọc. 409 STATE_CONFLICT nếu không ở WAITING_FOR_CUSTOMER. |

```http
POST /api/v1/tickets/104/resume
Authorization: Bearer <accessToken>
```

#### 19. `POST /tickets/{ticketId}/resolve`

**Quyền** Agent đang phụ trách.

| Thành phần  | Hợp đồng                                                                       |
| ----------- | ------------------------------------------------------------------------------ |
| Path params | `ticketId: Id`                                                                 |
| Query       | —                                                                              |
| Body        | `summary: string` bắt buộc, tối đa 4.000 ký tự.                                |
| Thành công  | `200` với `Success<TransitionResult>` ở RESOLVED, có messageId và kết quả SLA. |
| Lỗi chính   | 403 FORBIDDEN nếu sai vai trò, hoặc thấy ticket nhưng không phụ trách. 404 NOT_FOUND nếu ngoài phạm vi đọc. 409 STATE_CONFLICT. 422 VALIDATION_ERROR nếu thiếu tóm tắt. |

```http
POST /api/v1/tickets/104/resolve
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "summary": "Đã sửa lỗi xuất báo cáo. Đã kiểm tra tải tệp trên dữ liệu mẫu."
}
```

#### 20. `POST /tickets/{ticketId}/close`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------- |
| Path params | `ticketId: Id`                                                                                       |
| Query       | —                                                                                                    |
| Body        | Trống.                                                                                               |
| Thành công  | `200` với `Success<TransitionResult>` ở CLOSED.                                                      |
| Lỗi chính   | 403 FORBIDDEN nếu không phải Admin. 404 NOT_FOUND nếu ticket không tồn tại. 409 STATE_CONFLICT nếu chưa RESOLVED hoặc chưa có tóm tắt xử lý. |

```http
POST /api/v1/tickets/104/close
Authorization: Bearer <accessToken>
```

#### 21. `GET /tickets/{ticketId}/messages`

**Quyền** Người có quyền xem trao đổi.

| Thành phần  | Hợp đồng                                                                     |
| ----------- | ---------------------------------------------------------------------------- |
| Path params | `ticketId: Id`                                                               |
| Query       | Phân trang.                                                                  |
| Body        | Trống.                                                                       |
| Thành công  | 200 List<Message>, `createdAt` và `id` tăng dần, lọc quyền trước phân trang. |
| Lỗi chính   | 404 NOT_FOUND nếu ticket ngoài phạm vi đọc trao đổi.                         |

```http
GET /api/v1/tickets/104/messages?page=1&pageSize=20
Authorization: Bearer <accessToken>
```

#### 22. `POST /tickets/{ticketId}/messages`

**Quyền** Customer sở hữu, Agent đang phụ trách hoặc Admin có quyền.

| Thành phần  | Hợp đồng                                                                           |
| ----------- | ---------------------------------------------------------------------------------- |
| Path params | `ticketId: Id`                                                                     |
| Query       | —                                                                                  |
| Body        | `body: string` bắt buộc, tối đa 4.000 ký tự.                                       |
| Thành công  | `201` với `Success<Message>` với visibility PUBLIC.                                |
| Lỗi chính   | 403 FORBIDDEN nếu sai vai trò, hoặc thấy ticket nhưng thiếu quyền ghi. 404 NOT_FOUND nếu ticket không tồn tại hoặc ngoài phạm vi đọc. 409 STATE_CONFLICT nếu ticket không ở trạng thái cho phép trao đổi. |

```http
POST /api/v1/tickets/104/messages
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "body": "Lỗi xảy ra khi xuất báo cáo doanh thu tháng 11."
}
```

#### 23. `POST /tickets/{ticketId}/internal-notes`

**Quyền** Agent đang phụ trách hoặc Admin.

| Thành phần  | Hợp đồng                                                                           |
| ----------- | ---------------------------------------------------------------------------------- |
| Path params | `ticketId: Id`                                                                     |
| Query       | —                                                                                  |
| Body        | `body: string` bắt buộc, tối đa 4.000 ký tự.                                       |
| Thành công  | `201` với `Success<Message>` với visibility INTERNAL.                              |
| Lỗi chính   | 403 FORBIDDEN nếu sai vai trò, hoặc thấy ticket nhưng thiếu quyền ghi. 404 NOT_FOUND nếu ticket không tồn tại hoặc ngoài phạm vi đọc. 409 STATE_CONFLICT nếu ticket không ở trạng thái cho phép trao đổi. |

```http
POST /api/v1/tickets/104/internal-notes
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "body": "Đã tái hiện lỗi bằng bộ dữ liệu mẫu."
}
```

#### 24. `GET /tickets/{ticketId}/events`

**Quyền** Người có quyền xem lịch sử.

| Thành phần  | Hợp đồng                                                                         |
| ----------- | -------------------------------------------------------------------------------- |
| Path params | `ticketId: Id`                                                                   |
| Query       | Phân trang.                                                                      |
| Body        | Trống.                                                                           |
| Thành công  | 200 List<TicketEvent>, `createdAt` và `id` tăng dần, lọc quyền trước phân trang. |
| Lỗi chính   | 404 NOT_FOUND nếu ticket ngoài phạm vi đọc lịch sử.                              |

```http
GET /api/v1/tickets/104/events?page=1&pageSize=20
Authorization: Bearer <accessToken>
```

### 11.5 Thông báo

#### 25. `GET /notifications`

**Quyền** Đã đăng nhập.

| Thành phần  | Hợp đồng                                                                              |
| ----------- | ------------------------------------------------------------------------------------- |
| Path params | —                                                                                     |
| Query       | Phân trang. `unreadOnly?: boolean`, query nhận `true` hoặc `false`, mặc định `false`. |
| Body        | Trống.                                                                                |
| Thành công  | `200` với `List<Notification>` của chính người dùng, mới nhất trước.                  |
| Lỗi chính   | 400 INVALID_REQUEST nếu query sai.                                                    |

```http
GET /api/v1/notifications?unreadOnly=true&page=1
Authorization: Bearer <accessToken>
```

#### 26. `PUT /notifications/{notificationId}/read`

**Quyền** Người nhận.

| Thành phần  | Hợp đồng                                                       |
| ----------- | -------------------------------------------------------------- |
| Path params | `notificationId: Id`                                           |
| Query       | —                                                              |
| Body        | Trống.                                                         |
| Thành công  | `200` với `Success<Notification>`. Gọi lại giữ nguyên readAt.  |
| Lỗi chính   | 404 NOT_FOUND nếu thông báo không tồn tại hoặc của người khác. |

```http
PUT /api/v1/notifications/801/read
Authorization: Bearer <accessToken>
```

### 11.6 Quản trị

#### 27. `GET /admin/users`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                      |
| ----------- | ------------------------------------------------------------- |
| Path params | —                                                             |
| Query       | Phân trang. Tùy chọn `role: Role` và `status: AccountStatus`. |
| Body        | Trống.                                                        |
| Thành công  | `200` với `List<AdminUser>`.                                  |
| Lỗi chính   | 403 FORBIDDEN.                                                |

```http
GET /api/v1/admin/users?role=AGENT&status=ACTIVE&page=1
Authorization: Bearer <accessToken>
```

#### 28. `POST /admin/users`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Path params | —                                                                                                                                                                                         |
| Query       | —                                                                                                                                                                                         |
| Body        | `fullName: string` tối đa 150 ký tự, `email: string` định dạng email tối đa 254, `password: string`, `role: Role`. Tất cả đều bắt buộc. Backend dùng bản băm và tạo tài khoản ở `ACTIVE`. |
| Thành công  | `201` với `Success<AdminUser>`.                                                                                                                                                           |
| Lỗi chính   | 409 DUPLICATE_VALUE nếu email đã tồn tại, 422 VALIDATION_ERROR.                                                                                                                           |

```http
POST /api/v1/admin/users
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "fullName": "Agent Demo",
  "email": "agent@example.test",
  "password": "demo-password",
  "role": "AGENT"
}
```

#### 29. `PATCH /admin/users/{userId}`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------- |
| Path params | `userId: Id`                                                                                   |
| Query       | —                                                                                              |
| Body        | `fullName?: string`, `role?: Role`, `status?: AccountStatus`. Bắt buộc gửi ít nhất một trường. |
| Thành công  | `200` với `Success<AdminUser>`.                                                                |
| Lỗi chính   | 404 NOT_FOUND, 422 VALIDATION_ERROR.                                                           |

```http
PATCH /api/v1/admin/users/17
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "status": "INACTIVE"
}
```

#### 30. `GET /admin/projects`

**Quyền** Admin.

| Thành phần  | Hợp đồng                       |
| ----------- | ------------------------------ |
| Path params | —                              |
| Query       | Phân trang. `customerId?: Id`. |
| Body        | Trống.                         |
| Thành công  | `200` với `List<Project>`.     |
| Lỗi chính   | 403 FORBIDDEN.                 |

```http
GET /api/v1/admin/projects?customerId=42&page=1
Authorization: Bearer <accessToken>
```

#### 31. `POST /admin/projects`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                                                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Path params | —                                                                                                                                                                                               |
| Query       | —                                                                                                                                                                                               |
| Body        | `code: string` tối đa 64 ký tự, `name: string` tối đa 200, `customerId: Id`, `supportPolicyId: Id` đều bắt buộc. `completedAt?: UtcDateTime hoặc null`, `handedOverAt?: UtcDateTime hoặc null`. |
| Thành công  | `201` với `Success<Project>`.                                                                                                                                                                   |
| Lỗi chính   | 409 DUPLICATE_VALUE nếu trùng mã, 422 VALIDATION_ERROR nếu Customer, chính sách hoặc dữ liệu không hợp lệ.                                                                                      |

```http
POST /api/v1/admin/projects
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "code": "PRJ-DEMO-001",
  "name": "Cổng báo cáo",
  "customerId": "42",
  "supportPolicyId": "5",
  "completedAt": "2026-11-25T09:00:00.000Z",
  "handedOverAt": "2026-11-26T09:00:00.000Z"
}
```

#### 32. `PATCH /admin/projects/{projectId}`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Path params | `projectId: Id`                                                                                                                                          |
| Query       | —                                                                                                                                                        |
| Body        | `name?: string`, `completedAt?: UtcDateTime hoặc null`, `handedOverAt?: UtcDateTime hoặc null`, `supportPolicyId?: Id`. Bắt buộc gửi ít nhất một trường. |
| Thành công  | `200` với `Success<Project>`.                                                                                                                            |
| Lỗi chính   | 404 NOT_FOUND, 422 VALIDATION_ERROR.                                                                                                                     |

```http
PATCH /api/v1/admin/projects/5
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "supportPolicyId": "6"
}
```

#### 33. `GET /admin/support-policies`

**Quyền** Admin.

| Thành phần  | Hợp đồng                              |
| ----------- | ------------------------------------- |
| Path params | —                                     |
| Query       | Phân trang. `status?: AccountStatus`. |
| Body        | Trống.                                |
| Thành công  | `200` với `List<SupportPolicy>`.      |
| Lỗi chính   | 403 FORBIDDEN.                        |

```http
GET /api/v1/admin/support-policies?status=ACTIVE&page=1
Authorization: Bearer <accessToken>
```

#### 34. `POST /admin/support-policies`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Path params | —                                                                                                                                                                                                |
| Query       | —                                                                                                                                                                                                |
| Body        | `name: string` tối đa 120 ký tự và `coverageScope: string` bắt buộc. `exclusions?: string hoặc null`, `warrantyDurationDays?: số nguyên dương hoặc null`. Chính sách mới có trạng thái `ACTIVE`. |
| Thành công  | `201` với `Success<SupportPolicy>`.                                                                                                                                                              |
| Lỗi chính   | 422 VALIDATION_ERROR.                                                                                                                                                                            |

```http
POST /api/v1/admin/support-policies
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "name": "Bảo trì phần mềm cơ bản",
  "coverageScope": "Sửa lỗi phần mềm đã bàn giao.",
  "exclusions": "Thiết bị vật lý.",
  "warrantyDurationDays": 90
}
```

#### 35. `PATCH /admin/support-policies/{policyId}`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Path params | `policyId: Id`                                                                                                                                                                             |
| Query       | —                                                                                                                                                                                          |
| Body        | `name?: string`, `coverageScope?: string`, `exclusions?: string hoặc null`, `warrantyDurationDays?: số nguyên dương hoặc null`, `status?: AccountStatus`. Bắt buộc gửi ít nhất một trường. |
| Thành công  | `200` với `Success<SupportPolicy>`.                                                                                                                                                        |
| Lỗi chính   | 404 NOT_FOUND, 422 VALIDATION_ERROR.                                                                                                                                                       |

```http
PATCH /api/v1/admin/support-policies/6
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "warrantyDurationDays": null
}
```

#### 36. `GET /admin/sla-policies`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                     |
| ----------- | ------------------------------------------------------------ |
| Path params | —                                                            |
| Query       | Phân trang. `priority?: Priority`, `status?: AccountStatus`. |
| Body        | Trống.                                                       |
| Thành công  | `200` với `List<SlaPolicy>`.                                 |
| Lỗi chính   | 403 FORBIDDEN.                                               |

```http
GET /api/v1/admin/sla-policies?priority=HIGH&status=ACTIVE&page=1
Authorization: Bearer <accessToken>
```

#### 37. `PUT /admin/sla-policies/{priority}/default`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                              |
| ----------- | ------------------------------------------------------------------------------------- |
| Path params | `priority: Priority`                                                                  |
| Query       | —                                                                                     |
| Body        | `firstResponseTargetMinutes: Minutes` và `resolutionTargetMinutes: Minutes` bắt buộc. |
| Thành công  | `200` với `Success<SlaPolicy>` nếu giữ hoặc thay, 201 nếu thiết lập lần đầu.          |
| Lỗi chính   | 422 VALIDATION_ERROR nếu số phút không hợp lệ.                                        |

```http
PUT /api/v1/admin/sla-policies/HIGH/default
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "firstResponseTargetMinutes": 60,
  "resolutionTargetMinutes": 480
}
```

#### 38. `GET /admin/audit-logs`

**Quyền** Admin.

| Thành phần  | Hợp đồng                                                                    |
| ----------- | --------------------------------------------------------------------------- |
| Path params | —                                                                           |
| Query       | Phân trang. `targetType?: string`, `targetId?: string`, `actorUserId?: Id`. |
| Body        | Trống.                                                                      |
| Thành công  | `200` với `List<AuditLog>`.                                                 |
| Lỗi chính   | 403 FORBIDDEN.                                                              |

```http
GET /api/v1/admin/audit-logs?targetType=PROJECT&targetId=5&page=1
Authorization: Bearer <accessToken>
```

### 11.7 Báo cáo

#### 39. `GET /reports/tickets`

**Quyền** Admin, Agent.

| Thành phần  | Hợp đồng                                         |
| ----------- | ------------------------------------------------ |
| Path params | —                                                |
| Query       | —                                                |
| Body        | Trống.                                           |
| Thành công  | `200` với `Success<TicketReport>`.               |
| Lỗi chính   | 403 FORBIDDEN nếu vai trò ngoài phạm vi báo cáo. |

```http
GET /api/v1/reports/tickets
Authorization: Bearer <accessToken>
```

#### 40. `GET /reports/sla`

**Quyền** Admin, Agent.

| Thành phần  | Hợp đồng                                         |
| ----------- | ------------------------------------------------ |
| Path params | —                                                |
| Query       | —                                                |
| Body        | Trống.                                           |
| Thành công  | `200` với `Success<SlaReport>`.                  |
| Lỗi chính   | 403 FORBIDDEN nếu vai trò ngoài phạm vi báo cáo. |

```http
GET /api/v1/reports/sla
Authorization: Bearer <accessToken>
```

## 12. Ví dụ response theo luồng demo

Các ví dụ sau minh họa cấu trúc trả về. Kiểu dữ liệu của từng endpoint được ghi ở mục 11.

### Lựa chọn SLA của Priority HIGH

HTTP `200`

```json
{
  "data": {
    "priority": "HIGH",
    "defaults": {
      "firstResponseTargetMinutes": 60,
      "resolutionTargetMinutes": 480
    },
    "options": {
      "firstResponseMinutes": [
        { "adjustmentPercent": -20, "targetMinutes": 48 },
        { "adjustmentPercent": -19, "targetMinutes": 49 },
        { "adjustmentPercent": -18, "targetMinutes": 49 },
        { "adjustmentPercent": -17, "targetMinutes": 50 },
        { "adjustmentPercent": -16, "targetMinutes": 50 },
        { "adjustmentPercent": -15, "targetMinutes": 51 },
        { "adjustmentPercent": -14, "targetMinutes": 52 },
        { "adjustmentPercent": -13, "targetMinutes": 52 },
        { "adjustmentPercent": -12, "targetMinutes": 53 },
        { "adjustmentPercent": -11, "targetMinutes": 53 },
        { "adjustmentPercent": -10, "targetMinutes": 54 },
        { "adjustmentPercent": -9, "targetMinutes": 55 },
        { "adjustmentPercent": -8, "targetMinutes": 55 },
        { "adjustmentPercent": -7, "targetMinutes": 56 },
        { "adjustmentPercent": -6, "targetMinutes": 56 },
        { "adjustmentPercent": -5, "targetMinutes": 57 },
        { "adjustmentPercent": -4, "targetMinutes": 58 },
        { "adjustmentPercent": -3, "targetMinutes": 58 },
        { "adjustmentPercent": -2, "targetMinutes": 59 },
        { "adjustmentPercent": -1, "targetMinutes": 59 },
        { "adjustmentPercent": 0, "targetMinutes": 60 },
        { "adjustmentPercent": 1, "targetMinutes": 61 },
        { "adjustmentPercent": 2, "targetMinutes": 61 },
        { "adjustmentPercent": 3, "targetMinutes": 62 },
        { "adjustmentPercent": 4, "targetMinutes": 62 },
        { "adjustmentPercent": 5, "targetMinutes": 63 },
        { "adjustmentPercent": 6, "targetMinutes": 64 },
        { "adjustmentPercent": 7, "targetMinutes": 64 },
        { "adjustmentPercent": 8, "targetMinutes": 65 },
        { "adjustmentPercent": 9, "targetMinutes": 65 },
        { "adjustmentPercent": 10, "targetMinutes": 66 },
        { "adjustmentPercent": 11, "targetMinutes": 67 },
        { "adjustmentPercent": 12, "targetMinutes": 67 },
        { "adjustmentPercent": 13, "targetMinutes": 68 },
        { "adjustmentPercent": 14, "targetMinutes": 68 },
        { "adjustmentPercent": 15, "targetMinutes": 69 },
        { "adjustmentPercent": 16, "targetMinutes": 70 },
        { "adjustmentPercent": 17, "targetMinutes": 70 },
        { "adjustmentPercent": 18, "targetMinutes": 71 },
        { "adjustmentPercent": 19, "targetMinutes": 71 },
        { "adjustmentPercent": 20, "targetMinutes": 72 }
      ],
      "resolutionMinutes": [
        { "adjustmentPercent": -20, "targetMinutes": 384 },
        { "adjustmentPercent": -19, "targetMinutes": 389 },
        { "adjustmentPercent": -18, "targetMinutes": 394 },
        { "adjustmentPercent": -17, "targetMinutes": 398 },
        { "adjustmentPercent": -16, "targetMinutes": 403 },
        { "adjustmentPercent": -15, "targetMinutes": 408 },
        { "adjustmentPercent": -14, "targetMinutes": 413 },
        { "adjustmentPercent": -13, "targetMinutes": 418 },
        { "adjustmentPercent": -12, "targetMinutes": 422 },
        { "adjustmentPercent": -11, "targetMinutes": 427 },
        { "adjustmentPercent": -10, "targetMinutes": 432 },
        { "adjustmentPercent": -9, "targetMinutes": 437 },
        { "adjustmentPercent": -8, "targetMinutes": 442 },
        { "adjustmentPercent": -7, "targetMinutes": 446 },
        { "adjustmentPercent": -6, "targetMinutes": 451 },
        { "adjustmentPercent": -5, "targetMinutes": 456 },
        { "adjustmentPercent": -4, "targetMinutes": 461 },
        { "adjustmentPercent": -3, "targetMinutes": 466 },
        { "adjustmentPercent": -2, "targetMinutes": 470 },
        { "adjustmentPercent": -1, "targetMinutes": 475 },
        { "adjustmentPercent": 0, "targetMinutes": 480 },
        { "adjustmentPercent": 1, "targetMinutes": 485 },
        { "adjustmentPercent": 2, "targetMinutes": 490 },
        { "adjustmentPercent": 3, "targetMinutes": 494 },
        { "adjustmentPercent": 4, "targetMinutes": 499 },
        { "adjustmentPercent": 5, "targetMinutes": 504 },
        { "adjustmentPercent": 6, "targetMinutes": 509 },
        { "adjustmentPercent": 7, "targetMinutes": 514 },
        { "adjustmentPercent": 8, "targetMinutes": 518 },
        { "adjustmentPercent": 9, "targetMinutes": 523 },
        { "adjustmentPercent": 10, "targetMinutes": 528 },
        { "adjustmentPercent": 11, "targetMinutes": 533 },
        { "adjustmentPercent": 12, "targetMinutes": 538 },
        { "adjustmentPercent": 13, "targetMinutes": 542 },
        { "adjustmentPercent": 14, "targetMinutes": 547 },
        { "adjustmentPercent": 15, "targetMinutes": 552 },
        { "adjustmentPercent": 16, "targetMinutes": 557 },
        { "adjustmentPercent": 17, "targetMinutes": 562 },
        { "adjustmentPercent": 18, "targetMinutes": 566 },
        { "adjustmentPercent": 19, "targetMinutes": 571 },
        { "adjustmentPercent": 20, "targetMinutes": 576 }
      ]
    }
  }
}
```

### Ticket vừa gửi và đang chờ duyệt

HTTP `201`

```json
{
  "data": {
    "id": "104",
    "subject": "Không xuất được báo cáo",
    "description": "Màn hình báo cáo báo lỗi khi xuất tệp.",
    "intakeStatus": "PENDING_REVIEW",
    "processingStatus": null,
    "priority": null,
    "createdAt": "2026-12-01T08:00:00.000Z",
    "updatedAt": "2026-12-01T08:00:00.000Z",
    "project": {
      "code": "PRJ-DEMO-001",
      "name": "Cổng báo cáo",
      "handedOverAt": "2026-11-26T09:00:00.000Z"
    },
    "acceptedAt": null,
    "review": {
      "proposed": {
        "priority": "HIGH",
        "firstResponseTargetMinutes": 54,
        "resolutionTargetMinutes": 480
      },
      "confirmed": null,
      "reviewedAt": null,
      "adjustmentReason": null,
      "rejectionReason": null
    },
    "sla": []
  }
}
```

### Admin duyệt yêu cầu nhận

HTTP `200`

```json
{
  "data": {
    "claim": {
      "id": "301",
      "ticketId": "104",
      "agentId": "17",
      "status": "APPROVED",
      "requestedAt": "2026-12-01T08:20:00.000Z",
      "reviewedAt": "2026-12-01T08:22:00.000Z",
      "decisionReason": null
    },
    "assignment": {
      "ticketId": "104",
      "assignedAgentId": "17",
      "assignedAt": "2026-12-01T08:22:00.000Z"
    }
  }
}
```

### Agent chuyển sang chờ Customer

HTTP `200`

```json
{
  "data": {
    "ticketId": "104",
    "processingStatus": "WAITING_FOR_CUSTOMER",
    "occurredAt": "2026-12-01T08:35:00.000Z",
    "messageId": "502",
    "sla": [
      {
        "type": "FIRST_RESPONSE",
        "status": "MET",
        "targetMinutes": 60,
        "startedAt": "2026-12-01T08:15:00.000Z",
        "dueAt": "2026-12-01T09:15:00.000Z",
        "completedAt": "2026-12-01T08:35:00.000Z",
        "breachedAt": null
      },
      {
        "type": "RESOLUTION",
        "status": "PAUSED",
        "targetMinutes": 480,
        "startedAt": "2026-12-01T08:15:00.000Z",
        "dueAt": "2026-12-01T16:15:00.000Z",
        "completedAt": null,
        "breachedAt": null,
        "pausedAt": "2026-12-01T08:35:00.000Z"
      }
    ]
  }
}
```

### Danh sách thông báo chưa đọc của Customer

HTTP `200`

```json
{
  "data": [
    {
      "id": "801",
      "eventType": "TICKET_CLOSED",
      "title": "Ticket đã đóng",
      "body": "Yêu cầu xuất báo cáo đã được xử lý. Xem tóm tắt trong ticket.",
      "ticketId": "104",
      "readAt": null,
      "createdAt": "2026-12-01T10:00:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 1
  }
}
```

### Lỗi thiếu lời nhắn khi chuyển sang chờ

HTTP `422`

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Dữ liệu gửi lên không hợp lệ.",
    "requestId": "req-demo-002",
    "details": [
      {
        "field": "message",
        "message": "Nhập nội dung Customer cần bổ sung."
      }
    ]
  }
}
```
