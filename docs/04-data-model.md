# 04 — Mô hình dữ liệu

## 1. Mục đích và nguyên tắc thiết kế

Tài liệu mô tả mô hình dữ liệu quan hệ cho MVP Helpdesk & SLA Ticketing. Các quy tắc nghiệp vụ trong `01-project-scope.md`, `02-roles-and-permissions.md` và `03-workflow-and-sla.md` được thể hiện qua thực thể, quan hệ, ràng buộc và yêu cầu giao dịch.

Cơ sở dữ liệu phải biểu diễn đầy đủ vòng đời ticket:

1. Customer nhập mã dự án công ty đã cấp rồi gửi ticket với Priority và hai mốc SLA đề xuất. Backend kiểm tra quyền sở hữu và điều kiện hỗ trợ.
2. Ticket chờ Admin xét duyệt. Quy trình xử lý và theo dõi SLA chưa bắt đầu.
3. Admin chấp nhận, điều chỉnh rồi chấp nhận hoặc từ chối ticket.
4. Sau khi chấp nhận, ticket đủ điều kiện phân công và SLA xử lý bắt đầu chạy.
5. Agent đang hoạt động có thể đăng ký nhận ticket `ACCEPTED/OPEN` chưa được giao. Khi Admin duyệt, Agent chỉ được xử lý sau khi hệ thống lưu phân công.
6. Admin cũng có thể phân công ban đầu trực tiếp. Đổi người phụ trách nằm ngoài MVP.
7. Agent được giao xử lý ticket và ghi tóm tắt công khai khi chuyển `RESOLVED`. Admin đóng ticket, sau đó Customer nhận thông báo hoàn tất trong ứng dụng.
8. Hệ thống ghi các sự kiện ticket, chu kỳ SLA, khoảng tạm dừng SLA, thông báo trong ứng dụng và nhật ký quản trị.

### 1.1 Giả định về cơ sở dữ liệu và ứng dụng

- Cơ sở dữ liệu dùng MySQL 8.x với InnoDB.
- Prisma đảm nhiệm ORM và migration.
- Ứng dụng dùng Node.js, Express 5 và TypeScript.
- Khóa chính dùng `BIGINT UNSIGNED`, trừ khi chọn định dạng ID khác trước khi tạo migration.
- Lưu thời điểm nhất quán theo UTC bằng `DATETIME(3)`. Chỉ đổi sang giờ địa phương của người dùng ở tầng hiển thị.
- MVP có một workspace và không có bảng `workspaces`, `organizations` hoặc `tenants`.
- Mỗi bản ghi `users` có một vai trò chính trong MVP, gồm `CUSTOMER`, `AGENT` hoặc `ADMIN`.
- Gửi email, tệp đính kèm, Redis, hàng đợi tác vụ nền, WebSockets và tích hợp bên ngoài nằm ngoài phạm vi.
- Backend kiểm tra vai trò, quyền sở hữu ticket, phân công, quy trình và quyền xem dữ liệu bên cạnh các ràng buộc quan hệ trong cơ sở dữ liệu.

### 1.2 Nguyên tắc mô hình hóa

**Tách xét duyệt khỏi xử lý.** Ticket có thể chờ duyệt hoặc bị từ chối trước khi vào quy trình xử lý. Hai loại trạng thái dùng hai trường riêng.

**Giữ đề xuất và giá trị chính thức.** Khi Admin xác nhận hoặc điều chỉnh, hệ thống giữ Priority và các mốc SLA Customer đề xuất ban đầu.

**Tách trạng thái hiện tại khỏi lịch sử.** Bản ghi `tickets` thể hiện trạng thái vận hành hiện tại. Các bảng lịch sử lưu thay đổi quan trọng và giữ nguyên sự kiện cũ.

**Lưu giá trị SLA tại lúc xác nhận.** Mỗi ticket được chấp nhận giữ số phút mục tiêu đã xác nhận cho ticket đó. Việc đổi chính sách SLA về sau không tự thay đổi hạn của các ticket hiện có.

**Ghi các thay đổi liên quan trong cùng giao dịch.** Khi thao tác nghiệp vụ quan trọng thành công, các bản ghi nghiệp vụ và lịch sử tương ứng phải được lưu trong cùng giao dịch cơ sở dữ liệu.

---

## 2. Tổng quan thực thể

MVP có 14 bảng cốt lõi.

| Bảng                        | Mục đích                                                                       |
| --------------------------- | ------------------------------------------------------------------------------ |
| `users`                     | Lưu tài khoản Customer, Agent và Admin.                                        |
| `projects`                  | Lưu hồ sơ dự án phần mềm, khách hàng, ngày hoàn thành và ngày bàn giao.        |
| `support_policies`          | Lưu phạm vi hỗ trợ, các loại trừ và điều khoản bảo hành dự án.                 |
| `sla_policies`              | Lưu mốc First Response và Resolution mặc định theo Priority.                   |
| `tickets`                   | Lưu dự án, người yêu cầu, trạng thái xử lý và phân công hiện tại của ticket.   |
| `ticket_intake_reviews`     | Giữ đề xuất ban đầu và chi tiết xét duyệt của Admin.                           |
| `ticket_claim_requests`     | Lưu yêu cầu của Agent về việc nhận ticket đã được chấp nhận và chưa được giao. |
| `ticket_assignment_history` | Lưu lịch sử phân công ban đầu và người thực hiện.                              |
| `ticket_messages`           | Lưu phản hồi công khai và ghi chú nội bộ.                                      |
| `ticket_sla_cycles`         | Lưu các chu kỳ theo dõi First Response và Resolution SLA.                      |
| `ticket_sla_pauses`         | Lưu từng khoảng tạm dừng và tiếp tục Resolution SLA.                           |
| `ticket_events`             | Lưu dòng thời gian và sự kiện nghiệp vụ của ticket.                            |
| `user_notifications`        | Lưu thông báo trong ứng dụng theo từng người nhận.                             |
| `audit_logs`                | Lưu thay đổi quản trị toàn hệ thống, chẳng hạn tài khoản và chính sách SLA.    |

Mỗi bảng có trách nhiệm riêng. Yêu cầu đăng ký nhận lưu đề nghị của Agent, sự kiện ticket ghi nhận hoạt động và thông báo trong ứng dụng chuyển thông tin tới người dùng. Phân công, nội dung trao đổi và quyết định nghiệp vụ có bản ghi riêng.

---

## 3. Sơ đồ thực thể và quan hệ

Sơ đồ thể hiện các quan hệ chính. Định nghĩa từng bảng nằm ở các mục sau.

```mermaid
erDiagram
    USERS ||--o{ PROJECTS : owns
    SUPPORT_POLICIES ||--o{ PROJECTS : applies_to
    PROJECTS ||--o{ TICKETS : concerns
    USERS ||--o{ TICKETS : requests
    USERS ||--o{ TICKETS : creates
    TICKETS ||--|| TICKET_INTAKE_REVIEWS : has_review
    SLA_POLICIES ||--o{ TICKET_INTAKE_REVIEWS : validates_proposal
    SLA_POLICIES o|--o{ TICKETS : confirmed_policy

    TICKETS ||--o{ TICKET_CLAIM_REQUESTS : receives
    USERS ||--o{ TICKET_CLAIM_REQUESTS : requests
    USERS o|--o{ TICKET_CLAIM_REQUESTS : reviews

    TICKETS ||--o{ TICKET_ASSIGNMENT_HISTORY : records
    USERS o|--o{ TICKET_ASSIGNMENT_HISTORY : previous_agent
    USERS o|--o{ TICKET_ASSIGNMENT_HISTORY : new_agent
    USERS ||--o{ TICKET_ASSIGNMENT_HISTORY : changes_assignment

    TICKETS ||--o{ TICKET_MESSAGES : contains
    USERS ||--o{ TICKET_MESSAGES : authors

    TICKETS ||--o{ TICKET_SLA_CYCLES : tracks
    TICKET_SLA_CYCLES ||--o{ TICKET_SLA_PAUSES : has_pauses

    TICKETS ||--o{ TICKET_EVENTS : records
    USERS o|--o{ TICKET_EVENTS : performs
    TICKET_MESSAGES o|--o{ TICKET_EVENTS : references

    USERS ||--o{ USER_NOTIFICATIONS : receives
    TICKETS o|--o{ USER_NOTIFICATIONS : relates_to

    USERS o|--o{ AUDIT_LOGS : performs
```

**Ký hiệu:** `||` là đúng một, `o|` là không hoặc một, `o{` là không hoặc nhiều.

Các mục sau mô tả thêm khóa ngoại, quyền sở hữu, quy tắc duy nhất và yêu cầu giao dịch. Sơ đồ lược bớt một số khóa ngoại để dễ theo dõi quy trình chính.

---

## 4. Định nghĩa bảng

Các trường dưới đây mô tả thiết kế cơ sở dữ liệu ở mức logic. Kiểu dữ liệu Prisma cụ thể, giá trị mặc định và cú pháp migration sẽ được chốt khi triển khai.

### 4.1 `users`

Lưu tất cả tài khoản có thể xác thực.

| Trường          | Kiểu / ràng buộc                   | Mô tả                                                    |
| --------------- | ---------------------------------- | -------------------------------------------------------- |
| `id`            | `BIGINT UNSIGNED`, PK              | Mã định danh nội bộ của người dùng.                      |
| `full_name`     | `VARCHAR(150)`, bắt buộc           | Tên hiển thị.                                            |
| `email`         | `VARCHAR(254)`, bắt buộc, duy nhất | Email đăng nhập, được chuẩn hóa nhất quán trước khi lưu. |
| `password_hash` | `VARCHAR(255)`, bắt buộc           | Bản băm mật khẩu. Không lưu mật khẩu thô.                |
| `auth_version`  | `INT UNSIGNED`, bắt buộc, mặc định `0` | Phiên bản xác thực cho access token. |
| `role`          | Enum, bắt buộc                     | `CUSTOMER`, `AGENT` hoặc `ADMIN`.                        |
| `status`        | Enum, bắt buộc                     | `ACTIVE` hoặc `INACTIVE`.                                |
| `created_at`    | `DATETIME(3)`, bắt buộc            | Thời điểm tạo tài khoản.                                 |
| `updated_at`    | `DATETIME(3)`, bắt buộc            | Thời điểm cập nhật tài khoản gần nhất.                   |

**Quan hệ**

- Một người dùng có thể yêu cầu nhiều ticket.
- Một người dùng có thể tạo nhiều ticket.
- Một người dùng có thể viết nhiều tin nhắn.
- Một người dùng có thể gửi hoặc xét duyệt nhiều yêu cầu đăng ký nhận theo quyền của vai trò.
- Một người dùng có thể thực hiện nhiều thay đổi phân công và sự kiện trên ticket.
- Một người dùng có thể nhận nhiều thông báo.
- Một người dùng có thể thực hiện nhiều thao tác quản trị được lưu vào nhật ký.

**Quy tắc**

- Backend kiểm tra vai trò và trạng thái tài khoản trên mỗi thao tác cần bảo vệ.
- Admin cấp tài khoản với email đã chuẩn hóa, vai trò được chỉ định, mật khẩu đã băm, trạng thái hoạt động và `auth_version = 0`. MVP không có tự đăng ký công khai.
- Tự đổi tên hiển thị cập nhật `full_name` và tăng `auth_version` trong cùng một lần ghi có điều kiện trên tài khoản hiện tại đang hoạt động và phiên bản đã xác minh. `email` là định danh đăng nhập và chỉ đọc trong Account settings.
- Đăng xuất trên giao diện không ghi DB hay thay đổi `auth_version`. Đổi tên hoặc mật khẩu thành công tăng phiên bản để vô hiệu token cũ.
- Sau khi xác minh mật khẩu hiện tại, backend lưu bản băm Argon2id mới và tăng `auth_version` trong cùng thao tác cập nhật. Cập nhật có điều kiện trên tài khoản đang hoạt động và phiên bản đã xác minh. Nếu tài khoản hoặc phiên bản đã đổi trong lúc xử lý, thao tác thất bại và không ghi đè bản băm mới hơn.
- Migration triển khai trường `auth_version` khởi tạo tài khoản hiện có ở `0`, giữ nguyên mật khẩu, vai trò, trạng thái và quan hệ hiện có. Token phát hành dùng phiên bản từ cùng bản ghi tài khoản đã xác minh mật khẩu. API bảo vệ kiểm phiên bản token theo [hợp đồng xác thực](05-api-design.md#2-xác-thực-và-quyền-truy-cập).
- Chỉ Admin có quyền mới được quản lý vai trò người dùng.
- Agent không hoạt động không thể nhận phân công mới hoặc đăng ký nhận ticket.
- Giữ các tham chiếu lịch sử tới người dùng. Không xóa dây chuyền bản ghi người dùng đã được lịch sử ticket tham chiếu.
- Cơ sở dữ liệu giới hạn giá trị enum vai trò. Backend thực thi các điều kiện như người gửi yêu cầu phải là Customer và người được phân công phải là Agent đủ điều kiện.

**Lý do dùng enum cho vai trò**

MVP có ba vai trò cố định và mỗi tài khoản có một vai trò chính. Enum `role` đủ cho phạm vi này. Có thể bổ sung mô hình quyền riêng khi quyền cần cấu hình, chẳng hạn qua `roles` và `user_roles`.

---

### 4.2 `sla_policies`

Lưu cặp mốc mặc định do công ty quy định cho từng Priority được hỗ trợ.

| Trường                          | Kiểu / ràng buộc           | Mô tả                                |
| ------------------------------- | -------------------------- | ------------------------------------ |
| `id`                            | `BIGINT UNSIGNED`, PK      | Mã định danh chính sách.             |
| `name`                          | `VARCHAR(120)`, bắt buộc   | Tên chính sách dùng để hiển thị.     |
| `priority`                      | `TicketPriority`, bắt buộc | Priority áp dụng cặp mốc mặc định.   |
| `first_response_target_minutes` | Số nguyên dương, bắt buộc  | Số phút First Response SLA mặc định. |
| `resolution_target_minutes`     | Số nguyên dương, bắt buộc  | Số phút Resolution SLA mặc định.     |
| `status`                        | Enum, bắt buộc             | `ACTIVE` hoặc `INACTIVE`.            |
| `created_by_user_id`            | FK → `users.id`, bắt buộc  | Admin tạo chính sách.                |
| `updated_by_user_id`            | FK → `users.id`, bắt buộc  | Admin cập nhật chính sách gần nhất.  |
| `created_at`                    | `DATETIME(3)`, bắt buộc    | Thời điểm tạo.                       |
| `updated_at`                    | `DATETIME(3)`, bắt buộc    | Thời điểm cập nhật gần nhất.         |

**Quan hệ**

- Một chính sách có thể được dùng để kiểm tra đề xuất trong nhiều bản ghi xét duyệt.
- Một chính sách có thể được xác nhận cho nhiều ticket được chấp nhận.

**Quy tắc**

- Hai mốc thời gian là số nguyên dương và phải nằm trong phạm vi nghiệp vụ cho phép.
- Chỉ Admin được tạo, cập nhật, kích hoạt hoặc vô hiệu hóa chính sách.
- Mỗi Priority có tối đa một cặp mốc mặc định đang hoạt động. Backend tính 41 mức theo bước `1%` từ `−20%` đến `+20%` theo [quy tắc SLA](03-workflow-and-sla.md#82-các-mốc-sla-do-customer-đề-xuất) và kiểm hai số phút đề xuất độc lập. Phần trăm dùng để sinh lựa chọn. Tăng số mức không cần migration, backfill hoặc tính lại giá trị ticket đã lưu.
- Lưu ý triển khai: số phút sau điều chỉnh phải biểu diễn được ở các trường SLA liên quan. Một mốc mặc định gần giới hạn cột có thể vượt giới hạn sau khi tăng `20%`. Cần đối chiếu kiểu Prisma, kiểu cột và dữ liệu hiện có trước khi chốt cùng một giới hạn cho cấu hình, API và test. Giá trị trần cụ thể chờ duyệt riêng.
- Vô hiệu hóa chính sách phải giữ bản ghi và các tham chiếu từ dữ liệu hiện có.
- Ticket hiện có giữ số phút mục tiêu đã xác nhận, kể cả khi chính sách thay đổi hoặc bị vô hiệu hóa.

Priority xác định cặp mốc khởi điểm. Nếu Admin bác đề xuất, đổi Priority hoặc đề xuất hết hợp lệ do đổi chính sách, dùng cặp mặc định hiện hành của Priority cuối cùng. Đề xuất và số phút chính thức được lưu riêng.

---

### 4.3 `tickets`

Lưu trạng thái vận hành hiện tại của ticket. Đây là thực thể nghiệp vụ trung tâm.

| Trường                          | Kiểu / ràng buộc                      | Mô tả                                                                    |
| ------------------------------- | ------------------------------------- | ------------------------------------------------------------------------ |
| `id`                            | `BIGINT UNSIGNED`, PK                 | Mã định danh nội bộ của ticket.                                          |
| `project_id`                    | FK → `projects.id`, bắt buộc          | Dự án phần mềm đã bàn giao bị ảnh hưởng bởi sự cố.                       |
| `requester_id`                  | FK → `users.id`, bắt buộc             | Người yêu cầu hỗ trợ.                                                    |
| `created_by_user_id`            | FK → `users.id`, bắt buộc             | Người trực tiếp tạo bản ghi.                                             |
| `subject`                       | `VARCHAR(200)`, bắt buộc              | Tiêu đề ngắn của ticket.                                                 |
| `description`                   | `TEXT`, bắt buộc                      | Mô tả sự cố.                                                             |
| `intake_status`                 | Enum, bắt buộc                        | `PENDING_REVIEW`, `ACCEPTED` hoặc `REJECTED`.                            |
| `processing_status`             | Enum, cho phép null                   | `OPEN`, `IN_PROGRESS`, `WAITING_FOR_CUSTOMER`, `RESOLVED` hoặc `CLOSED`. |
| `priority`                      | Enum, cho phép null                   | `LOW`, `MEDIUM`, `HIGH` hoặc `URGENT`. Chỉ lưu giá trị đã xác nhận.      |
| `sla_policy_id`                 | FK → `sla_policies.id`, cho phép null | Chính sách SLA được xác nhận cho ticket đã được chấp nhận.               |
| `first_response_target_minutes` | Số nguyên dương, cho phép null        | Số phút mục tiêu đã xác nhận cho ticket.                                 |
| `resolution_target_minutes`     | Số nguyên dương, cho phép null        | Số phút mục tiêu đã xác nhận cho ticket.                                 |
| `accepted_at`                   | `DATETIME(3)`, cho phép null          | Thời điểm Admin chấp nhận ticket.                                        |
| `assigned_agent_id`             | FK → `users.id`, cho phép null        | Agent đang phụ trách, nếu có.                                            |
| `created_at`                    | `DATETIME(3)`, bắt buộc               | Thời điểm tạo ticket.                                                    |
| `updated_at`                    | `DATETIME(3)`, bắt buộc               | Thời điểm cập nhật ticket gần nhất.                                      |

**Quan hệ**

- Mỗi ticket có một người yêu cầu và một dự án. Khi Customer gửi, backend tra theo `projects.code` và `projects.customer_id`, kiểm tra điều kiện hỗ trợ rồi dùng `projects.id` để ghi `tickets.project_id`.
- Mỗi ticket có một người tạo.
- Mỗi ticket có đúng một bản ghi xét duyệt.
- Mỗi ticket có thể chưa phân công hoặc có một Agent đang phụ trách.
- Một ticket có thể có nhiều yêu cầu đăng ký nhận, tin nhắn, chu kỳ SLA, sự kiện và thông báo. Trong MVP, ticket có tối đa một bản ghi lịch sử phân công ban đầu.

**Vai trò của `requester_id` và `created_by_user_id`**

Hai trường lưu hai danh tính nghiệp vụ:

- `requester_id` là người cần hỗ trợ và sở hữu ticket ở phía Customer.
- `created_by_user_id` là người đã tạo bản ghi.

Trong MVP, Customer tự tạo ticket nên hai giá trị phải bằng nhau. Hai trường vẫn giữ được danh tính người gửi và người thực hiện riêng nếu sau này hỗ trợ tạo thay.

**Quy tắc**

1. Ticket mới có `intake_status = PENDING_REVIEW`.
2. Khi chờ duyệt, `processing_status`, `priority`, `sla_policy_id`, các mốc SLA chính thức, `accepted_at` và `assigned_agent_id` đều phải là `null`.
3. Khi bị từ chối, `processing_status` và các trường vận hành chính thức vẫn là `null`. Ticket không được phân công hoặc xử lý.
4. Khi chấp nhận, đặt `intake_status = ACCEPTED` và `processing_status = OPEN`, đồng thời lưu Priority, chính sách, các mốc đã xác nhận và `accepted_at` trong cùng giao dịch.
5. Ticket được chấp nhận có thể chưa có người phụ trách. Phân công là một bước riêng.
6. `assigned_agent_id` là nguồn chính thức cho phân công hiện tại và phải tham chiếu Agent đủ điều kiện.
7. Khi phân công ban đầu, cập nhật `assigned_agent_id` và tạo bản ghi `ticket_assignment_history` trong cùng giao dịch.
8. Customer không thể trực tiếp đổi `intake_status`, `processing_status`, `priority`, người phụ trách hoặc các mốc SLA đã xác nhận.
9. `03-workflow-and-sla.md` định nghĩa các chuyển trạng thái xử lý hợp lệ. Dịch vụ nghiệp vụ kiểm tra các chuyển trạng thái khi client yêu cầu cập nhật.
10. `CLOSED` là trạng thái cuối trong MVP. Ticket đóng vẫn nằm trong bảng `tickets`, được lọc khỏi danh sách công việc đang mở và giữ nguyên các quan hệ lịch sử.

**Khi nào `processing_status` có thể là `null`**

Ticket chờ xét duyệt hoặc bị từ chối chưa vào quy trình xử lý. Chỉ khi chấp nhận mới đặt trạng thái xử lý ban đầu là `OPEN` và bắt đầu theo dõi SLA.

**Ràng buộc giữa các trường**

Quan hệ giữa `intake_status` và `processing_status` phụ thuộc vào quy tắc nghiệp vụ và bản ghi liên quan. Dịch vụ thực thi trong giao dịch và dùng ràng buộc cơ sở dữ liệu khi có thể. Enum và khóa ngoại chỉ bảo đảm được một phần.

---

### 4.4 `ticket_intake_reviews`

Lưu đề xuất ban đầu của Customer và chi tiết xét duyệt của Admin. Mỗi ticket có đúng một bản ghi trong MVP.

| Trường                                   | Kiểu / ràng buộc                      | Mô tả                                                         |
| ---------------------------------------- | ------------------------------------- | ------------------------------------------------------------- |
| `id`                                     | `BIGINT UNSIGNED`, PK                 | Mã định danh bản ghi xét duyệt.                               |
| `ticket_id`                              | FK → `tickets.id`, bắt buộc, duy nhất | Ticket được xét duyệt.                                        |
| `proposed_priority`                      | Enum, bắt buộc                        | Priority đề xuất ban đầu.                                     |
| `proposed_sla_policy_id`                 | FK → `sla_policies.id`, bắt buộc      | Chính sách dùng để hiển thị mốc mặc định và kiểm tra đề xuất. |
| `proposed_first_response_target_minutes` | Số nguyên dương, bắt buộc             | Số phút First Response do Customer gửi.                       |
| `proposed_resolution_target_minutes`     | Số nguyên dương, bắt buộc             | Số phút Resolution do Customer gửi.                           |
| `reviewed_by_user_id`                    | FK → `users.id`, cho phép null        | Admin ra quyết định. Để `null` khi còn chờ.                   |
| `reviewed_at`                            | `DATETIME(3)`, cho phép null          | Thời điểm ra quyết định. Để `null` khi còn chờ.               |
| `adjustment_reason`                      | `TEXT`, cho phép null                 | Lý do thay đổi giá trị đề xuất.                               |
| `rejection_reason`                       | `TEXT`, cho phép null                 | Lý do bắt buộc khi từ chối ticket.                            |
| `created_at`                             | `DATETIME(3)`, bắt buộc               | Thời điểm tạo bản ghi.                                        |
| `updated_at`                             | `DATETIME(3)`, bắt buộc               | Thời điểm cập nhật bản ghi gần nhất.                          |

`tickets.intake_status` là nguồn chính thức của trạng thái xét duyệt. Bảng này lưu đề xuất và thông tin quyết định.

**Quan hệ**

- Mỗi ticket có đúng một bản ghi xét duyệt.
- Bản ghi xét duyệt tham chiếu chính sách dùng để kiểm tra đề xuất.
- Bản ghi có thể tham chiếu Admin đã ra quyết định.

**Quy tắc**

- Tạo bản ghi xét duyệt và ticket trong cùng giao dịch.
- Lưu số phút hợp lệ Customer thực sự gửi, gồm mọi thay đổi được phép so với mốc mặc định. Đề xuất vẫn còn khi chính sách thay đổi.
- Giữ nguyên các giá trị đề xuất khi ghi nhận giá trị chính thức.
- Khi chấp nhận, lưu các trường vận hành chính thức trên `tickets`, ghi Admin và thời điểm quyết định, đồng thời giữ đề xuất ở bảng này.
- Nếu Admin đổi Priority hoặc mốc SLA, `adjustment_reason` bắt buộc ghi lý do. Giá trị chính thức nằm ở `tickets`. Sự kiện và thông báo liên quan giữ đề xuất ban đầu, giá trị chính thức, lý do và chi tiết quyết định.
- Nếu Admin từ chối, `rejection_reason` bắt buộc có giá trị và các trường vận hành chính thức trên `tickets` vẫn là `null`.
- Bản ghi đang chờ duyệt chưa có người xét duyệt hoặc thời điểm quyết định.
- Chấp nhận hoặc từ chối đều phải ghi người xét duyệt và thời điểm quyết định.
- Trong MVP, mỗi ticket được xét duyệt một lần. Nếu sau này cho phép xét duyệt chính thức nhiều lần, bổ sung thực thể lịch sử chỉ ghi thêm để giữ quyết định gốc.

**Lý do tách bảng**

Xét duyệt có dữ liệu đề xuất và thông tin quyết định riêng. Bảng riêng giữ được yêu cầu gốc khi cập nhật trạng thái vận hành và phân biệt quyết định xét duyệt với các lần chuyển trạng thái sau đó.

---

### 4.5 `ticket_claim_requests`

Lưu yêu cầu đăng ký nhận ticket `ACCEPTED/OPEN` chưa có người phụ trách.

| Trường                | Kiểu / ràng buộc               | Mô tả                                               |
| --------------------- | ------------------------------ | --------------------------------------------------- |
| `id`                  | `BIGINT UNSIGNED`, PK          | Mã định danh yêu cầu đăng ký nhận.                  |
| `ticket_id`           | FK → `tickets.id`, bắt buộc    | Ticket Agent đăng ký nhận.                          |
| `agent_id`            | FK → `users.id`, bắt buộc      | Agent gửi yêu cầu.                                  |
| `status`              | Enum, bắt buộc                 | `PENDING`, `APPROVED`, `REJECTED` hoặc `CANCELLED`. |
| `requested_at`        | `DATETIME(3)`, bắt buộc        | Thời điểm gửi yêu cầu.                              |
| `reviewed_by_user_id` | FK → `users.id`, cho phép null | Admin ra quyết định.                                |
| `reviewed_at`         | `DATETIME(3)`, cho phép null   | Thời điểm ra quyết định.                            |
| `decision_reason`     | `TEXT`, cho phép null          | Bắt buộc khi `REJECTED`: lý do của Admin, đã trim, 1 đến 4.000 code point. Khi `CANCELLED`: lý do hệ thống cố định. Null ở `PENDING` và `APPROVED`. Service kiểm tra quy tắc này, cột không có ràng buộc `CHECK`. |
| `created_at`          | `DATETIME(3)`, bắt buộc        | Thời điểm tạo bản ghi.                              |
| `updated_at`          | `DATETIME(3)`, bắt buộc        | Thời điểm cập nhật trạng thái gần nhất.             |

**Quy tắc**

- Yêu cầu đăng ký chỉ hợp lệ với ticket `ACCEPTED/OPEN` chưa có Agent phụ trách.
- Chỉ Agent đang hoạt động được gửi yêu cầu.
- Yêu cầu `PENDING` chưa phân công ticket và chưa cấp quyền xử lý.
- Cơ sở dữ liệu bảo đảm tối đa một yêu cầu `PENDING` cho mỗi cặp (ticket, Agent) và vẫn giữ các bản ghi lịch sử. SQL và schema cụ thể được duyệt riêng ở bước schema và migration.
- Chỉ Admin được duyệt hoặc từ chối yêu cầu đang chờ.
- Khi duyệt, giao ticket cho Agent gửi yêu cầu, chuyển yêu cầu sang `APPROVED` và tạo lịch sử phân công trong cùng giao dịch.
- Khi ticket đã được giao, yêu cầu đang chờ không được duyệt.
- Khi một yêu cầu được duyệt hoặc Admin phân công trực tiếp, các yêu cầu đang chờ khác đã mất điều kiện phải được hủy nhất quán.
- Yêu cầu bị từ chối hoặc hủy được lưu trong lịch sử.
- Khi gửi lại sau lần bị từ chối hoặc hủy, hệ thống có thể tạo bản ghi yêu cầu mới.

**Lý do tách khỏi bảng `tickets`**

Yêu cầu đăng ký phản ánh đề nghị nhận việc. Lưu riêng giúp chỉ các phân công đã có hiệu lực cấp quyền xử lý, đồng thời giữ lịch sử các yêu cầu cạnh tranh.

---

### 4.6 `ticket_assignment_history`

Lưu phân công ban đầu có hiệu lực trong MVP. Người phụ trách được lưu tại `tickets.assigned_agent_id`.

| Trường               | Kiểu / ràng buộc                               | Mô tả                                                                                  |
| -------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------- |
| `id`                 | `BIGINT UNSIGNED`, PK                          | Mã định danh bản ghi lịch sử phân công.                                                |
| `ticket_id`          | FK → `tickets.id`, bắt buộc                    | Ticket bị thay đổi phân công.                                                          |
| `previous_agent_id`  | FK → `users.id`, cho phép null                 | Agent trước khi thay đổi. Để `null` nếu trước đó chưa phân công.                       |
| `new_agent_id`       | FK → `users.id`, cho phép null                 | Agent sau khi thay đổi. Để `null` khi bỏ phân công.                                    |
| `changed_by_user_id` | FK → `users.id`, bắt buộc                      | Người thực hiện thay đổi.                                                              |
| `claim_request_id`   | FK → `ticket_claim_requests.id`, cho phép null | Yêu cầu đã duyệt dẫn đến phân công, nếu có.                                            |
| `source`             | Enum, bắt buộc                                 | `CLAIM_APPROVAL`, `ADMIN_DIRECT_ASSIGNMENT`, `ADMIN_REASSIGNMENT` hoặc `UNASSIGNMENT`. |
| `reason`             | `TEXT`, cho phép null                          | Giải thích vận hành tùy chọn.                                                          |
| `changed_at`         | `DATETIME(3)`, bắt buộc                        | Thời điểm thay đổi phân công.                                                          |

**Quy tắc**

- Phân công ban đầu tạo một bản ghi lịch sử. Trong MVP, nguồn là `CLAIM_APPROVAL` hoặc `ADMIN_DIRECT_ASSIGNMENT`. Đổi hoặc bỏ phân công nằm ngoài MVP.
- `tickets.assigned_agent_id` lưu phân công hiện tại. Bảng này lưu các thay đổi trước đó.
- Cập nhật người phụ trách và thêm lịch sử phải được commit trong cùng giao dịch.
- Phân công ban đầu có `previous_agent_id = null` và `new_agent_id` là ID Agent được giao. Các giá trị nguồn `ADMIN_REASSIGNMENT` và `UNASSIGNMENT` dành cho giai đoạn sau.
- Chỉ điền `claim_request_id` nếu phân công phát sinh từ việc duyệt yêu cầu đăng ký nhận.
- Bản ghi lịch sử phải khớp với phân công được lưu trên ticket. Dịch vụ kiểm tra điều kiện và cập nhật trong giao dịch để tránh xung đột.

**Nơi lưu phân công hiện tại**

MVP dùng `tickets.assigned_agent_id` làm nguồn duy nhất cho người phụ trách hiện tại. Bảng lịch sử bảo toàn dấu vết mà không cần truy vấn và đối chiếu nhiều bản ghi phân công đang hoạt động.

---

### 4.7 `ticket_messages`

Lưu phản hồi hiển thị cho Customer và ghi chú chỉ dành cho nhân viên.

| Trường           | Kiểu / ràng buộc            | Mô tả                                              |
| ---------------- | --------------------------- | -------------------------------------------------- |
| `id`             | `BIGINT UNSIGNED`, PK       | Mã định danh tin nhắn.                             |
| `ticket_id`      | FK → `tickets.id`, bắt buộc | Ticket liên quan.                                  |
| `author_user_id` | FK → `users.id`, bắt buộc   | Người viết tin nhắn.                               |
| `visibility`     | Enum, bắt buộc              | `PUBLIC` hoặc `INTERNAL`.                          |
| `body`           | `TEXT`, bắt buộc            | Nội dung tin nhắn.                                 |
| `created_at`     | `DATETIME(3)`, bắt buộc     | Thời điểm tạo.                                     |
| `updated_at`     | `DATETIME(3)`, bắt buộc     | Thời điểm sửa gần nhất, nếu cho phép sửa tin nhắn. |

**Quy tắc**

- Customer sở hữu ticket và nhân viên có quyền có thể xem phản hồi công khai.
- Chỉ Agent và Admin có quyền mới xem được ghi chú nội bộ.
- Customer không được tạo ghi chú nội bộ.
- Customer chỉ được phản hồi công khai trên ticket của mình khi quy trình cho phép. Ticket `CLOSED` không nhận tin nhắn mới từ Customer.
- Agent phải đang phụ trách ticket để thực hiện thao tác xử lý hoặc gửi phản hồi đủ điều kiện cho First Response SLA theo quy trình và quyền tương ứng.
- Tin nhắn công khai của Customer không hoàn tất First Response SLA.
- Ghi chú nội bộ, chuyển trạng thái, thay đổi phân công và thông báo tự động không hoàn tất First Response SLA.
- Lời nhắn yêu cầu bổ sung và tóm tắt xử lý được lưu dưới dạng tin nhắn `PUBLIC` trên ticket. Sự kiện chuyển trạng thái dùng `related_message_id` để tham chiếu bản ghi tin nhắn thay vì sao chép nội dung.

**Lý do tách bảng**

Mỗi ticket có thể có nhiều tin nhắn. Mỗi tin nhắn có tác giả, quyền xem, nội dung và thời điểm riêng. Lưu riêng giúp bảo vệ phạm vi công khai và nội bộ, đồng thời giữ lịch sử trao đổi.

Tệp đính kèm nằm ngoài MVP. Sau này có thể thêm bảng `ticket_attachments` và tham chiếu vùng lưu tệp mà vẫn giữ quy trình ticket cốt lõi.

---

### 4.8 `ticket_sla_cycles`

Theo dõi SLA của ticket được chấp nhận. Trong MVP, mỗi ticket được chấp nhận có đúng một chu kỳ First Response và một chu kỳ Resolution.

| Trường                  | Kiểu / ràng buộc                         | Mô tả                                                                                                       |
| ----------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `id`                    | `BIGINT UNSIGNED`, PK                    | Mã định danh chu kỳ SLA.                                                                                    |
| `ticket_id`             | FK → `tickets.id`, bắt buộc              | Ticket liên quan.                                                                                           |
| `sla_type`              | Enum, bắt buộc                           | `FIRST_RESPONSE` hoặc `RESOLUTION`.                                                                         |
| `cycle_number`          | Số nguyên dương, bắt buộc                | Số thứ tự chu kỳ theo loại SLA và ticket.                                                                   |
| `target_minutes`        | Số nguyên dương, bắt buộc                | Số phút mục tiêu được lưu cho chu kỳ.                                                                       |
| `started_at`            | `DATETIME(3)`, bắt buộc                  | Thời điểm bắt đầu chu kỳ SLA.                                                                               |
| `due_at`                | `DATETIME(3)`, bắt buộc                  | Thời hạn hiện tại, được cập nhật khi tiếp tục sau khoảng tạm dừng.                                          |
| `status`                | Enum, bắt buộc                           | `ACTIVE`, `PAUSED`, `MET`, `BREACHED` hoặc `CANCELLED`.                                                     |
| `completed_at`          | `DATETIME(3)`, cho phép null             | Thời điểm phản hồi hoặc xử lý xong thực tế, kể cả khi trễ hạn.                                              |
| `breached_at`           | `DATETIME(3)`, cho phép null             | Thời điểm đầu tiên ghi nhận vi phạm thời hạn, nếu có.                                                       |
| `qualifying_message_id` | FK → `ticket_messages.id`, cho phép null | Phản hồi công khai hợp lệ đầu tiên của Agent phụ trách, kể cả khi trễ hạn. Các chu kỳ Resolution để `null`. |
| `created_at`            | `DATETIME(3)`, bắt buộc                  | Thời điểm tạo bản ghi.                                                                                      |
| `updated_at`            | `DATETIME(3)`, bắt buộc                  | Thời điểm cập nhật theo dõi gần nhất.                                                                       |

**Ràng buộc duy nhất**

`UNIQUE (ticket_id, sla_type, cycle_number)`

**Quy tắc**

- Chỉ tạo chu kỳ SLA sau khi Admin chấp nhận ticket.
- Khi chấp nhận lần đầu, tạo:
  - Một chu kỳ `FIRST_RESPONSE` với `cycle_number = 1`.
  - Một chu kỳ `RESOLUTION` với `cycle_number = 1`.
- Cả hai chu kỳ bắt đầu ở thời điểm chấp nhận. Số phút mục tiêu được sao chép từ giá trị đã xác nhận trên ticket.
- First Response SLA hoàn tất khi có phản hồi công khai hợp lệ đầu tiên của Agent đang phụ trách. Tin nhắn Customer và ghi chú nội bộ không được tính.
- Ghi `completed_at` và `qualifying_message_id` của First Response đúng một lần, kể cả khi phản hồi đầu tiên đến trễ. Lời nhắn khi chuyển sang chờ được tính nếu đó là phản hồi hợp lệ đầu tiên.
- Resolution SLA hoàn tất khi ticket chuyển sang `RESOLVED`.
- MVP không mở lại ticket `RESOLVED` hoặc `CLOSED`. `cycle_number` là 1 cho cả hai loại SLA.
- Ticket bị từ chối không có chu kỳ SLA.
- Thời hạn SLA dùng đồng hồ 24/7. Hạn Resolution được kéo dài theo các khoảng tạm dừng đã kết thúc. Khi đang tạm dừng, đồng hồ không tiêu hao thời lượng mục tiêu.
- Dịch vụ chỉ cho phép tạm dừng hoặc tiếp tục chu kỳ Resolution hiện tại.
- `breached_at` giữ bằng chứng vi phạm SLA dù mục tiêu được hoàn thành sau đó. Hoàn thành trễ không xóa lịch sử vi phạm.
- `due_at` là deadline. `breached_at` là thời điểm hệ thống lần đầu phát hiện và ghi nhận vi phạm. Giá trị đã ghi được giữ nguyên.
- GET chỉ tính trạng thái SLA hiệu lực và không ghi dữ liệu.
- Vi phạm được ghi tại thao tác đánh giá chu kỳ SLA tương ứng, trong cùng giao dịch: phản hồi công khai đủ điều kiện hoàn tất First Response (gồm lời nhắn khi chuyển sang chờ và tóm tắt khi resolve), chuyển sang `WAITING_FOR_CUSTOMER` (đánh giá Resolution trước khi mở khoảng pause) và resolve (hoàn tất Resolution).
- Resolution có khoảng pause hợp lệ đang mở không phát sinh vi phạm chỉ vì đã qua `due_at` cũ. Nếu đã vi phạm trước khi pause, giữ `BREACHED` và bằng chứng vi phạm.
- Resume đóng khoảng pause, gia hạn `due_at` theo thời lượng đã chờ và giữ `breached_at` đã có.

**Lý do tách bảng**

Việc theo dõi SLA cần tính thời hạn, ghi kết quả đạt hoặc vi phạm, giữ lịch sử các khoảng tạm dừng của Resolution. Chỉ lưu `first_response_due_at` và `resolution_due_at` trực tiếp trên ticket sẽ khó biểu diễn đầy đủ lịch sử chu kỳ.

---

### 4.9 `ticket_sla_pauses`

Lưu từng khoảng tạm dừng và tiếp tục của Resolution SLA.

| Trường         | Kiểu / ràng buộc                      | Mô tả                                                     |
| -------------- | ------------------------------------- | --------------------------------------------------------- |
| `id`           | `BIGINT UNSIGNED`, PK                 | Mã định danh khoảng tạm dừng.                             |
| `sla_cycle_id` | FK → `ticket_sla_cycles.id`, bắt buộc | Chu kỳ Resolution SLA được tạm dừng.                      |
| `paused_at`    | `DATETIME(3)`, bắt buộc               | Thời điểm bắt đầu tạm dừng.                               |
| `resumed_at`   | `DATETIME(3)`, cho phép null          | Thời điểm tiếp tục. Để `null` khi khoảng tạm dừng còn mở. |
| `created_at`   | `DATETIME(3)`, bắt buộc               | Thời điểm tạo bản ghi.                                    |
| `updated_at`   | `DATETIME(3)`, bắt buộc               | Thời điểm cập nhật khoảng tạm dừng gần nhất.              |

**Quy tắc**

- Chỉ chu kỳ SLA `RESOLUTION` có khoảng tạm dừng.
- Khi chuyển sang `WAITING_FOR_CUSTOMER`, tạo khoảng tạm dừng cho chu kỳ Resolution hiện tại.
- Khi từ `WAITING_FOR_CUSTOMER` về `IN_PROGRESS`, đóng khoảng tạm dừng đang mở và kéo dài thời hạn theo thời lượng đã tạm dừng.
- Thời điểm tiếp tục phải bằng hoặc sau thời điểm bắt đầu tạm dừng.
- Mỗi chu kỳ Resolution SLA đang hoạt động chỉ có tối đa một khoảng tạm dừng chưa đóng.
- First Response SLA không có khoảng tạm dừng.

Quy tắc chỉ có một khoảng tạm dừng chưa đóng liên quan đến nhiều dòng. Dịch vụ thực thi bằng giao dịch và khóa phù hợp, kết hợp với ràng buộc cơ sở dữ liệu mà mô hình hỗ trợ.

**Lý do tách bảng**

Ticket có thể chờ Customer nhiều lần. Chỉ một trường `resolution_sla_paused_at` sẽ không lưu đủ các khoảng tạm dừng để tính lại thời hạn và giải thích kết quả SLA.

---

### 4.10 `ticket_events`

Lưu sự kiện nghiệp vụ của ticket và dòng thời gian hiển thị cho người có quyền.

| Trường               | Kiểu / ràng buộc                         | Mô tả                                                            |
| -------------------- | ---------------------------------------- | ---------------------------------------------------------------- |
| `id`                 | `BIGINT UNSIGNED`, PK                    | Mã định danh sự kiện.                                            |
| `ticket_id`          | FK → `tickets.id`, bắt buộc              | Ticket bị tác động bởi sự kiện.                                  |
| `actor_user_id`      | FK → `users.id`, cho phép null           | Người thực hiện thao tác. Để `null` nếu hệ thống tự tạo sự kiện. |
| `event_type`         | Enum hoặc chuỗi được kiểm soát, bắt buộc | Mã sự kiện nghiệp vụ.                                            |
| `visibility`         | Enum, bắt buộc                           | `CUSTOMER_VISIBLE` hoặc `STAFF_ONLY`.                            |
| `related_message_id` | FK → `ticket_messages.id`, cho phép null | Tin nhắn liên quan đến sự kiện, nếu có.                          |
| `before_data`        | JSON, cho phép null                      | Trạng thái liên quan trước thao tác.                             |
| `after_data`         | JSON, cho phép null                      | Trạng thái liên quan sau thao tác.                               |
| `metadata`           | JSON, cho phép null                      | Ngữ cảnh bổ sung ở dạng có cấu trúc.                             |
| `created_at`         | `DATETIME(3)`, bắt buộc                  | Thời điểm sự kiện.                                               |

Các loại sự kiện đề xuất gồm:

- `TICKET_CREATED`
- `INTAKE_ACCEPTED`
- `INTAKE_REJECTED`
- `INTAKE_ADJUSTED`
- `CLAIM_REQUESTED`
- `CLAIM_APPROVED`
- `CLAIM_REJECTED`
- `CLAIM_CANCELLED`
- `TICKET_ASSIGNED`
- `STATUS_CHANGED`
- `PRIORITY_CHANGED`
- `PUBLIC_REPLY_ADDED`
- `INTERNAL_NOTE_ADDED`
- `SLA_PAUSED`
- `SLA_RESUMED`
- `SLA_BREACHED`
- `TICKET_RESOLVED`
- `TICKET_CLOSED`

Dịch vụ và kiểm thử phải dùng nhất quán enum hoặc danh sách giá trị được quản lý.

**Quy tắc**

- Khi có sự kiện tương ứng, tạo sự kiện trong cùng giao dịch với thao tác quan trọng của ticket.
- Trong vận hành thông thường, sự kiện ticket chỉ ghi thêm. Giữ nội dung lịch sử như lúc ghi.
- Không lưu mật khẩu, bản băm mật khẩu, bí mật hoặc thông tin cá nhân không cần thiết trong dữ liệu JSON.
- Sự kiện `CUSTOMER_VISIBLE` chỉ chứa thông tin mà người yêu cầu được phép xem. Dòng thời gian công khai không chứa ghi chú nội bộ hay dữ liệu vận hành chỉ dành cho nhân viên.
- Quyền xem sự kiện độc lập với quyền xem tin nhắn. Bản ghi tin nhắn lưu nội dung chính thức, còn sự kiện ghi nhận việc thêm tin nhắn.
- Giữ các trường cần truy vấn hoặc lọc thường xuyên trong mô hình quan hệ, thay vì chuyển chúng vào JSON sự kiện.

**Mức hiển thị theo loại sự kiện**

| `eventType` | `visibility` | Trường trả cho Customer sở hữu | Trường trả cho Agent được giao và Admin |
| --- | --- | --- | --- |
| `TICKET_CREATED`, `INTAKE_REJECTED`, `SLA_PAUSED`, `SLA_RESUMED` | `CUSTOMER_VISIBLE` | `id`, `eventType`, `createdAt` | Như Customer |
| `INTAKE_ACCEPTED`, `INTAKE_ADJUSTED`, `TICKET_CLOSED` | `CUSTOMER_VISIBLE` | `id`, `eventType`, `createdAt`, thêm `beforeStatus`, `afterStatus` nếu có | Như Customer |
| `STATUS_CHANGED`, `PUBLIC_REPLY_ADDED`, `TICKET_RESOLVED` | `CUSTOMER_VISIBLE` | `id`, `eventType`, `createdAt`, thêm `beforeStatus`, `afterStatus` nếu có và `relatedMessageId` của tin nhắn công khai | Như Customer |
| `CLAIM_REQUESTED`, `CLAIM_APPROVED`, `CLAIM_REJECTED`, `CLAIM_CANCELLED`, `TICKET_ASSIGNED`, `SLA_BREACHED` | `STAFF_ONLY` | Không trả, không tính vào `total` | `id`, `eventType`, `createdAt` |
| `INTERNAL_NOTE_ADDED` | `STAFF_ONLY` | Không trả, không tính vào `total` | `id`, `eventType`, `createdAt`, `relatedMessageId` |

`PRIORITY_CHANGED` không phát trong MVP. API không trả thô `before_data`, `after_data`, `metadata` hoặc `actor_user_id`.

**Lý do tách bảng**

Ngoài các trường hiện tại, hệ thống cần lưu lịch sử thao tác quan trọng. Dòng thời gian riêng cho biết ai đã đổi gì, khi nào, cùng các giá trị trước và sau.

---

### 4.11 `user_notifications`

Lưu thông báo trong ứng dụng theo từng người dùng.

| Trường              | Kiểu / ràng buộc                         | Mô tả                                                                                        |
| ------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| `id`                | `BIGINT UNSIGNED`, PK                    | Mã định danh thông báo.                                                                      |
| `recipient_user_id` | FK → `users.id`, bắt buộc                | Người nhận thông báo.                                                                        |
| `ticket_id`         | FK → `tickets.id`, cho phép null         | Ticket liên quan, nếu thông báo đề cập đến ticket.                                           |
| `event_type`        | Chuỗi được kiểm soát hoặc enum, bắt buộc | Nhóm thông báo.                                                                              |
| `title`             | `VARCHAR(180)`, bắt buộc                 | Tiêu đề ngắn.                                                                                |
| `body`              | `TEXT`, bắt buộc                         | Nội dung thông báo dùng để hiển thị.                                                         |
| `payload`           | JSON, cho phép null                      | Chi tiết có cấu trúc lưu nội bộ, chẳng hạn đề xuất, giá trị chính thức và lý do điều chỉnh. API không trả trường này. |
| `read_at`           | `DATETIME(3)`, cho phép null             | Thời điểm người nhận đọc thông báo.                                                          |
| `created_at`        | `DATETIME(3)`, bắt buộc                  | Thời điểm tạo thông báo.                                                                     |

**Quy tắc**

- Mỗi thông báo thuộc đúng một người nhận.
- Người dùng chỉ được đọc hoặc đánh dấu đã đọc thông báo của mình.
- Tạo thông báo trong ứng dụng cho Customer khi Admin chấp nhận hoặc từ chối, khi Agent yêu cầu bổ sung thông tin và khi Admin đóng ticket.
- Nếu Priority hoặc SLA thay đổi, thông báo nêu đề xuất gốc, giá trị chính thức, lý do và thời điểm quyết định. Hệ thống báo ngay cho Customer. Quy trình không yêu cầu Customer duyệt thêm.
- Khi Admin từ chối claim, tạo một thông báo `CLAIM_REJECTED` cho Agent gửi yêu cầu. Nội dung là câu chung, không chép `decisionReason`, tiêu đề hoặc mô tả ticket. Agent xem lý do qua `GET /me/claim-requests` theo quyền.
- Phân công trực tiếp hoặc duyệt claim tạo đúng một thông báo `TICKET_ASSIGNED` cho Agent được giao, không có thông báo duyệt claim riêng. Nội dung không chép tiêu đề hoặc mô tả ticket.
- Claim bị `CANCELLED` do phân công không tạo thông báo.
- Khi Agent đưa ticket vào `WAITING_FOR_CUSTOMER`, tạo một thông báo `INFO_REQUESTED` cho Customer gửi ticket. Tiêu đề là `Yêu cầu hỗ trợ cần bổ sung thông tin`, nội dung là `Ticket #<id> cần bạn bổ sung thông tin. Vui lòng xem lời nhắn trên ticket.`. Không chép nội dung lời nhắn vào `title`, `body` hay `payload`. Customer đọc lời nhắn qua tin nhắn công khai của ticket.
- Khi Admin đóng ticket, tạo một thông báo `TICKET_CLOSED` cho Customer gửi ticket. Tiêu đề là `Ticket đã đóng`, nội dung là `Ticket #<id> đã được xử lý xong. Xem tóm tắt trong ticket.`. Không chép tóm tắt của Agent vào `title`, `body` hay `payload`. Customer đọc tóm tắt qua tin nhắn công khai của ticket.
- Hai loại `INFO_REQUESTED` và `TICKET_CLOSED` hiện lưu `payload = null`. `user_notifications.event_type` là nhóm hiển thị riêng, không trùng danh sách `ticket_events.event_type`: bước chờ Customer ghi sự kiện `STATUS_CHANGED`, không có sự kiện ticket `INFO_REQUESTED`.
- Customer xem tóm tắt công khai ở `RESOLVED`. Thông báo hoàn tất được tạo ở `CLOSED` và dẫn đến ticket.
- Khi quy trình yêu cầu chắc chắn có thông báo, việc tạo thông báo và ghi quyết định nghiệp vụ phải nằm trong cùng giao dịch.
- Dữ liệu thông báo phục vụ hiển thị. Bản ghi xét duyệt, ticket và sự kiện là nguồn chính thức của trạng thái nghiệp vụ.
- Thông báo chỉ có thể liên kết đến ticket mà người nhận được phép truy cập. Khi đọc, trả `ticketId = null` nếu lúc đó người nhận không còn quyền xem, và trả lại ID nếu quyền được khôi phục. Dữ liệu đã lưu giữ nguyên.

**Lý do tách bảng**

Một sự kiện nghiệp vụ có thể thông báo cho nhiều người. Lưu riêng cho từng người nhận giúp ghi đúng trạng thái đọc của từng người.

Email, SMS và các kênh gửi ra ngoài nằm ngoài MVP. Có thể bổ sung sau mà vẫn giữ vai trò của bảng thông báo trong ứng dụng.

---

### 4.12 `audit_logs`

Lưu các thay đổi quản trị toàn hệ thống không thuộc dòng thời gian của riêng một ticket.

| Trường          | Kiểu / ràng buộc                              | Mô tả                                                                                        |
| --------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `id`            | `BIGINT UNSIGNED`, PK                         | Mã định danh bản ghi kiểm toán.                                                              |
| `actor_user_id` | FK → `users.id`, cho phép null                | Admin hoặc hệ thống thực hiện. Để `null` khi sự kiện hệ thống không do người dùng thực hiện. |
| `action`        | Chuỗi được kiểm soát hoặc enum, bắt buộc      | Mã thao tác.                                                                                 |
| `target_type`   | `VARCHAR(80)`, bắt buộc                       | Loại đối tượng, chẳng hạn `USER` hoặc `SLA_POLICY`.                                          |
| `target_id`     | Biểu diễn dạng chuỗi hoặc số nguyên, bắt buộc | Mã bản ghi bị tác động.                                                                      |
| `before_data`   | JSON, cho phép null                           | Giá trị liên quan trước khi đổi.                                                             |
| `after_data`    | JSON, cho phép null                           | Giá trị liên quan sau khi đổi.                                                               |
| `created_at`    | `DATETIME(3)`, bắt buộc                       | Thời điểm ghi nhật ký.                                                                       |

Các thao tác đề xuất ghi nhật ký gồm:

- Tạo, vô hiệu hóa, kích hoạt lại tài khoản và thay đổi vai trò.
- Tạo, sửa, kích hoạt và vô hiệu hóa chính sách SLA.
- Các thay đổi quản trị toàn hệ thống khác được đưa vào MVP.

**Quy tắc**

- Nhật ký kiểm toán chỉ ghi thêm.
- Không lưu mật khẩu, bản băm mật khẩu, bí mật hoặc dữ liệu cá nhân không liên quan trong JSON kiểm toán.
- Thay đổi chính sách không tự sửa số phút đã xác nhận trên ticket được chấp nhận.
- Cặp `target_type` và `target_id` có thể tham chiếu nhiều loại bảng, nên ứng dụng phải kiểm tra đối tượng tồn tại và đúng loại trước khi ghi nhật ký.
- Sự kiện của từng ticket thuộc `ticket_events`. Thay đổi quản trị toàn hệ thống thuộc `audit_logs`. Chỉ ghi cùng một thao tác ở cả hai nơi khi có lý do rõ ràng.

**Lý do tách khỏi `ticket_events`**

Thay đổi chính sách hoặc vai trò có thể không gắn với một ticket. Nhật ký quản trị phục vụ kiểm toán toàn hệ thống. Dòng thời gian ticket phục vụ việc theo dõi từng ticket theo quyền, gồm phần được phép hiển thị cho Customer.

---

### 4.13 `projects`

Lưu dự án phần mềm do công ty gia công cho Customer.

| Trường              | Kiểu / ràng buộc                     | Mô tả                                                                                   |
| ------------------- | ------------------------------------ | --------------------------------------------------------------------------------------- |
| `id`                | `BIGINT UNSIGNED`, PK                | Mã định danh dự án.                                                                     |
| `code`              | `VARCHAR(64)`, bắt buộc, duy nhất    | Mã công ty cấp cho Customer. Mỗi mã đại diện cho một dự án và được nhập khi tạo ticket. |
| `name`              | `VARCHAR(200)`, bắt buộc             | Tên dự án.                                                                              |
| `customer_id`       | FK → `users.id`, bắt buộc            | Customer mà công ty đã gia công phần mềm cho.                                           |
| `completed_at`      | `DATETIME(3)`, cho phép null         | Thời điểm hoàn thành, khi có dữ liệu.                                                   |
| `handed_over_at`    | `DATETIME(3)`, cho phép null         | Thời điểm bàn giao, khi có dữ liệu.                                                     |
| `support_policy_id` | FK → `support_policies.id`, bắt buộc | Chính sách hỗ trợ áp dụng cho dự án.                                                    |

Trong MVP, một Customer có thể có nhiều dự án và mỗi dự án thuộc một Customer. Mỗi dự án có thể có nhiều ticket. Hoàn thành và bàn giao là hai mốc riêng. Admin quản lý hồ sơ dự án. Truy vấn cho Customer được lọc theo danh tính đã xác thực.

### 4.14 `support_policies`

Lưu các điều khoản hỗ trợ có thể áp dụng chung cho nhiều dự án. Backend dùng chính sách áp dụng để kiểm tra điều kiện hỗ trợ. Admin dùng chính sách đó để xem xét sự cố mô tả trong ticket.

| Trường                   | Kiểu / ràng buộc               | Mô tả                                        |
| ------------------------ | ------------------------------ | -------------------------------------------- |
| `id`                     | `BIGINT UNSIGNED`, PK          | Mã định danh chính sách hỗ trợ.              |
| `name`                   | `VARCHAR(120)`, bắt buộc       | Tên chính sách hỗ trợ.                       |
| `coverage_scope`         | `TEXT`, bắt buộc               | Phạm vi bảo trì và các nhóm lỗi được hỗ trợ. |
| `exclusions`             | `TEXT`, cho phép null          | Các trường hợp loại trừ bổ sung.             |
| `warranty_duration_days` | Số nguyên dương, cho phép null | Số ngày bảo hành khi chính sách có quy định. |
| `status`                 | Enum, bắt buộc                 | `ACTIVE` hoặc `INACTIVE`.                    |

Nhiều dự án có thể tham chiếu cùng một chính sách. Backend kiểm tra dự án đã bàn giao và chính sách đang hoạt động. Nếu có `warranty_duration_days`, thời hạn bảo hành tính từ `projects.handed_over_at`. Nếu để trống, backend không tự chặn theo hạn bảo hành. `sla_policies` quy định thời lượng SLA theo Priority.

---

## 5. Quan hệ và số lượng bản ghi

Các quy tắc sau bổ sung cho sơ đồ thực thể và quan hệ.

### 5.1 Người dùng và ticket

- Một Customer có thể gửi nhiều ticket.
- Mỗi ticket có một người yêu cầu.
- Người gửi yêu cầu phải là Customer đủ điều kiện theo vai trò và trạng thái tài khoản hiện tại.
- Trong MVP, Customer tự gửi yêu cầu nên người tạo ticket và người yêu cầu là cùng một người.
- Mỗi ticket có tối đa một Agent đang phụ trách.
- Một Agent có thể phụ trách nhiều ticket.

### 5.2 Ticket và bản ghi xét duyệt

- Mỗi ticket có đúng một bản ghi xét duyệt trong MVP.
- Ticket mới và bản ghi xét duyệt phải được tạo trong cùng giao dịch.
- Giá trị đề xuất ban đầu được giữ nguyên sau khi có quyết định.
- Giá trị chính thức chỉ được gán cho ticket khi được chấp nhận.
- Từ chối ticket không tạo lịch sử phân công hoặc chu kỳ SLA theo luồng chấp nhận thông thường.
- Các trường quyết định xét duyệt phải khớp với trạng thái ticket sau mỗi giao dịch hoàn tất.

### 5.3 Ticket và yêu cầu đăng ký nhận

- Một ticket có thể có nhiều yêu cầu đăng ký nhận, gồm nhiều yêu cầu cùng đang chờ.
- Mỗi yêu cầu do một Agent gửi.
- Yêu cầu đang chờ chưa cấp quyền phụ trách hoặc xử lý.
- Dù có nhiều yêu cầu, mỗi thời điểm ticket chỉ có tối đa một người phụ trách.
- Duyệt yêu cầu, phân công, hủy yêu cầu cạnh tranh, ghi lịch sử phân công và sự kiện phải nhất quán trong giao dịch an toàn khi có thao tác đồng thời.

### 5.4 Ticket và tin nhắn

- Một ticket có thể có nhiều tin nhắn.
- Mỗi tin nhắn có một người viết và một mức hiển thị.
- Phản hồi công khai và ghi chú nội bộ là hai mức hiển thị của tin nhắn. Trạng thái xử lý được lưu riêng trên ticket.
- First Response SLA chỉ hoàn tất khi Agent đang phụ trách gửi phản hồi công khai hợp lệ theo quy trình. Phản hồi của Customer và ghi chú nội bộ không được tính.

### 5.5 Ticket và chu kỳ SLA

- Ticket chưa có chu kỳ SLA trước khi được chấp nhận.
- Khi chấp nhận, tạo chu kỳ First Response và Resolution ban đầu.
- Trong MVP, mỗi ticket đã được chấp nhận có đúng một chu kỳ First Response và một chu kỳ Resolution.
- Mỗi chu kỳ Resolution có thể có nhiều khoảng tạm dừng.
- Khoảng tạm dừng thuộc một chu kỳ SLA cụ thể để khi tính thời gian không gộp các lần xử lý khác nhau.

### 5.6 Ticket, sự kiện và thông báo

- Sự kiện ticket mô tả hoạt động nghiệp vụ quan trọng trên ticket.
- Thông báo được gửi theo từng người nhận và có trạng thái đọc riêng.
- Dữ liệu thông báo có thể ghi lại chi tiết quyết định tại thời điểm gửi. Bản ghi nghiệp vụ tương ứng vẫn là nguồn chính thức.
- Backend kiểm tra quyền truy cập của người nhận trước khi hiển thị liên kết hoặc chi tiết ticket trong thông báo.

---

## 6. Định nghĩa enum

Cơ sở dữ liệu và ứng dụng dùng cùng giá trị enum. Dùng đúng mã trạng thái đã định thay cho các nhãn chung như “đang chờ”, “mở” hoặc “đã xong”.

| Enum                     | Giá trị được phép                                                                 |
| ------------------------ | --------------------------------------------------------------------------------- |
| `UserRole`               | `CUSTOMER`, `AGENT`, `ADMIN`                                                      |
| `UserStatus`             | `ACTIVE`, `INACTIVE`                                                              |
| `TicketIntakeStatus`     | `PENDING_REVIEW`, `ACCEPTED`, `REJECTED`                                          |
| `TicketProcessingStatus` | `OPEN`, `IN_PROGRESS`, `WAITING_FOR_CUSTOMER`, `RESOLVED`, `CLOSED`               |
| `TicketPriority`         | `LOW`, `MEDIUM`, `HIGH`, `URGENT`                                                 |
| `ClaimRequestStatus`     | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`                                    |
| `AssignmentSource`       | `CLAIM_APPROVAL`, `ADMIN_DIRECT_ASSIGNMENT`, `ADMIN_REASSIGNMENT`, `UNASSIGNMENT` |
| `MessageVisibility`      | `PUBLIC`, `INTERNAL`                                                              |
| `SlaType`                | `FIRST_RESPONSE`, `RESOLUTION`                                                    |
| `SlaCycleStatus`         | `ACTIVE`, `PAUSED`, `MET`, `BREACHED`, `CANCELLED`                                |
| `SlaPolicyStatus`        | `ACTIVE`, `INACTIVE`                                                              |
| `TicketEventVisibility`  | `CUSTOMER_VISIBLE`, `STAFF_ONLY`                                                  |

Hoàn tất trước hoặc đúng `due_at` là `MET`. Sau hạn, chu kỳ là `BREACHED`. Khi hoàn tất trễ, giữ `BREACHED` và ghi `completed_at`. Nếu quá hạn mà chưa hoàn tất, `completed_at` còn trống. `breached_at` ghi thời điểm đầu tiên phát hiện vi phạm và được giữ nguyên.

---

## 7. Ràng buộc nghiệp vụ quan trọng

Áp dụng ràng buộc ở cơ sở dữ liệu khi có thể. Dịch vụ backend thực thi các điều kiện liên quan đến nhiều bảng hoặc chuyển trạng thái.

### 7.1 Ràng buộc xét duyệt

Với mỗi ticket:

- `PENDING_REVIEW` chưa có Priority, chính sách SLA, số phút mục tiêu chính thức, thời điểm chấp nhận, trạng thái xử lý hoặc phân công.
- `REJECTED` không có giá trị vận hành chính thức, trạng thái xử lý, phân công hoặc chu kỳ SLA.
- `ACCEPTED` phải có người và thời điểm xét duyệt. Priority và mục tiêu chính thức phải hợp lệ, `accepted_at` phải có giá trị và `processing_status` phải được khởi tạo là `OPEN`.

Bản ghi xét duyệt giữ đề xuất ban đầu ở mọi kết quả.

### 7.2 Ràng buộc phân công

- Mỗi ticket có tối đa một Agent đang phụ trách.
- Người được giao phải là Agent đang hoạt động.
- Yêu cầu đăng ký đang chờ chưa tạo phân công.
- Chỉ Admin được duyệt yêu cầu đang chờ hoặc phân công trực tiếp khi ticket ở `ACCEPTED/OPEN` và chưa có người phụ trách tại lúc thao tác.
- Phân công trực tiếp và duyệt đăng ký phải dùng giao dịch an toàn khi có thao tác đồng thời.
- Phân công ban đầu cập nhật người phụ trách và thêm lịch sử trong cùng giao dịch. Sau đó không đổi Agent trong MVP.

### 7.3 Ràng buộc SLA

- SLA bắt đầu tại lúc Admin chấp nhận ticket.
- Thời gian chờ xét duyệt được theo dõi riêng với SLA xử lý.
- Ticket bị từ chối không bắt đầu tính SLA.
- Tính hạn từ số phút thực tế Admin đã xác nhận và lưu trên ticket. Khi tạo chu kỳ, sao chép từ giá trị chính thức này, kể cả khi Admin duyệt mốc đề xuất khác mặc định.
- First Response SLA chỉ hoàn tất khi ghi nhận phản hồi công khai hợp lệ từ Agent được giao.
- Resolution SLA tạm dừng ở `WAITING_FOR_CUSTOMER` và tiếp tục khi ticket trở về `IN_PROGRESS`.
- Khoảng tạm dừng không thể thuộc chu kỳ First Response.
- Chu kỳ Resolution hoàn tất khi ticket chuyển sang `RESOLVED`.
- Chỉ Agent đang phụ trách chuyển `IN_PROGRESS → RESOLVED` với tóm tắt công khai. Chỉ Admin đóng ticket đã `RESOLVED`.
- Ticket bị từ chối hoặc đang chờ xét duyệt không có chu kỳ mới.

### 7.4 Ràng buộc tin nhắn và quyền xem

- Customer chỉ xem ticket mà mình là người yêu cầu.
- Customer không đọc được tin nhắn `INTERNAL`.
- Customer không đọc được sự kiện ticket `STAFF_ONLY`.
- Backend kiểm tra quyền trước khi trả nội dung nội bộ, kể cả khi người dùng biết ID ticket hoặc tin nhắn.
- Agent được giao ticket vẫn phải tuân thủ quy trình và các quy tắc chuyển trạng thái.

### 7.5 Ràng buộc lịch sử và kiểm toán

- Thay đổi trạng thái quan trọng và sự kiện liên quan cùng thành công hoặc thất bại trong một giao dịch.
- Thông báo bắt buộc phải được commit trong cùng giao dịch với cập nhật nghiệp vụ và sự kiện liên quan.
- Giữ bản ghi lịch sử khi tài khoản bị vô hiệu hóa.
- Thay đổi chính sách của Admin phải đối chiếu được và không tự cập nhật giá trị SLA của ticket trong lịch sử.

---

## 8. Yêu cầu giao dịch

Mô hình cơ sở dữ liệu cần kết hợp với giao dịch và cơ chế khóa phù hợp để bảo vệ các thao tác nhiều bước dưới đây.

### 8.1 Customer gửi ticket

Trong cùng một giao dịch:

1. Kiểm tra người dùng đã xác thực có quyền tạo ticket.
2. Kiểm tra mã dự án bắt buộc và tra theo `projects.code` cùng `projects.customer_id` lấy từ danh tính Customer đã xác thực. Nếu không có kết quả trong phạm vi đó, trả lỗi mã dự án không hợp lệ. Nếu có kết quả, kiểm tra điều kiện hỗ trợ trước khi tiếp tục.
3. Tìm chính sách đang hoạt động theo Priority đề xuất, kiểm từng mốc theo tập số phút sinh từ 41 mức phần trăm và lưu số phút Customer thực sự gửi.
4. Tạo ticket với `project_id` lấy từ bản ghi dự án đã kiểm tra và `intake_status = PENDING_REVIEW`. Để trạng thái xử lý và các trường vận hành chính thức là `null`.
5. Tạo bản ghi `ticket_intake_reviews` theo quan hệ một-một.
6. Tạo sự kiện `TICKET_CREATED` với quyền xem phù hợp.
7. Commit giao dịch.

Tại bước này chưa tạo chu kỳ SLA xử lý.

### 8.2 Admin chấp nhận hoặc điều chỉnh rồi chấp nhận

Trong cùng một giao dịch:

1. Khóa ticket và bản ghi xét duyệt hoặc dùng cơ chế tương đương để cập nhật tuần tự an toàn.
2. Kiểm tra ticket vẫn ở `PENDING_REVIEW`.
3. Kiểm tra sự cố thuộc phạm vi hỗ trợ của dự án, Priority cuối cùng và chính sách SLA áp dụng.
4. Đọc cấu hình hoạt động của Priority cuối trong giao dịch. Nếu thiếu cấu hình, dừng Accept trước khi ghi quyết định hoặc tạo SLA. Nếu giữ Priority và đề xuất vẫn hợp lệ, Admin có thể duyệt đề xuất. Nếu Admin bác đề xuất, đổi Priority hoặc đề xuất hết hợp lệ vì đổi chính sách, dùng cặp mặc định hiện hành của Priority cuối cùng. Lưu số phút xác nhận và ghi lý do nếu giá trị thay đổi.
5. Ghi Priority, chính sách, cặp mốc chính thức, `accepted_at`, `intake_status = ACCEPTED` và trạng thái ban đầu `processing_status = OPEN`.
6. Ghi Admin và thời điểm quyết định trong bản ghi xét duyệt.
7. Ghi `INTAKE_ACCEPTED` hoặc `INTAKE_ADJUSTED` vào `ticket_events`, gồm đề xuất gốc, giá trị chính thức và giải thích điều chỉnh nếu có.
8. Tạo chu kỳ First Response và Resolution đầu tiên với cùng thời điểm chấp nhận và số phút mục tiêu đã xác nhận.
9. Tạo thông báo bắt buộc trong ứng dụng cho Customer. Nếu có điều chỉnh, nêu đề xuất, giá trị chính thức, lý do và chi tiết quyết định.
10. Commit giao dịch.

**Yêu cầu:** Chỉ báo thành công khi lưu được cập nhật nghiệp vụ, lịch sử, chu kỳ SLA và thông báo bắt buộc.

### 8.3 Admin từ chối ticket

Trong cùng một giao dịch:

1. Khóa ticket và bản ghi xét duyệt, bảo đảm ticket vẫn ở `PENDING_REVIEW`.
2. Kiểm tra lý do từ chối có nội dung.
3. Đặt `intake_status = REJECTED`. Giữ giá trị vận hành chính thức, trạng thái xử lý và phân công là `null`.
4. Ghi Admin và thời điểm quyết định.
5. Tạo sự kiện `INTAKE_REJECTED` và thông báo bắt buộc cho Customer.
6. Commit giao dịch.

Luồng này không tạo chu kỳ SLA hoặc bản ghi phân công.

### 8.4 Agent đăng ký nhận ticket chưa có người phụ trách

Trong cùng một giao dịch:

1. Khóa hoặc kiểm tra lại ticket.
2. Kiểm tra `intake_status = ACCEPTED`, `processing_status = OPEN` và `assigned_agent_id = null`.
3. Kiểm tra người đăng ký là Agent đang hoạt động.
4. Tạo bản ghi yêu cầu ở `PENDING`.
5. Tạo sự kiện ticket `CLAIM_REQUESTED`.
6. Commit giao dịch.

Yêu cầu đang chờ chưa cấp quyền xử lý ticket cho Agent.

### 8.5 Admin duyệt yêu cầu đăng ký nhận

Trong cùng một giao dịch:

1. Khóa ticket. Ticket không tồn tại trả `404 NOT_FOUND`.
2. Khóa bản ghi đăng ký với điều kiện `id` và `ticket_id`. Yêu cầu không tồn tại hoặc thuộc ticket khác trả `404 NOT_FOUND`.
3. Kiểm tra ticket chưa có người phụ trách. Nếu đã có, trả `409 ALREADY_ASSIGNED`, kể cả khi yêu cầu đã không còn `PENDING` vì thao tác khác đã phân công trước.
4. Kiểm tra yêu cầu vẫn ở `PENDING` và ticket vẫn ở `ACCEPTED/OPEN`. Nếu không, trả `409 STATE_CONFLICT`.
5. Khóa chia sẻ dòng user của Agent đăng ký và kiểm tra Agent đang hoạt động. Nếu không, trả `422 INVALID_AGENT`, rollback toàn bộ giao dịch và giữ yêu cầu ở `PENDING` để Admin xử lý (ví dụ từ chối).
6. Gán `tickets.assigned_agent_id` bằng ID Agent đăng ký.
7. Đặt yêu cầu thành `APPROVED` và ghi Admin xét duyệt cùng thời điểm. Bước này luôn trước bước hủy yêu cầu cạnh tranh.
8. Hủy mọi yêu cầu cạnh tranh còn `PENDING` trên ticket vì ticket đã có người phụ trách. Mỗi yêu cầu bị hủy ghi `decision_reason` là `Ticket đã được phân công cho Agent khác.`.
9. Thêm bản ghi `ticket_assignment_history` với `source = CLAIM_APPROVAL` và `claim_request_id` là yêu cầu được duyệt.
10. Thêm các sự kiện `STAFF_ONLY` theo thứ tự: `CLAIM_APPROVED`, `TICKET_ASSIGNED`, rồi một `CLAIM_CANCELLED` cho từng yêu cầu bị hủy.
11. Tạo đúng một thông báo `TICKET_ASSIGNED` cho Agent được duyệt. Không tạo thông báo riêng cho claim được duyệt hoặc claim bị hủy.
12. Commit giao dịch.

Thứ tự kiểm tra ở các bước 1 đến 5 là thứ tự ưu tiên lỗi. Bên thua cuộc đua với thao tác phân công khác nhận `ALREADY_ASSIGNED` trước `STATE_CONFLICT`. Lỗi ở bất kỳ bước ghi bắt buộc nào làm rollback cả giao dịch và giữ nguyên phân công hiện tại.

**Khi từ chối claim**, trong cùng một giao dịch:

1. Khóa ticket. Ticket không tồn tại trả `404 NOT_FOUND`.
2. Khóa bản ghi đăng ký với điều kiện `id` và `ticket_id`. Yêu cầu không tồn tại hoặc thuộc ticket khác trả `404 NOT_FOUND`.
3. Kiểm tra yêu cầu vẫn ở `PENDING`. Nếu không, trả `409 STATE_CONFLICT`. Không kiểm tra trạng thái hay người phụ trách của ticket.
4. Đặt yêu cầu thành `REJECTED`, ghi Admin, thời điểm và `decision_reason` bắt buộc (đã trim, 1 đến 4.000 code point). Thiếu hoặc rỗng trả `422 VALIDATION_ERROR` trước khi mở giao dịch.
5. Thêm sự kiện `CLAIM_REJECTED` (`STAFF_ONLY`, không chứa `decision_reason`) và thông báo `CLAIM_REJECTED` cho Agent gửi yêu cầu, nội dung `Yêu cầu nhận ticket của bạn đã bị từ chối.`. Không ghi bảng `tickets`.
6. Commit giao dịch. Nếu ghi sự kiện hoặc thông báo thất bại, rollback và yêu cầu vẫn ở `PENDING`.

### 8.6 Admin phân công trực tiếp

Trong cùng một giao dịch:

1. Kiểm tra người thực hiện là Admin, khóa ticket và kiểm tra ticket vẫn ở `ACCEPTED/OPEN`, chưa có người phụ trách.
2. Kiểm tra người được giao là Agent đang hoạt động.
3. Ghi phân công ban đầu vào `tickets.assigned_agent_id`.
4. Hủy các yêu cầu đăng ký đang chờ đã mất điều kiện.
5. Thêm bản ghi lịch sử phân công tương ứng.
6. Tạo sự kiện ticket và đúng một thông báo `TICKET_ASSIGNED` cho Agent được giao.
7. Commit giao dịch.

### 8.7 Agent chuyển ticket sang `WAITING_FOR_CUSTOMER`

Trong cùng một giao dịch:

1. Khóa ticket và kiểm tra Agent đang phụ trách. Ticket phải ở `IN_PROGRESS`.
2. Kiểm tra nội dung yêu cầu bổ sung và thêm tin nhắn `PUBLIC` vào `ticket_messages`. Nếu đây là phản hồi hợp lệ đầu tiên, cập nhật First Response theo mục 8.11.
3. Đặt trạng thái xử lý thành `WAITING_FOR_CUSTOMER` và mở một khoảng tạm dừng Resolution. Chu kỳ Resolution chuyển sang `PAUSED` nếu chưa vi phạm. Nếu đã quá hạn trước khi tạm dừng, ghi nhận hoặc giữ `BREACHED`.
4. Tạo sự kiện trạng thái, tham chiếu lời nhắn công khai và tạo một thông báo `INFO_REQUESTED` cho Customer gửi ticket, liên kết đến ticket. Nội dung thông báo là câu chung, không chép lời nhắn.
5. Commit giao dịch.

### 8.8 Agent chuyển ticket từ chờ về `IN_PROGRESS`

Trong cùng một giao dịch:

1. Khóa ticket và kiểm tra Agent đang phụ trách. Ticket phải ở `WAITING_FOR_CUSTOMER`.
2. Đóng khoảng tạm dừng đang mở và gia hạn `due_at` theo thời lượng đã chờ. Chu kỳ từ `PAUSED` trở lại `ACTIVE`. Nếu đã `BREACHED`, giữ trạng thái vi phạm và `breached_at`.
3. Đặt trạng thái xử lý là `IN_PROGRESS` và tạo sự kiện tương ứng.
4. Commit giao dịch.

### 8.9 Agent đánh dấu `RESOLVED`

Trong cùng một giao dịch:

1. Khóa ticket và kiểm tra Agent đang phụ trách. Ticket phải ở `IN_PROGRESS`.
2. Kiểm tra và lưu tóm tắt xử lý dưới dạng tin nhắn `PUBLIC`. Nếu tóm tắt đủ điều kiện làm phản hồi đầu tiên, xử lý theo mục 8.11.
3. Cập nhật ticket thành `RESOLVED`. Ghi `completed_at` và kết quả của chu kỳ Resolution theo mục 6.
4. Tạo sự kiện `TICKET_RESOLVED`, tham chiếu tóm tắt qua `related_message_id`.
5. Commit giao dịch. Customer xem kết quả trên ticket. Thông báo hoàn tất được tạo ở bước đóng.

### 8.10 Admin đóng ticket

Trong cùng một giao dịch:

1. Khóa ticket và kiểm tra người thao tác là Admin. Ticket phải ở `RESOLVED` và có tóm tắt xử lý công khai.
2. Đặt trạng thái là `CLOSED`, tạo sự kiện `TICKET_CLOSED` với thời điểm đóng và giữ nguyên kết quả SLA.
3. Tạo một thông báo `TICKET_CLOSED` cho Customer đã gửi ticket, liên kết đến ticket để xem kết quả. Nội dung là câu chung, không chép tóm tắt xử lý.
4. Commit giao dịch. Giữ nguyên bản ghi ticket và lịch sử liên quan.

### 8.11 Ghi nhận phản hồi công khai đầu tiên

Khi lưu phản hồi công khai hợp lệ của Agent đang phụ trách, cập nhật chu kỳ First Response trong cùng giao dịch với tin nhắn. Khóa chu kỳ hoặc cập nhật có điều kiện chỉ khi `completed_at` còn trống. Lưu `qualifying_message_id`, `completed_at` và kết quả theo mục 6. Yêu cầu đến sau giữ nguyên phản hồi đầu tiên, kể cả khi phản hồi đó trễ hạn.

### 8.12 Worker ghi nhận SLA quá hạn

Worker chạy ngay khi backend khởi động và lặp lại mỗi 30 giây. Mỗi lượt xử lý tối đa 500 chu kỳ, theo `due_at` tăng dần. Worker chọn chu kỳ `ACTIVE`, chưa hoàn tất, chưa có `breached_at`, có `due_at < thời điểm quét` và ticket vẫn được chấp nhận ở trạng thái phù hợp. Chu kỳ Resolution đang `WAITING_FOR_CUSTOMER` không được chọn; First Response vẫn tiếp tục chạy khi ticket chờ Customer.

Với từng chu kỳ, worker khóa dòng `tickets` trước rồi khóa `ticket_sla_cycles`, cùng thứ tự khóa với các thao tác xử lý ticket. Trong transaction, worker đọc lại trạng thái và deadline, cập nhật có điều kiện chu kỳ từ `ACTIVE` sang `BREACHED`, đặt `breached_at` bằng thời điểm phát hiện, rồi ghi một event `SLA_BREACHED` có visibility `STAFF_ONLY`, `actor_user_id = null`, cùng `due_at` trong metadata. Cập nhật chu kỳ và event cùng commit hoặc cùng rollback. Không tạo thông báo cho Customer.

Quét lại an toàn khi nhiều instance chạy đồng thời hoặc tiến trình khởi động lại: chỉ transaction thắng cập nhật được chu kỳ và ghi event. Nếu một chu kỳ lỗi, transaction của chu kỳ đó rollback; worker tiếp tục các chu kỳ khác trong batch và thử lại chu kỳ lỗi ở lượt quét kế tiếp. GET có thể tính trạng thái hiệu lực mà không ghi, còn báo cáo dùng trạng thái đã lưu nên trễ tối đa khoảng một chu kỳ quét khi worker hoạt động.

---

## 9. Chỉ mục và tính duy nhất

Các chỉ mục dưới đây là điểm xuất phát. Khi triển khai, đối chiếu định nghĩa cụ thể với các truy vấn thực tế.

| Bảng                        | Chỉ mục / ràng buộc                                               | Mục đích                                                 |
| --------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------- |
| `users`                     | Chỉ mục duy nhất trên `email`                                     | Ngăn trùng tài khoản đăng nhập.                          |
| `projects`                  | Chỉ mục duy nhất trên `code`, chỉ mục trên `customer_id`          | Tra cứu và liệt kê dự án theo Customer.                  |
| `sla_policies`              | Tối đa một cấu hình mặc định đang hoạt động cho mỗi Priority      | Xác định một cặp mốc cho mỗi Priority được hỗ trợ.       |
| `tickets`                   | Chỉ mục trên `(requester_id, created_at)`                         | Liệt kê ticket theo Customer.                            |
| `tickets`                   | Chỉ mục trên `(intake_status, created_at)`                        | Lấy hàng đợi xét duyệt của Admin.                        |
| `tickets`                   | Chỉ mục trên `(processing_status, updated_at)`                    | Phục vụ hàng đợi xử lý và dashboard.                     |
| `tickets`                   | Chỉ mục trên `(assigned_agent_id, processing_status, updated_at)` | Lấy danh sách công việc của Agent phụ trách.             |
| `tickets`                   | Chỉ mục trên `(priority, processing_status)`                      | Lọc theo Priority trong quá trình vận hành.              |
| `ticket_intake_reviews`     | Chỉ mục duy nhất trên `ticket_id`                                 | Bảo đảm một bản ghi xét duyệt và đề xuất cho mỗi ticket. |
| `ticket_claim_requests`     | Chỉ mục trên `(ticket_id, status, requested_at)`                  | Lấy yêu cầu đăng ký nhận của một ticket.                 |
| `ticket_claim_requests`     | Chỉ mục trên `(agent_id, status, requested_at)`                   | Lấy yêu cầu đăng ký nhận của một Agent.                  |
| `ticket_claim_requests`     | Tối đa một yêu cầu `PENDING` cho mỗi `(ticket_id, agent_id)`      | Chặn claim chờ trùng và vẫn giữ lịch sử.                 |
| `ticket_assignment_history` | Chỉ mục trên `(ticket_id, changed_at)`                            | Dựng lại lịch sử phân công.                              |
| `ticket_messages`           | Chỉ mục trên `(ticket_id, created_at, id)`                        | Lấy trao đổi theo thứ tự thời gian.                      |
| `ticket_sla_cycles`         | Duy nhất theo `(ticket_id, sla_type, cycle_number)`               | Ngăn trùng số thứ tự chu kỳ.                             |
| `ticket_sla_cycles`         | Chỉ mục trên `(status, due_at)`                                   | Tìm chu kỳ đang hoạt động, tạm dừng hoặc quá hạn.        |
| `ticket_sla_pauses`         | Chỉ mục trên `(sla_cycle_id, paused_at)`                          | Xem các khoảng tạm dừng của một chu kỳ.                  |
| `ticket_events`             | Chỉ mục trên `(ticket_id, created_at, id)`                        | Lấy dòng thời gian theo thứ tự thời gian.                |
| `ticket_events`             | Chỉ mục trên `(ticket_id, visibility, created_at)`                | Lọc sự kiện theo đối tượng được xem.                     |
| `user_notifications`        | Chỉ mục trên `(recipient_user_id, read_at, created_at)`           | Lấy thông báo chưa đọc và gần đây của một người nhận.    |
| `audit_logs`                | Chỉ mục trên `(target_type, target_id, created_at)`               | Xem lịch sử quản trị theo đối tượng.                     |
| `audit_logs`                | Chỉ mục trên `(actor_user_id, created_at)`                        | Xem các thao tác do một Admin thực hiện.                 |

Thêm chỉ mục cho cột khóa ngoại khi cần và kiểm tra chỉ mục nào đã được cấu hình Prisma/MySQL tạo tự động.

Chọn chỉ mục phục vụ truy vấn liệt kê, tra cứu và lọc thực tế để tránh chi phí ghi không cần thiết.

---

## 10. Xóa và lưu giữ dữ liệu

MVP ưu tiên giữ lịch sử ticket.

- Trong vận hành thông thường, không xóa dây chuyền tin nhắn, chu kỳ SLA, sự kiện, yêu cầu đăng ký, lịch sử phân công hoặc bản ghi xét duyệt của ticket.
- Dùng ràng buộc hạn chế xóa ở khóa ngoại để bảo vệ lịch sử khi có thao tác xóa người dùng hoặc chính sách.
- Vô hiệu hóa người dùng và chính sách khi đã có tham chiếu. Giữ hồ sơ dự án được ticket tham chiếu.
- Vô hiệu hóa chính sách không làm mất tính hợp lệ của các ticket tham chiếu chính sách đó.
- Nếu cần xóa hoặc ẩn danh dữ liệu cá nhân, thực hiện theo quy trình lưu giữ đã thiết kế, tránh xóa dây chuyền tùy ý.
- Nếu sau này hỗ trợ xóa vĩnh viễn ticket, phải xác định rõ cách xử lý nhật ký, thông báo, yêu cầu lưu giữ và các quan hệ lịch sử.

---

## 11. Lý do tách các bảng nghiệp vụ

Mỗi bảng bổ sung biểu diễn một khái niệm nghiệp vụ hoặc một nhu cầu lưu lịch sử riêng.

| Bảng                        | Lý do tách bảng                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| `ticket_intake_reviews`     | Giữ đề xuất ban đầu và thông tin quyết định, kể cả sau khi ghi giá trị chính thức.       |
| `ticket_claim_requests`     | Tách yêu cầu đăng ký nhận khỏi phân công có hiệu lực và giữ yêu cầu bị từ chối hoặc hủy. |
| `ticket_assignment_history` | Lưu ai phân công ban đầu, Agent được giao, thời điểm và nguồn phân công.                 |
| `ticket_messages`           | Lưu nhiều phản hồi công khai và ghi chú nội bộ với quyền xem riêng.                      |
| `ticket_sla_cycles`         | Lưu thời hạn, thời điểm hoàn tất và vi phạm của hai chu kỳ SLA.                          |
| `ticket_sla_pauses`         | Giữ từng khoảng tạm dừng và tiếp tục Resolution SLA.                                     |
| `ticket_events`             | Tạo dòng thời gian có mốc thời gian và giữ các thay đổi quan trọng.                      |
| `user_notifications`        | Lưu người nhận và trạng thái đọc riêng, gồm thông báo giải thích quyết định xét duyệt.   |
| `audit_logs`                | Giữ thay đổi quản trị toàn hệ thống không gắn với một ticket.                            |

MVP chưa cần bảng riêng cho workspace, tổ chức, ánh xạ quyền, tệp đính kèm, gửi email hoặc tác vụ nền.

---

## 12. Danh sách kiểm tra trước khi triển khai

Trước khi triển khai Prisma schema và migration cơ sở dữ liệu, xác nhận các mục sau:

- [ ] Mọi giá trị enum khớp với ba tài liệu nghiệp vụ.
- [ ] Ticket mới được tạo cùng bản ghi xét duyệt trong một giao dịch.
- [ ] Backend kiểm tra mã dự án theo danh tính Customer đã xác thực và điều kiện hỗ trợ trước khi lưu `project_id`. Mã không tồn tại và mã thuộc Customer khác được xử lý như nhau.
- [ ] Mỗi Priority có tối đa một cặp mốc mặc định đang hoạt động. Tạo ticket và Accept chỉ thành công khi có cấu hình đang hoạt động cho Priority dùng ở từng bước. Bản ghi đề xuất và bản ghi chính thức giữ số phút thực tế được gửi và xác nhận.
- [ ] Priority và mốc SLA đề xuất được lưu riêng với giá trị cuối cùng.
- [ ] Ticket đang chờ duyệt hoặc bị từ chối không được phân công và không có chu kỳ SLA xử lý.
- [ ] Khi chấp nhận, ghi các trường chính thức và tạo cả hai chu kỳ SLA ban đầu trong cùng giao dịch.
- [ ] Số phút mục tiêu đã lưu giữ nguyên sau khi chính sách công ty thay đổi.
- [ ] Duyệt yêu cầu đăng ký nhận không tạo nhiều hơn một phân công hiện tại.
- [ ] Phân công trực tiếp và duyệt đăng ký xử lý an toàn các yêu cầu đồng thời.
- [ ] Chỉ phân công ban đầu cho ticket `ACCEPTED/OPEN` chưa có Agent phụ trách và ghi lịch sử trong cùng giao dịch.
- [ ] Phản hồi công khai và ghi chú nội bộ được kiểm tra quyền xem riêng.
- [ ] Chỉ phản hồi công khai hợp lệ của Agent được giao mới hoàn tất First Response SLA.
- [ ] Resolution SLA chỉ tạm dừng khi ticket ở `WAITING_FOR_CUSTOMER`.
- [ ] Chuyển sang chờ lưu lời nhắn công khai và thông báo cùng giao dịch. Đóng khoảng tạm dừng khi Agent đưa ticket về `IN_PROGRESS`.
- [ ] SLA hoàn tất trước hoặc đúng hạn là `MET`. Hoàn tất trễ giữ `BREACHED` và lưu `completed_at`.
- [ ] Agent lưu tóm tắt công khai khi chuyển `RESOLVED`. Chỉ Admin đóng ticket và thông báo hoàn tất chỉ tạo ở `CLOSED`.
- [ ] Sự kiện ticket, thông báo trong ứng dụng và nhật ký quản trị bắt buộc được ghi nhất quán.
- [ ] Khóa ngoại, ràng buộc duy nhất, chỉ mục và quy tắc xóa được thể hiện trong migration Prisma.
- [ ] Kiểm thử tự động bao phủ chuyển trạng thái sai, đọc trái quyền, phân công trùng hoặc đồng thời, tạm dừng và tiếp tục SLA, điều chỉnh khi xét duyệt và ticket bị từ chối.

---

## 13. Đối chiếu với các tài liệu nghiệp vụ

Mô hình dữ liệu thể hiện các quy tắc nghiệp vụ chung:

- **`01-project-scope.md`:** Hệ thống một workspace hỗ trợ phần mềm công ty gia công cho Customer gửi yêu cầu. Hồ sơ dự án ghi Customer, ngày hoàn thành, ngày bàn giao và điều khoản hỗ trợ áp dụng.
- **`02-roles-and-permissions.md`:** Backend thực thi phân quyền và kiểm tra chủ sở hữu ticket. Phản hồi công khai và ghi chú nội bộ có quyền xem riêng. Agent chỉ được xử lý khi đã được phân công.
- **`03-workflow-and-sla.md`:** Xét duyệt và xử lý là hai bước riêng. Admin chấp nhận thì SLA bắt đầu. First Response và Resolution có điều kiện hoàn tất riêng. Resolution SLA tạm dừng ở `WAITING_FOR_CUSTOMER`. Agent đánh dấu xử lý xong ở `RESOLVED`. Admin đóng ticket và thông báo hoàn tất ở `CLOSED`.
- **Điều chỉnh của Admin:** Giữ đề xuất ban đầu và lưu riêng giá trị đã xác nhận. Khi điều chỉnh, Admin ghi lý do. Customer nhận ngay thông báo trong ứng dụng kèm chi tiết.
- **Phân công:** Mỗi ticket có tối đa một Agent đang phụ trách. Đăng ký nhận và phân công trực tiếp là hai luồng riêng, cùng cập nhật trường người phụ trách và lịch sử phân công.

Tài liệu mô tả mô hình dữ liệu logic dự kiến. Chỉ tạo Prisma schema và migration sau khi đối chiếu các trường, ràng buộc và chuyển trạng thái với ba tài liệu nghiệp vụ trên.
