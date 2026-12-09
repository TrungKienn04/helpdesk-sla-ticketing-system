# Helpdesk & SLA Ticketing System

Dự án portfolio full-stack mô phỏng quy trình hỗ trợ sau bàn giao của một công ty gia công phần mềm. Khách hàng gửi yêu cầu bảo trì hoặc sửa lỗi, Admin xét duyệt, Agent nhận và xử lý ticket. Hệ thống theo dõi thời hạn phản hồi đầu tiên, thời hạn xử lý xong và lịch sử quyết định.

> **Tiến độ:** Backend (`server/`) và frontend (`client/`) đã được nối với nhau theo phạm vi MVP trong `docs/`. Xem [Chạy nhanh trên máy của bạn](#chạy-nhanh-trên-máy-của-bạn) để chạy ở local với dữ liệu giả. Kịch bản nghiệm thu đầy đủ chưa được tuyên bố hoàn tất.

## Mục lục

- [Tổng quan](#tổng-quan)
- [Bài toán](#bài-toán)
- [Vai trò người dùng](#vai-trò-người-dùng)
- [Quy trình nghiệp vụ](#quy-trình-nghiệp-vụ)
- [Trạng thái ticket](#trạng-thái-ticket)
- [Quy tắc SLA](#quy-tắc-sla)
- [Tính năng MVP](#tính-năng-mvp)
- [Công nghệ](#công-nghệ)
- [Kiến trúc và mô hình dữ liệu](#kiến-trúc-và-mô-hình-dữ-liệu)
- [Cấu trúc repo](#cấu-trúc-repo)
- [Chạy nhanh trên máy của bạn](#chạy-nhanh-trên-máy-của-bạn)
- [Thiết lập và chạy dự án](#thiết-lập-và-chạy-dự-án)
- [Cấu hình môi trường](#cấu-hình-môi-trường)
- [Hướng dẫn HR và người kiểm thử](#hướng-dẫn-hr-và-người-kiểm-thử)
- [Mục tiêu kiểm thử](#mục-tiêu-kiểm-thử)
- [Bảo mật và toàn vẹn dữ liệu](#bảo-mật-và-toàn-vẹn-dữ-liệu)
- [Ngoài phạm vi MVP](#ngoài-phạm-vi-mvp)
- [Lộ trình phát triển](#lộ-trình-phát-triển)
- [Tài liệu dự án](#tài-liệu-dự-án)
- [Mục tiêu portfolio](#mục-tiêu-portfolio)

## Tổng quan

MVP phục vụ một workspace với ba vai trò **Customer**, **Agent** và **Admin**. Phạm vi hỗ trợ gồm bảo trì và sửa lỗi trên phần mềm công ty đã gia công cho chính khách hàng gửi yêu cầu. Dự án do bên khác thực hiện và sự cố phần cứng hoặc thiết bị vật lý nằm ngoài phạm vi hỗ trợ.

Công ty lưu hồ sơ dự án, mã dự án duy nhất, khách hàng sở hữu, ngày hoàn thành, ngày bàn giao và chính sách hỗ trợ áp dụng. Khi gửi ticket, Customer nhập mã dự án do công ty cấp. Backend kiểm tra quyền sở hữu và điều kiện hỗ trợ.

## Bài toán

Sau khi bàn giao phần mềm, công ty cần xác định yêu cầu nào thuộc phạm vi bảo trì, ai phụ trách và khi nào phải phản hồi hoặc xử lý xong. Dự án gom các bước xét duyệt, xác nhận SLA, phân công và xử lý vào một quy trình có lịch sử để đối chiếu ai đã quyết định, thay đổi điều gì và vì sao.

## Vai trò người dùng

### Customer

- Tạo ticket bằng mã dự án đã được công ty cấp, nếu dự án đủ điều kiện hỗ trợ. Customer xem thông tin dự án được phép qua ticket của mình.
- Chọn mức độ ưu tiên (Priority), xem hai mốc SLA mặc định và chọn phương án điều chỉnh riêng cho từng mốc.
- Xem ticket của mình, quyết định xét duyệt, mốc SLA chính thức, lý do điều chỉnh hoặc từ chối và thông báo trong ứng dụng gửi cho mình.
- Thêm phản hồi công khai theo quy trình. Ticket `CLOSED` không nhận bình luận mới.
- Quyền xem chỉ bao gồm thông tin được công bố. Customer không được xem dự án, ticket của khách hàng khác hoặc ghi chú nội bộ, phân công Agent, đổi trạng thái xử lý, duyệt ticket hay sửa trực tiếp SLA đã xác nhận.

### Agent

- Xem ticket trong workspace theo quyền truy cập. Thông tin dự án được hiển thị theo quyền trên ticket và nhu cầu xử lý.
- Khi tài khoản còn hoạt động, đăng ký nhận ticket `ACCEPTED/OPEN` chưa có người phụ trách. Yêu cầu đang chờ chưa cấp quyền xử lý.
- Xử lý ticket được giao, gửi phản hồi công khai, thêm ghi chú nội bộ và chuyển trạng thái theo quyền.
- Quyết định xét duyệt ticket, duyệt đăng ký nhận, quản lý hồ sơ dự án, tài khoản và chính sách thuộc về Admin.

### Admin

- Quản lý người dùng, hồ sơ dự án, chính sách hỗ trợ, Priority và cấu hình các mốc SLA.
- Xét duyệt ticket, xác nhận Priority và hai mốc SLA chính thức. Khi điều chỉnh hoặc từ chối, Admin phải ghi lý do.
- Duyệt hoặc từ chối yêu cầu đăng ký nhận, hoặc phân công Agent ban đầu trực tiếp. Chỉ Admin được đóng ticket đã `RESOLVED`.
- Xem dashboard, báo cáo, lịch sử ticket và nhật ký quản trị. Mọi thao tác vẫn tuân theo quy trình và yêu cầu lưu vết.

## Quy trình nghiệp vụ

### 1. Customer nhập mã dự án và gửi ticket

1. Customer đăng nhập, nhập mã dự án bắt buộc do công ty cấp, mô tả sự cố và chọn Priority. Mỗi mã đại diện cho một dự án.
2. Hệ thống hiển thị hai mốc mặc định của Priority đó, gồm thời lượng đến phản hồi đầu tiên và thời lượng đến khi xử lý xong.
3. Customer giữ mặc định (`0%`) hoặc tăng, giảm từng `1%` đến `20%` riêng cho mỗi mốc. Có thể kéo thanh phần trăm hoặc nhập giờ và phút. Backend kiểm tra số phút đề xuất theo cấu hình đang hoạt động và tra mã dự án cùng ID Customer từ danh tính đã xác thực.
4. Nếu hợp lệ, hệ thống lưu `project_id` của dự án đã kiểm tra và tạo ticket ở `PENDING_REVIEW` cùng đề xuất ban đầu. Thời gian chờ xét duyệt được theo dõi riêng. Hai SLA xử lý chưa bắt đầu.

Mã không tồn tại hoặc thuộc Customer khác đều trả lỗi “Mã dự án không hợp lệ.” Với mã thuộc đúng Customer nhưng dự án không đủ điều kiện hỗ trợ, hệ thống trả lỗi “Dự án này hiện không đủ điều kiện hỗ trợ.” Các trường hợp này đều không tạo ticket.

Dự án phải đã bàn giao và có chính sách hỗ trợ đang hoạt động. Nếu chính sách quy định số ngày bảo hành, tính từ lúc bàn giao. Nếu không quy định số ngày, hệ thống không tự chặn theo hạn bảo hành. Admin đánh giá nội dung sự cố khi xét duyệt.

### 2. Admin xét duyệt

| Quyết định                        | Kết quả                                                                                                                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chấp nhận đề xuất                 | Dùng các giá trị Customer gửi nếu Admin giữ nguyên Priority và đề xuất vẫn hợp lệ, phù hợp tại lúc duyệt.                                                                         |
| Chấp nhận ticket với mốc mặc định | Nếu Admin bác đề xuất, đổi Priority hoặc đề xuất hết hợp lệ do đổi chính sách, dùng cặp mặc định hiện hành của Priority cuối cùng. Ghi lý do khi giá trị chính thức khác đề xuất. |
| Từ chối ticket                    | Chuyển sang `REJECTED` và lưu lý do. Ticket dừng trước bước phân công và không bắt đầu SLA.                                                                                       |

Khi chấp nhận, hệ thống chuyển ticket sang `ACCEPTED` và khởi tạo trạng thái xử lý `OPEN`. Priority và số phút SLA chính thức được lưu riêng với đề xuất ban đầu. Cả hai chu kỳ SLA dùng cùng thời điểm chấp nhận. Customer nhận thông báo trong ứng dụng về quyết định, các giá trị thay đổi và lý do nếu có.

### 3. Agent đăng ký nhận hoặc được phân công trực tiếp

1. Agent đang hoạt động đăng ký nhận ticket `ACCEPTED/OPEN` chưa có người phụ trách. Yêu cầu được lưu ở `PENDING`.
2. Admin duyệt hoặc từ chối yêu cầu. Khi duyệt, backend kiểm tra lại trạng thái ticket, phân công hiện tại và trạng thái tài khoản Agent. Hệ thống gán Agent, đặt yêu cầu thành `APPROVED` và lưu lịch sử cùng sự kiện.
3. Agent có quyền xử lý sau khi phân công được lưu thành công.

Admin có thể phân công trực tiếp theo cùng điều kiện về ticket và Agent. Chỉ một phân công ban đầu được phép thành công khi có thao tác đồng thời. Các yêu cầu đăng ký đang chờ không còn đủ điều kiện chuyển sang `CANCELLED`.

Khi Admin từ chối claim, Agent gửi yêu cầu nhận thông báo. Claim bị `CANCELLED` do phân công không tạo thông báo, Agent xem kết quả qua danh sách yêu cầu của mình. Phân công trực tiếp hoặc duyệt claim tạo đúng một thông báo `TICKET_ASSIGNED` cho Agent được giao, không có thông báo duyệt claim riêng. Các thông báo bắt buộc này được ghi trong cùng giao dịch với quyết định.

### 4. Xử lý, phản hồi và đóng ticket

Agent được giao xử lý theo các chuyển trạng thái hợp lệ. Phản hồi công khai hiển thị cho người yêu cầu. Ghi chú nội bộ chỉ hiển thị cho nhân viên có quyền. Dòng thời gian lưu các quyết định xét duyệt, phân công, thay đổi trạng thái, trao đổi và sự kiện SLA.

Khi cần Customer bổ sung thông tin, Agent phải nhập lời nhắn công khai để chuyển ticket sang `WAITING_FOR_CUSTOMER`. Customer nhận thông báo trong ứng dụng. Khi xử lý xong, Agent chuyển sang `RESOLVED` và ghi tóm tắt công khai để Customer xem ngay trên ticket.

Chỉ Admin chuyển `RESOLVED → CLOSED`. Hệ thống gửi thông báo hoàn tất trong web kèm đường dẫn tới ticket. Ticket đóng rời danh sách công việc đang mở và vẫn nằm trong bảng `tickets` cùng lịch sử để tra cứu.

## Trạng thái ticket

### Trạng thái xét duyệt

| Mã               | Ý nghĩa                                                            |
| ---------------- | ------------------------------------------------------------------ |
| `PENDING_REVIEW` | Đã gửi và đang chờ Admin xem xét.                                  |
| `ACCEPTED`       | Admin đã chấp nhận cho ticket vào quy trình xử lý.                 |
| `REJECTED`       | Admin đã từ chối. Ticket không được phân công hoặc chạy SLA xử lý. |

### Trạng thái xử lý

| Mã                     | Ý nghĩa                                                             | Resolution SLA             |
| ---------------------- | ------------------------------------------------------------------- | -------------------------- |
| `OPEN`                 | Ticket được chấp nhận và đang chờ bắt đầu xử lý.                    | Đang chạy                  |
| `IN_PROGRESS`          | Agent đang xử lý.                                                   | Đang chạy                  |
| `WAITING_FOR_CUSTOMER` | Agent đang chờ Customer cung cấp thông tin hoặc thực hiện thao tác. | Tạm dừng                   |
| `RESOLVED`             | Sự cố đã được xử lý xong.                                           | Kết thúc chu kỳ hiện tại   |
| `CLOSED`               | Ticket đã đóng.                                                     | Không còn chu kỳ hoạt động |

### Chuyển trạng thái xử lý

Bảng sau tóm tắt các chuyển trạng thái có trong mục 7 của tài liệu quy trình. Backend kiểm tra trạng thái nguồn, quyền của người thao tác và điều kiện liên quan. Customer không trực tiếp chuyển trạng thái xử lý.

| Từ                     | Sang                   | Điều kiện                                                                                              |
| ---------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------ |
| `OPEN`                 | `IN_PROGRESS`          | Agent đang phụ trách bắt đầu xử lý.                                                                    |
| `IN_PROGRESS`          | `WAITING_FOR_CUSTOMER` | Agent đang phụ trách nhập lời nhắn công khai yêu cầu Customer bổ sung thông tin.                       |
| `WAITING_FOR_CUSTOMER` | `IN_PROGRESS`          | Agent đang phụ trách đã có thông tin để tiếp tục.                                                      |
| `IN_PROGRESS`          | `RESOLVED`             | Agent đang phụ trách ghi tóm tắt công khai. Hệ thống lưu thời điểm hoàn tất và kết quả Resolution SLA. |
| `RESOLVED`             | `CLOSED`               | Chỉ Admin đóng ticket đã có tóm tắt xử lý. Hệ thống ghi thời điểm đóng và thông báo cho Customer.      |

Backend từ chối các chuyển trạng thái ngoài bảng. Customer xem kết quả trên ticket và quy trình MVP không yêu cầu Customer xác nhận để Admin đóng.

## Quy tắc SLA

MVP dự kiến dùng đồng hồ 24/7. Cả hai SLA bắt đầu từ lúc Admin chấp nhận ticket. Thời gian chờ xét duyệt được theo dõi riêng.

### First Response SLA

- Hoàn tất khi Agent đang phụ trách gửi phản hồi công khai hợp lệ đầu tiên.
- Phản hồi của Customer, ghi chú nội bộ, thay đổi phân công, chuyển trạng thái và thông báo tự động không hoàn tất mốc này.
- Hệ thống giữ thời điểm phản hồi hợp lệ đầu tiên khi có các phản hồi tiếp theo.
- Lời nhắn công khai khi chuyển sang chờ có thể là phản hồi đầu tiên nếu đủ điều kiện. First Response tiếp tục chạy cho đến khi có phản hồi hợp lệ, kể cả khi ticket chuyển sang chờ.

### Resolution SLA

- Hoàn tất khi ticket chuyển sang `RESOLVED`.
- Chỉ Resolution tạm dừng ở `WAITING_FOR_CUSTOMER`. Khi Agent đưa ticket về `IN_PROGRESS`, hệ thống đóng khoảng tạm dừng và cộng thời gian chờ vào thời hạn.

Với cả hai SLA, hoàn tất trước hoặc đúng hạn là `MET`. Khi đã quá hạn, kết quả là `BREACHED`. Hoàn tất trễ vẫn giữ `BREACHED` và ghi `completed_at` để phân biệt với trường hợp còn dang dở. Việc đóng ticket không thay đổi kết quả SLA.

Backend tự ghi nhận SLA quá hạn bằng worker nền chạy cùng tiến trình API: quét ngay lúc khởi động rồi mỗi 30 giây, tối đa 500 chu kỳ mỗi lượt. Worker cập nhật chu kỳ và ghi event nhân viên trong cùng transaction; GET không ghi dữ liệu. Nếu backend tạm dừng, lần chạy sau sẽ quét bù. Báo cáo đọc trạng thái đã lưu nên có thể chậm hơn trạng thái hiệu lực tối đa khoảng một chu kỳ quét.

### Mốc mặc định theo Priority

Mỗi Priority có tối đa một cặp mốc mặc định đang hoạt động. Backend tính 41 mức từ `−20%` đến `+20%` theo bước `1%`, làm tròn nửa lên đến phút nguyên, tối thiểu 1: `max(1, floor((base × (100 + p) + 50) / 100))`. Trong đó `base` là số phút mặc định, `p` là phần trăm điều chỉnh. Ví dụ 60 phút tăng 13% thành 68 phút. Admin có thể thiết lập lần đầu hoặc cập nhật cấu hình đã có. Khi Priority cuối chưa có cấu hình đang hoạt động, ticket tiếp tục chờ duyệt.

Hệ thống giữ số phút Customer đã đề xuất và lưu riêng số phút Admin xác nhận. Thay đổi cấu hình về sau giữ nguyên snapshot, thời hạn và kết quả SLA trên ticket đã chấp nhận. Xem [hợp đồng API](docs/05-api-design.md#4-customer-tạo-và-theo-dõi-ticket) và [quy tắc SLA](docs/03-workflow-and-sla.md#82-các-mốc-sla-do-customer-đề-xuất).

| Priority | Mốc phản hồi đầu tiên | Mốc xử lý xong |
| -------- | --------------------: | -------------: |
| `LOW`    |                 8 giờ |         72 giờ |
| `MEDIUM` |                 4 giờ |         24 giờ |
| `HIGH`   |                 1 giờ |          8 giờ |
| `URGENT` |               15 phút |          4 giờ |

Các con số trong bảng là dữ liệu minh họa cho demo. Ví dụ mốc First Response mặc định của `HIGH` là 60 phút thì các lựa chọn là 48, 54, 60, 66 và 72 phút.

## Tính năng MVP

- Xác thực và phân quyền cho Customer, Agent và Admin.
- Tài khoản và phiên: Admin cấp tài khoản cho Customer, Agent và Admin. MVP không có tự đăng ký công khai. Người dùng đăng nhập bằng email và mật khẩu, đăng xuất từ giao diện. Trong Account settings, cả ba vai trò có thể đổi tên hiển thị hoặc mật khẩu của mình. Email chỉ đọc. Đổi mật khẩu cần mật khẩu hiện tại. Sau khi đổi tên hoặc mật khẩu thành công, người dùng đăng nhập lại theo [hợp đồng xác thực](docs/05-api-design.md#2-xác-thực-và-quyền-truy-cập).
- Quản lý hồ sơ dự án và phạm vi hỗ trợ của từng khách hàng.
- Tạo ticket bằng mã dự án, xem ticket, tìm kiếm, lọc, sắp xếp và phân trang.
- Admin xét duyệt, xác nhận hoặc điều chỉnh Priority/SLA và ghi lý do khi điều chỉnh hoặc từ chối.
- Agent đăng ký nhận, Admin duyệt hoặc phân công trực tiếp.
- Phản hồi công khai, ghi chú nội bộ và kiểm soát chuyển trạng thái.
- Theo dõi First Response và Resolution SLA, thời hạn và vi phạm.
- Lịch sử hoạt động, nhật ký quản trị và thông báo trong ứng dụng.
- Dashboard vận hành, báo cáo SLA, kiểm thử tự động và tài liệu API.

## Công nghệ

| Thành phần                    | Công nghệ                             | Vai trò                                                                                     |
| ----------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------- |
| Frontend                      | React, TypeScript, Tailwind CSS       | Giao diện Customer, Agent và Admin.                                                         |
| Backend                       | Node.js 26 LTS (26.13.1), Express 5, TypeScript | REST API và quy tắc nghiệp vụ.                                                              |
| Cơ sở dữ liệu                 | MySQL 8.x với InnoDB                  | Lưu dữ liệu quan hệ, giao dịch, khóa ngoại và chỉ mục.                                      |
| Truy cập dữ liệu và migration | Prisma ORM 7                          | Truy cập dữ liệu có kiểu và quản lý thay đổi schema.                                        |
| Kiểm tra đầu vào              | Zod                                   | Kiểm tra body, params và query.                                                             |
| Xác thực                      | JWT                                   | Xác thực danh tính trên yêu cầu cần bảo vệ. Backend kiểm tra vai trò và quyền trên dữ liệu. |
| Kiểm thử                      | Vitest, Supertest                     | Kiểm thử đơn vị và API/tích hợp.                                                            |
| Tài liệu API                  | OpenAPI, Swagger UI                   | Mô tả hợp đồng API và thử endpoint.                                                         |
| Quản lý mã nguồn              | Git, GitHub                           | Theo dõi thay đổi và trình bày dự án.                                                       |

Đây là stack mục tiêu. Manifest và lockfile trong `server/` hiện đã khai báo Express 5, TypeScript, `tsx` và Prisma 7.10.1 cùng adapter MariaDB. Backend trong `server/` dùng TypeScript với ESM (`"type": "module"`). API xác thực, Account settings và nhóm tạo ticket dùng MySQL qua Prisma.

## Kiến trúc và mô hình dữ liệu

Kiến trúc dự kiến gồm frontend riêng và backend dạng modular monolith. Backend chịu trách nhiệm xác thực, phân quyền, kiểm tra quy trình, tính SLA, giao dịch và truy cập dữ liệu.

Khi bàn giao giao diện, dùng mẫu đã được chủ repo duyệt. Nút Light/Dark nằm trên thanh đầu trang, mặc định Dark khi chưa có lựa chọn đã lưu. Màu teal là màu phụ cho một số nhãn và biểu tượng. Các thiết lập hiển thị này được xử lý ở frontend.

```text
React + TypeScript + Tailwind CSS
                |
                | REST API / JSON
                v
Node.js + Express 5 + TypeScript
                |
                | Kiểm tra đầu vào bằng Zod
                | Xác thực JWT và kiểm tra phân quyền
                | Dịch vụ ticket và SLA
                | Giao dịch Prisma
                v
          MySQL 8.x / InnoDB
```

### 14 bảng cốt lõi dự kiến

| Bảng                        | Trách nhiệm                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| `users`                     | Tài khoản Customer, Agent và Admin.                                                         |
| `projects`                  | Mã dự án duy nhất, khách hàng, ngày hoàn thành, ngày bàn giao và chính sách hỗ trợ áp dụng. |
| `support_policies`          | Phạm vi hỗ trợ, điều kiện loại trừ và điều khoản bảo hành.                                  |
| `sla_policies`              | Cặp mốc First Response và Resolution mặc định theo Priority.                                |
| `tickets`                   | Dự án, người yêu cầu, trạng thái, giá trị SLA chính thức và Agent đang phụ trách.           |
| `ticket_intake_reviews`     | Đề xuất ban đầu và chi tiết quyết định của Admin.                                           |
| `ticket_claim_requests`     | Yêu cầu của Agent về việc nhận ticket chưa có người phụ trách.                              |
| `ticket_assignment_history` | Lịch sử phân công ban đầu và người thực hiện.                                               |
| `ticket_messages`           | Phản hồi công khai, yêu cầu bổ sung, tóm tắt xử lý và ghi chú nội bộ.                       |
| `ticket_sla_cycles`         | Chu kỳ theo dõi First Response và Resolution SLA.                                           |
| `ticket_sla_pauses`         | Khoảng tạm dừng và tiếp tục Resolution SLA.                                                 |
| `ticket_events`             | Dòng thời gian sự kiện nghiệp vụ trên ticket.                                               |
| `user_notifications`        | Thông báo trong ứng dụng và trạng thái đọc theo người nhận.                                 |
| `audit_logs`                | Nhật ký thay đổi quản trị toàn hệ thống.                                                    |

Một Customer có thể có nhiều dự án. Mỗi dự án thuộc một Customer và có thể có nhiều ticket. Backend tra `projects.code` cùng `projects.customer_id` và lưu `projects.id` vào `tickets.project_id` sau khi kiểm tra. Ticket cũng lưu người gửi. Nhiều dự án có thể dùng chung một chính sách hỗ trợ. Chính sách hỗ trợ quy định phạm vi và bảo hành, còn chính sách SLA quy định mốc thời gian theo Priority.

Trạng thái xét duyệt, trạng thái xử lý và phân công được lưu riêng. Cập nhật nghiệp vụ quan trọng, lịch sử và thông báo bắt buộc được ghi cùng giao dịch. Xem định nghĩa trường, quan hệ và ràng buộc tại [mô hình dữ liệu](docs/04-data-model.md).

## Cấu trúc repo

```text
helpdesk-sla-ticketing-system/
├── client/                     # Frontend React + TypeScript + Tailwind CSS (Vite)
│   ├── src/
│   │   ├── api/                # Lớp gọi API, kiểu dữ liệu, ánh xạ lỗi
│   │   ├── app/                # Router, guard theo vai trò, provider
│   │   ├── features/           # Màn hình theo luồng: auth, account, tickets, admin, agent, reports...
│   │   ├── lib/                # Định dạng, nhãn, tính hiển thị SLA, hook dùng chung
│   │   ├── session/            # Phiên đăng nhập
│   │   ├── ui/                 # Thành phần giao diện dùng chung
│   │   └── mocks/              # Mock cho phát triển và test
│   ├── .env.example
│   ├── package.json
│   ├── vercel.json
│   └── vite.config.ts
├── server/
│   ├── prisma/                 # Prisma schema và migration
│   ├── scripts/                # Kiểm tra DB, seed dữ liệu demo, launcher dev:demo
│   ├── src/
│   │   ├── config/             # Kiểm tra biến môi trường
│   │   ├── modules/            # admin, auth, health, projects, reports, sla, tickets
│   │   ├── shared/             # Lỗi, xác thực JWT, mật khẩu, Prisma Client
│   │   ├── app.ts
│   │   └── main.ts
│   ├── test/                   # api, unit, db (cần MySQL), support
│   ├── .env.example
│   ├── package.json
│   ├── package-lock.json
│   ├── prisma.config.ts
│   ├── tsconfig.json
│   ├── tsconfig.test.json
│   └── vitest.config.ts
├── docs/
│   ├── 01-project-scope.md
│   ├── 02-roles-and-permissions.md
│   ├── 03-workflow-and-sla.md
│   ├── 04-data-model.md
│   └── 05-api-design.md
├── infra/mysql/init/           # Tạo database và tài khoản MySQL dev
├── .github/workflows/ci.yml    # CI
├── .env.example                # Biến cho Docker Compose
├── .gitattributes
├── .gitignore
├── AGENTS.md
├── compose.yaml
├── package.json
└── README.md
```

## Chạy nhanh trên máy của bạn

Hướng dẫn này giúp người clone repo chạy được ứng dụng ở local với dữ liệu giả. MySQL chạy trong container Docker của riêng bạn tại `127.0.0.1:3307`, không dùng dịch vụ bên ngoài và không chạm tới môi trường khác. Chi tiết từng lệnh nằm ở [Thiết lập và chạy dự án](#thiết-lập-và-chạy-dự-án).

**Cần có:** Git, Docker Desktop, Node.js 26.13.1 (`>=26.13.1 <27`). Lệnh dưới đây dùng cú pháp Git Bash (Windows) hoặc shell trên macOS/Linux.

### Cách A: dùng `helpdesk_dev` trong container mới (đơn giản nhất)

Container và volume được tạo mới theo `compose.yaml`, nên dữ liệu seed chỉ nằm trong container của bạn.

1. Tạo file biến cho Docker Compose ở thư mục gốc và điền ba mật khẩu (chỉ gồm chữ và số):

   ```bash
   cp .env.example .env
   ```

2. Khởi động MySQL (lần đầu tự tạo `helpdesk_dev`, `helpdesk_test` cùng hai tài khoản `helpdesk_migrator`, `helpdesk_app`):

   ```bash
   docker compose up -d --wait mysql
   ```

3. Cấu hình backend. Trong `server/`, sao chép `.env.example` thành `.env`, điền cùng mật khẩu vào `DATABASE_URL` (mật khẩu `helpdesk_app`) và `MIGRATE_DATABASE_URL` (mật khẩu `helpdesk_migrator`), đặt `JWT_SECRET` dài ít nhất 32 ký tự, đặt `SEED_DEMO_PASSWORD` (ít nhất 12 ký tự, không chứa `<` hoặc `>`) và bỏ dấu `#` ở dòng `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=1` (chỉ dùng được với MySQL local):

   ```bash
   cd server
   cp .env.example .env
   ```

4. Cài dependency và sinh Prisma Client:

   ```bash
   npm ci --ignore-scripts
   npm run db:generate
   ```

5. Áp migration lên `helpdesk_dev` (lệnh này ghi vào database trong container của bạn):

   ```bash
   CHECKPOINT_DISABLE=1 MIGRATE_TARGET_DATABASE=helpdesk_dev npx --no-install prisma migrate deploy
   ```

6. Nạp bộ dữ liệu demo đầy đủ (67 tài khoản, 50 dự án, 120 ticket; xem [Bộ dữ liệu demo đầy đủ](#bộ-dữ-liệu-demo-đầy-đủ)):

   ```bash
   npm run db:seed:dataset -- --database=helpdesk_dev --confirm=create-demo-dataset --allow-public-key-retrieval
   ```

7. Chạy backend (cổng 3000) trong terminal này, rồi mở terminal thứ hai chạy frontend:

   ```bash
   npm run dev
   ```

   ```bash
   cd client
   npm ci
   npm run dev
   ```

   Vite in địa chỉ ở dòng `Local` (thường là `http://localhost:5173`). Frontend gọi `/api/v1` cùng origin và Vite chuyển tiếp tới backend ở `http://127.0.0.1:3000`. Kiểm tra backend bằng `GET http://127.0.0.1:3000/api/v1/health`, kết quả `200` với `{"data":{"status":"ok"}}`.

8. Đăng nhập bằng `admin01@demo.example.test` và mật khẩu bạn đặt ở `SEED_DEMO_PASSWORD`. Các tài khoản khác theo mẫu `agent01@demo.example.test`, `customer01@demo.example.test`. Làm theo [Hướng dẫn HR và người kiểm thử](#hướng-dẫn-hr-và-người-kiểm-thử) để thử các luồng.

### Cách B: dùng database demo riêng `helpdesk_demo`

Dùng khi bạn muốn giữ nguyên `helpdesk_dev` và để người khác thao tác thoải mái trên một database chỉ chứa dữ liệu demo. Khi volume MySQL còn trống, `docker compose up` tạo sẵn `helpdesk_demo` cùng hai database kia và cấp quyền như cho `helpdesk_dev`. Các lệnh chỉ chạy trên MySQL local `127.0.0.1:3307`.

1. Làm đủ các bước 1 đến 4 của Cách A (tạo `.env`, khởi động MySQL, cấu hình `server/.env`, cài dependency).
2. Trong `server/`, áp migration lên `helpdesk_demo` (ghi vào database trong container của bạn):

   ```bash
   CHECKPOINT_DISABLE=1 MIGRATE_TARGET_DATABASE=helpdesk_demo npx --no-install prisma migrate deploy
   ```

3. Nạp dữ liệu demo vào `helpdesk_demo`. Biến `DATABASE_URL` trong lệnh được ưu tiên hơn `server/.env`, nên không phải sửa file này. Đích khác mặc định phải khai báo bằng `--allow-target`. Thay `<mat-khau-app>` bằng mật khẩu `helpdesk_app` của bạn:

   ```bash
   DATABASE_URL='mysql://helpdesk_app:<mat-khau-app>@127.0.0.1:3307/helpdesk_demo' npm run db:seed:dataset -- --database=helpdesk_demo --allow-target=127.0.0.1:3307/helpdesk_demo --confirm=create-demo-dataset --allow-public-key-retrieval
   ```

4. Chạy backend trên database demo, rồi chạy frontend như bước 7 của Cách A:

   ```bash
   npm run dev:demo
   ```

   `dev:demo` đọc `DATABASE_URL` từ `server/.env`, chỉ chấp nhận host `127.0.0.1`, cổng `3307`, user `helpdesk_app`, đổi tên database sang `helpdesk_demo` và in nhãn database đích (không in mật khẩu). Lệnh không seed, không migration và không ghi `.env`.

> **Volume MySQL đã tạo từ trước:** script khởi tạo chỉ chạy khi volume còn trống, nên `helpdesk_demo` sẽ chưa có. Tạo thủ công rồi tiếp tục từ bước 2. Ở thư mục gốc, mở MySQL bằng tài khoản root (nhập `MYSQL_ROOT_PASSWORD` khi được hỏi):
>
> ```bash
> docker compose exec mysql mysql -uroot -p
> ```
>
> ```sql
> CREATE DATABASE helpdesk_demo CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
> GRANT ALL PRIVILEGES ON `helpdesk\_demo`.* TO 'helpdesk_migrator'@'%';
> GRANT SELECT, INSERT, UPDATE, DELETE ON `helpdesk\_demo`.* TO 'helpdesk_app'@'%';
> ```

### Dừng và dọn

- Dừng backend và frontend bằng `Ctrl+C` ở từng terminal.
- `docker compose down` dừng container và giữ dữ liệu. Thêm `-v` để xóa volume cùng toàn bộ dữ liệu trong container.
- Tài khoản demo dùng chung một mật khẩu. Chỉ dùng với dữ liệu giả ở local, không dùng cho môi trường có người dùng thật.

## Thiết lập và chạy dự án

Repo gồm backend trong `server/` và frontend trong `client/`, mỗi phần có manifest và lockfile riêng. `package.json` ở thư mục gốc chỉ chứa script ngắn gọi sang hai phần này (ví dụ `npm run server:test`, `npm run client:dev`). Backend có lệnh seed [dữ liệu demo](#dữ-liệu-demo) cho database dev, chỉ tạo dữ liệu nền (tài khoản, dự án, chính sách, SLA). Bộ ticket demo đầy đủ do lệnh riêng `db:seed:dataset` tạo, xem [Bộ dữ liệu demo đầy đủ](#bộ-dữ-liệu-demo-đầy-đủ); lệnh này chỉ chạy trên database demo cô lập. Frontend chạy bằng `npm run dev` trong `client/` và cần backend đang chạy.

Chạy backend cần Node.js 26.13.1. Trong thư mục `server/`:

```bash
npm ci --ignore-scripts
npm run db:validate
npm run db:generate
npm run typecheck
npm run build
npm test
npm start
```

`npm run db:generate` sinh Prisma Client vào `server/src/generated/` (Git bỏ qua) và cần chạy trước `typecheck`, `build`. Prisma CLI có thể tải engine ở lần chạy đầu. Các lệnh trên không cần database.

Server nghe tại `127.0.0.1`, cổng 3000 hoặc theo biến môi trường `PORT`. `GET http://127.0.0.1:3000/api/v1/health` trả `200` với `{"data":{"status":"ok"}}`. Khi phát triển, dùng `npm run dev` để chạy từ mã nguồn.

Để chạy API với database demo cô lập `helpdesk_demo`, dùng `npm run dev:demo` trong `server/`. Lệnh đọc `DATABASE_URL` từ `server/.env`, chỉ chấp nhận host `127.0.0.1`, cổng `3307`, user `helpdesk_app`, đổi tên database sang `helpdesk_demo` và đặt `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=1` cho riêng tiến trình API đó. Lệnh dừng nếu host, cổng hoặc user không khớp, chỉ in nhãn database đích, không seed, không migration và không ghi `.env`. Database `helpdesk_demo` phải được tạo và seed trước bằng các bước trong [Bộ dữ liệu demo đầy đủ](#bộ-dữ-liệu-demo-đầy-đủ).

Để đổi cấu hình local, sao chép `server/.env.example` thành `server/.env`. `npm start` và `npm run dev` đọc file này nếu có. Cấu hình không hợp lệ làm server dừng khi khởi động. Lỗi API trả JSON theo [mục 3 của thiết kế API](docs/05-api-design.md#3-hợp-đồng-lỗi).

### MySQL local

> Đã kiểm trên Windows 11 với Docker Desktop và MySQL 8.4.13. Job CI `Server migration and database tests` áp migration và chạy test database trên MySQL 8.4.13 tạm thời. Database local mới tạo chưa có bảng. Cần áp migration vào `helpdesk_test` trước khi chạy test database.

[compose.yaml](compose.yaml) chạy MySQL 8.4.13 tại `127.0.0.1:3307`. Khi volume còn trống, [script khởi tạo](infra/mysql/init/01-init.sh) tạo ba database `helpdesk_dev`, `helpdesk_test`, `helpdesk_demo` và hai tài khoản: `helpdesk_migrator` cho Prisma CLI, `helpdesk_app` cho ứng dụng với quyền đọc, ghi dữ liệu.

1. Sao chép `.env.example` ở thư mục gốc thành `.env` và thay mọi giá trị trong `<...>`. Mật khẩu chỉ gồm chữ và số.
2. Sao chép `server/.env.example` thành `server/.env` và điền cùng mật khẩu vào hai chuỗi kết nối.
3. Bật Docker, rồi chạy ở thư mục gốc: `docker compose up -d --wait mysql`.
4. Trong `server/`, sau `npm run db:generate`, kiểm kết nối bằng tài khoản ứng dụng (cú pháp Git Bash):

```bash
CHECKPOINT_DISABLE=1 npm run db:check -- --expect-database=helpdesk_dev --allow-public-key-retrieval
```

`db:check` chỉ đọc. Lệnh thất bại nếu tài khoản không phải `helpdesk_app` hoặc database đang dùng khác tên được chỉ định.

Cờ `--allow-public-key-retrieval` chỉ dành cho MySQL dev qua loopback, không dùng cho môi trường khác. Cờ mặc định tắt và chỉ nhận host `127.0.0.1`, `::1` hoặc `localhost`. Khi bật, kết nối không có TLS chấp nhận public key do phía server gửi để xác thực.

Kết quả kiểm trên Windows ngày 05/12/2026:

- Sau khi restart MySQL, lệnh trên đạt với `user=helpdesk_app`, `database=helpdesk_dev`, phiên bản 8.4.13.
- Cũng sau một lần restart, chạy không có cờ bị lỗi `P2010`. Nguyên nhân nhiều khả năng là cache xác thực `caching_sha2_password` đã trống. Mã lỗi của driver chưa được xem.
- `SHOW GRANTS` khớp quyền mô tả ở trên cho cả hai database. `prisma db execute` chạy được `SELECT 1` bằng tài khoản migrator.
- Chưa kiểm: các nhánh lỗi của `db:check` về sai tài khoản, sai database và host ngoài loopback.

Script khởi tạo đã chạy trên runner Linux trong job CI `Server migration and database tests` ở commit `397cad8`.

`docker compose down` dừng container và giữ dữ liệu. Thêm `-v` sẽ xóa volume cùng toàn bộ dữ liệu.

#### Schema, migration và test database

[Schema Prisma](server/prisma/schema.prisma) có 14 model. [Migration khởi tạo](server/prisma/migrations/20261205163645_init/migration.sql) đặt collation `utf8mb4_0900_ai_ci`, tạo ba cột generated cho ràng buộc duy nhất có điều kiện và 13 ràng buộc `CHECK`. Schema Prisma không biểu diễn được cột generated và `CHECK`.

Kết quả diễn tập ngày 05/12/2026 trên container tạm MySQL 8.4.13: áp migration thành công, `prisma migrate diff` không báo khác biệt và 47/47 test database đạt, gồm ba ca tài khoản `helpdesk_app` bị từ chối DDL.

Kết quả trên MySQL local, Windows, ngày 06/12/2026:

- `helpdesk_test`: áp migration thành công, `prisma migrate diff` không báo khác biệt, 44 test database đạt và ba ca DDL được bỏ qua vì đây không phải container dùng một lần. 14 bảng nghiệp vụ còn rỗng sau test.
- `helpdesk_dev`: áp migration thành công, `prisma migrate diff` không báo khác biệt và `db:check` đạt. Ngay sau khi áp migration, trước khi seed, 14 bảng nghiệp vụ còn rỗng. Không chạy test database trên database này.

Prisma CLI mặc định dùng database ghi trong `MIGRATE_DATABASE_URL`. Để chọn database khác trên MySQL local mà không sửa `server/.env`, đặt `MIGRATE_TARGET_DATABASE` là `helpdesk_dev`, `helpdesk_test` hoặc `helpdesk_demo` cho lệnh cần chạy. Khi đó URL phải là `mysql://` tại `127.0.0.1:3307` với user `helpdesk_migrator`, không có query (`?...`) hay fragment (`#...`), và cấu hình chỉ thay tên database. Tên database khác, kể cả chuỗi rỗng, hoặc URL không đạt các điều kiện này làm lệnh dừng với lỗi. Không đặt biến thì URL được giữ nguyên.

Ví dụ lệnh chỉ đọc trong `server/` (cú pháp Git Bash):

```bash
CHECKPOINT_DISABLE=1 MIGRATE_TARGET_DATABASE=helpdesk_test npx --no-install prisma migrate status
```

Thay `status` bằng `deploy` để áp migration vào database đã chọn. Lệnh `deploy` ghi vào database.

`npm test` không gồm test database. `npm run test:db` cần `TEST_DATABASE_URL` riêng, đặt trong môi trường hoặc `server/.env.test`, và chỉ nhận `helpdesk_test` trên loopback với tài khoản `helpdesk_app`. Ba ca DDL chỉ chạy trên container dùng một lần.

Trên Windows, chạy Vitest (`npm test`, `npm run test:db`) từ đường dẫn có ký tự ổ đĩa viết hoa, ví dụ `D:\...`. Khi thư mục làm việc viết thường `d:\...`, Vitest không nạp được file test.

#### Dữ liệu demo

`db:seed` ghi dữ liệu giả vào `helpdesk_dev` bằng tài khoản ứng dụng. Trước đó, cài dependency, chạy `npm run db:generate` và tạo hai file `.env` theo các bước ở [MySQL local](#mysql-local). Thứ tự thao tác (cú pháp Git Bash):

1. Khởi động MySQL, ở thư mục gốc:

   ```bash
   docker compose up -d --wait mysql
   ```

2. Áp migration lên `helpdesk_dev`, trong `server/`. Lệnh này ghi vào database:

   ```bash
   CHECKPOINT_DISABLE=1 MIGRATE_TARGET_DATABASE=helpdesk_dev npx --no-install prisma migrate deploy
   ```

3. Đặt mật khẩu demo trong `server/.env`, thay `<mat-khau-demo>` bằng giá trị của bạn:

   ```bash
   SEED_DEMO_PASSWORD=<mat-khau-demo>
   ```

   Mật khẩu cần ít nhất 12 ký tự, không chứa `<` hoặc `>`. Nếu có `#`, đặt giá trị trong dấu nháy.

4. Chạy seed từ `server/`:

   ```bash
   npm run db:seed -- --database=helpdesk_dev --allow-public-key-retrieval
   ```

Lệnh chỉ nhận `DATABASE_URL` là `mysql://` tại `127.0.0.1:3307`, user `helpdesk_app`, database `helpdesk_dev`, không có query hay fragment.

`SEED_DEMO_PASSWORD` chỉ được dùng khi seed tạo tài khoản demo mới. Đổi biến rồi seed lại vẫn giữ mật khẩu đã lưu của tài khoản hiện có.

| Tài khoản                 | Vai trò    |
| ------------------------- | ---------- |
| `admin@example.test`      | `ADMIN`    |
| `agent@example.test`      | `AGENT`    |
| `agent-b@example.test`    | `AGENT`    |
| `customer@example.test`   | `CUSTOMER` |
| `customer-b@example.test` | `CUSTOMER` |

Các tài khoản do cùng một lần seed tạo dùng chung mật khẩu demo, lưu dưới dạng băm Argon2id với muối riêng. Có thể dùng chúng để đăng nhập qua `POST /api/v1/auth/login`.

#### Bộ dữ liệu demo đầy đủ

`db:seed:dataset` tạo một bộ dữ liệu giả đủ lớn để demo Customer, Agent, Admin, hàng chờ claim, SLA và báo cáo. Dữ liệu được sinh từ mã TypeScript tất định trong `server/scripts/seed/` (không có file SQL hay dump), mô phỏng đúng hình dạng bản ghi của các luồng nghiệp vụ thật rồi kiểm các bất biến (SLA, phân công, quyền hiển thị) trước khi ghi. Mọi mốc thời gian được tính lùi từ lúc chạy seed. Lệnh này độc lập với `db:seed` ở trên: cùng chạy được trên một database vì dùng miền email và mã dự án riêng.

> **Cảnh báo:** 67 tài khoản của bộ này dùng chung một mật khẩu demo. Chỉ chạy trên database demo cô lập chỉ chứa dữ liệu giả (local hoặc sandbox), không bao giờ trên production hay database có người dùng thật. Lệnh từ chối ghi nếu database có tài khoản có email không kết thúc bằng `.test`. Phát mật khẩu qua kênh riêng và đổi hoặc hủy sau buổi demo.

**Seed không tự chạy.** Khởi động API và deploy không gọi seed. Không có endpoint seed hay reset, và không có lệnh xóa: dọn dữ liệu cần quy trình riêng có duyệt.

| Nhóm                 | Số lượng                                                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tài khoản            | 2 Admin, 40 Agent, 25 Customer, email `admin01`…`customer25@demo.example.test`                                                                         |
| Dự án                | 50, mã `DEMO-P001`…`DEMO-P050`, mỗi Customer đúng 2; có dự án chưa bàn giao, gói hỗ trợ ngừng và hết bảo hành để thử lỗi tạo ticket                    |
| Ticket (120)         | 20 `PENDING_REVIEW`, 12 `REJECTED`, 16 `OPEN`, 18 `IN_PROGRESS`, 14 `WAITING_FOR_CUSTOMER`, 18 `RESOLVED`, 22 `CLOSED`; subject `[DEMO-001]`…`[DEMO-120]` |
| Phân công            | 80 ticket đã giao, mỗi Agent đúng 2; 8 `OPEN` chưa giao kèm claim `PENDING` để thử duyệt claim                                                         |
| Kèm theo             | claim đủ trạng thái, tin nhắn công khai và ghi chú nội bộ, sự kiện, thông báo đã đọc và chưa đọc, nhật ký audit                                         |
| SLA                  | cả `MET`, `BREACHED` đã và chưa hoàn tất, `ACTIVE`; ticket `WAITING_FOR_CUSTOMER` có Resolution `PAUSED`                                              |

Các chu kỳ SLA đang `ACTIVE` còn ít nhất 2 giờ đến hạn khi seed xong, nên worker nền không đổi dữ liệu lúc API khởi động. Khi đến hạn, worker sẽ đánh dấu `BREACHED` như bình thường.

**Biến môi trường** (đặt trong shell hoặc `server/.env`, không đưa vào Git):

| Biến                 | Ý nghĩa                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `DATABASE_URL`       | `mysql://` của tài khoản ứng dụng `helpdesk_app`, đúng database đích                     |
| `SEED_DEMO_PASSWORD` | mật khẩu chung của tài khoản demo, ít nhất 12 ký tự, không chứa `<` hoặc `>`; không được in |

**Xem kế hoạch, không cần database:**

```bash
npm run db:seed:dataset -- --dry-run
```

Lệnh in bảng số lượng sẽ tạo và không kết nối database.

**Seed thật.** Ghi vào database. Chạy từ `server/` sau khi áp migration:

```bash
npm run db:seed:dataset -- --database=helpdesk_dev --confirm=create-demo-dataset --allow-public-key-retrieval
```

- Đích mặc định là `127.0.0.1:3307/helpdesk_dev`. Đích khác chỉ được ghi khi thêm đúng `--allow-target=<host>:<port>/<tên>` và đó là sandbox chỉ có dữ liệu giả.
- Chỉ nhận tài khoản `helpdesk_app`, không dùng tài khoản migration hay root.
- Ghi trong một transaction: lỗi thì hủy cả nhóm. Chạy lại khi đã đủ bộ thì không ghi gì thêm. Nếu database có một phần hoặc khác bộ, lệnh dừng và báo xung đột trước khi ghi.
- Policy SLA `ACTIVE` đã có được giữ nguyên và dùng làm mốc. Priority nào thiếu thì seed tạo policy theo bảng [Mốc mặc định theo Priority](#mốc-mặc-định-theo-priority).

**Kiểm tra kết quả:**

1. Lệnh in dòng `db:seed:dataset đạt` kèm số bản ghi đã tạo, hoặc `bộ demo đã có đủ` nếu chạy lại. Số liệu khớp bảng trên.
2. Đăng nhập một tài khoản (ví dụ `admin01@demo.example.test`) qua `POST /api/v1/auth/login` với mật khẩu đã đặt, rồi gọi `GET /api/v1/reports/tickets`: tổng ticket phải tăng đúng 120 so với trước khi seed.
3. Đăng nhập Customer và Agent để xem danh sách ticket, thông báo và hàng chờ claim. Customer không thấy ghi chú nội bộ.

Test tự động của bộ dữ liệu nằm ở `server/test/unit/demo-dataset.test.ts` (không cần database) và `server/test/db/demo-dataset.test.ts` (cần MySQL disposable theo quy trình test database).

#### Luồng tài khoản

1. Admin đang hoạt động cấp tài khoản cho Customer, Agent hoặc Admin qua `POST /api/v1/admin/users`; không có tự đăng ký công khai. Tài khoản mới ở trạng thái `ACTIVE`. Dùng tài khoản seed chỉ cho local/demo.
2. Đăng nhập bằng email và mật khẩu để nhận access token. Dùng `GET /api/v1/auth/me` để lấy thông tin tài khoản hiện tại. Khi token hết hạn hoặc không còn hiệu lực, đăng nhập lại.
3. Bấm Đăng xuất để giao diện xóa token và dữ liệu theo tài khoản, rồi về màn đăng nhập. Thao tác này kết thúc phiên ở trình duyệt hiện tại. Token đã phát hành tiếp tục có hiệu lực đến khi hết hạn hoặc bị vô hiệu theo phiên bản xác thực.
4. Đổi tên qua `PATCH /api/v1/auth/me` hoặc đổi mật khẩu qua `POST /api/v1/auth/change-password`. Theo hợp đồng cập nhật, cả hai thao tác thành công đều vô hiệu token cũ và yêu cầu đăng nhập lại. Backend đã làm việc này cho cả hai thao tác: mỗi thao tác thành công tăng `authVersion` đúng một lần, làm token cũ mất hiệu lực, không cấp token mới và yêu cầu đăng nhập lại bằng mật khẩu hiện tại.

| Mã dự án       | Customer                  | Chính sách hỗ trợ     | Bàn giao, tính từ lần seed tạo dự án |
| -------------- | ------------------------- | --------------------- | ------------------------------------ |
| `PRJ-DEMO-001` | `customer@example.test`   | không thời hạn        | 30 ngày trước                        |
| `PRJ-DEMO-002` | `customer@example.test`   | bảo hành 90 ngày      | 10 ngày trước                        |
| `PRJ-DEMO-003` | `customer@example.test`   | bảo hành 90 ngày      | 200 ngày trước, đã hết hạn           |
| `PRJ-DEMO-004` | `customer@example.test`   | không thời hạn        | chưa bàn giao                        |
| `PRJ-DEMO-005` | `customer@example.test`   | đã ngừng (`INACTIVE`) | 30 ngày trước                        |
| `PRJ-DEMO-101` | `customer-b@example.test` | không thời hạn        | 30 ngày trước                        |

Seed cũng tạo SLA `ACTIVE` cho bốn Priority theo bảng [Mốc mặc định theo Priority](#mốc-mặc-định-theo-priority). `db:seed` không tạo ticket; ticket demo do `db:seed:dataset` tạo theo hướng dẫn ở [Bộ dữ liệu demo đầy đủ](#bộ-dữ-liệu-demo-đầy-đủ), chỉ trên database demo cô lập.

Chạy lại chỉ tạo bản ghi còn thiếu, không sửa, xóa hay đặt lại mật khẩu. Vì vậy `PRJ-DEMO-002` hết bảo hành khoảng 80 ngày sau lần seed đầu. Lệnh dừng mà không ghi gì nếu email demo đã có với vai trò hoặc trạng thái khác, mã dự án demo thuộc Customer khác, hoặc có hai chính sách hỗ trợ trùng tên demo. SLA `ACTIVE` khác số phút, và chính sách hỗ trợ hoặc dự án đã bị đổi, được giữ nguyên và báo ra.

Kết quả trên MySQL local, Windows, ngày 06/12/2026, sau khi thêm seed: `helpdesk_test` có 50 ca test database đạt và ba ca DDL được bỏ qua. Trên `helpdesk_dev`, lần seed đầu tạo 5 tài khoản, 3 chính sách hỗ trợ, 6 dự án và 4 SLA, lần hai không tạo thêm.

### Hướng dẫn HR và người kiểm thử

> **BẮT ĐẦU TỪ MỘT TÀI KHOẢN ADMIN ĐƯỢC CẤP**
>
> Hướng dẫn này áp dụng trên bản ứng dụng đã tích hợp frontend và backend, đang trỏ đúng môi trường được phép kiểm thử. Làm lần lượt các bước bên dưới để tạo tài khoản Agent/Customer, gắn Project đủ điều kiện cho Customer và kiểm tra hai luồng ticket chính. Không cần tự đăng ký Admin công khai. Mỗi người dùng một tài khoản riêng; không chia sẻ mật khẩu Admin hoặc dùng tài khoản demo chung trên môi trường thật.

#### A. Chuẩn bị tài khoản và dữ liệu

1. **Đăng nhập Admin.** Mở ứng dụng, đăng nhập bằng email và mật khẩu Admin được cấp. Nếu thông tin không vào được, báo người vận hành kiểm tra tài khoản đang `ACTIVE` và backend/database của đúng môi trường; không tự chạy seed trên production.
2. **Tạo Customer.** Mở **Users → Create user**, nhập họ tên, email duy nhất, mật khẩu ban đầu và chọn role **Customer**. Tài khoản mới được tạo ở trạng thái `ACTIVE`. Gửi thông tin đăng nhập riêng cho đúng người qua kênh an toàn; yêu cầu họ tự đăng nhập và đổi mật khẩu trong **Account settings**.
3. **Tạo Agent.** Tại **Users → Create user**, tạo một tài khoản khác với role **Agent**, email và mật khẩu riêng. Đăng nhập thử bằng tài khoản đó để xác nhận vào được khu vực Agent. Một Agent mới chưa có ticket được giao là bình thường.
4. **Tạo Support Policy.** Mở **Support policies → Create**. Đặt tên, phạm vi hỗ trợ dễ hiểu (ví dụ bảo trì/sửa lỗi phần mềm đã bàn giao), ghi ngoại lệ nếu có và chọn số ngày bảo hành phù hợp. Chính sách mới phải ở trạng thái **Active** để dùng cho Project. Chỉ chọn bảo hành không giới hạn (`null`) khi đó thật sự là chính sách của dự án.
5. **Tạo Project cho Customer.** Mở **Projects → Create**, chọn đúng Customer vừa tạo và Support Policy đang Active; đặt mã Project duy nhất, dễ gửi cho Customer (ví dụ `PRJ-HR-001`). Nhập ngày hoàn thành và ngày bàn giao thực tế; ngày bàn giao phải có và không ở tương lai. Với chính sách có thời hạn bảo hành, ngày hiện tại phải còn trong hạn. Customer chỉ tạo được ticket bằng mã của Project thuộc chính họ và còn đủ điều kiện hỗ trợ.
6. **Kiểm tra Default SLAs.** Mở **Default SLAs** và xác nhận các Priority cần thử có cấu hình đang Active cho cả First Response và Resolution. Nếu thiếu, Admin thiết lập theo chính sách demo đã thống nhất trước khi tạo ticket. Không thay đổi SLA mặc định chỉ để “làm cho test chạy”; thay đổi chỉ áp dụng cho ticket được duyệt sau đó, không sửa snapshot của ticket cũ.
7. **Ghi lại thông tin cần cho buổi test:** email Customer, email Agent, mã Project, Priority sẽ thử và người đang giữ mỗi tài khoản. Không ghi mật khẩu hoặc token vào README, ảnh chụp, log hay ticket.

#### B. Luồng 1 — Customer gửi ticket, Agent xử lý, Admin đóng

1. **Customer gửi yêu cầu.** Đăng nhập Customer, chọn **Submit a request**, nhập đúng mã Project đã gắn với tài khoản này, tiêu đề, mô tả và Priority. Chọn SLA đề xuất nếu màn hình yêu cầu, rồi gửi.
   - **Đạt:** ticket được tạo một lần, hiện trong **My requests** với trạng thái xét duyệt **Pending review** (`PENDING_REVIEW`). Chưa có processing status, Agent phụ trách hay SLA đã bắt đầu.
   - **Nếu bị từ chối:** kiểm tra mã Project, Customer sở hữu Project, chính sách Active, ngày bàn giao và hạn bảo hành. Không tạo thêm Project/mã trùng để né lỗi.
2. **Admin xét duyệt.** Đăng nhập Admin, mở **Pending review**, chọn đúng ticket và đọc nội dung. Chọn **Accept**, Priority cuối cùng và quyết định dùng SLA đề xuất hay mặc định. Nếu Priority hoặc SLA chính thức khác đề xuất, nhập lý do.
   - **Đạt:** ticket chuyển thành `ACCEPTED / OPEN`, hai SLA chính thức được lưu và Customer nhận thông báo quyết định.
   - **Không đạt:** thiếu lý do khi có điều chỉnh phải bị từ chối; ticket không được nhận trạng thái xử lý nửa chừng.
3. **Admin phân công Agent.** Chọn Agent vừa tạo trong danh sách Agent đang Active và xác nhận phân công ban đầu.
   - **Đạt:** ticket hiển thị Agent phụ trách; Agent đó thấy ticket trong **Work queue**. Agent khác không được xử lý ticket này.
4. **Agent bắt đầu và trao đổi.** Đăng nhập Agent được giao, mở ticket, chọn **Start**. Gửi một phản hồi công khai cho Customer. Có thể thêm **Internal note** để thử ghi chú nội bộ.
   - **Đạt:** trạng thái thành `IN_PROGRESS`; phản hồi công khai xuất hiện ở phía Customer; internal note chỉ hiện cho nhân viên, Customer không nhìn thấy cả nội dung lẫn event nội bộ.
5. **(Tùy chọn) Kiểm tra chờ Customer.** Agent chọn yêu cầu bổ sung thông tin và nhập lời nhắn công khai. Customer mở ticket, đọc yêu cầu và gửi bổ sung. Agent tiếp tục bằng **Resume**.
   - **Đạt:** ticket lần lượt chuyển `WAITING_FOR_CUSTOMER` rồi `IN_PROGRESS`; Customer thấy lời nhắn và nhận thông báo. Chỉ Resolution SLA tạm dừng trong thời gian chờ; First Response không bị tạm dừng.
6. **Agent hoàn tất.** Agent chọn **Resolve**, nhập tóm tắt công khai.
   - **Đạt:** ticket thành `RESOLVED`; Customer đọc được tóm tắt trong trao đổi/lịch sử. Kết quả SLA hiển thị theo phản hồi backend.
7. **Admin đóng.** Admin mở ticket đã `RESOLVED` và chọn **Close**.
   - **Đạt:** ticket thành `CLOSED`, kết quả SLA được giữ nguyên và Customer nhận thông báo đóng ticket. Ticket vẫn còn trong lịch sử để tra cứu.

#### C. Luồng 2 — Ticket bị từ chối

1. Customer gửi ticket thứ hai bằng cùng Project đủ điều kiện, với nội dung khác luồng 1.
2. Admin mở **Pending review**, chọn ticket và dùng **Reject** với lý do cụ thể.
3. Customer kiểm tra **My requests** và thông báo.

**Đạt:** ticket có intake status `REJECTED`, lý do từ chối được lưu và Customer nhận thông báo. Ticket không có processing status, không được phân công, không có SLA cycle và không xuất hiện như ticket đang xử lý. Không thể accept hoặc reject lần nữa một ticket đã được quyết định.

#### D. Luồng đăng ký nhận (claim) — kiểm tra thay cho phân công trực tiếp

Đây là nhánh thay thế bước phân công trực tiếp ở luồng 1, không làm trên ticket đã có Agent phụ trách:

1. Admin accept một ticket và để chưa phân công.
2. Agent đang Active gửi **Claim request** từ ticket; Admin mở danh sách yêu cầu và **Approve** hoặc **Reject**.
3. Nếu Approve, xác nhận Agent đó trở thành người phụ trách và thấy ticket trong Work queue. Nếu Reject, xác nhận Agent không được xử lý và ticket vẫn chưa có người phụ trách.

#### E. Kiểm tra quyền và cách xác nhận hoàn tất

- Customer A không thấy ticket của Customer B; thử mở trực tiếp ticket của B phải không tiết lộ nội dung.
- Agent không được giao không thể bắt đầu, gửi nội dung xử lý hoặc resolve ticket của Agent khác.
- Customer không đọc được Internal note hoặc event chỉ dành cho nhân viên.
- Customer không gọi được trang/quản trị; Agent không thực hiện được thao tác chỉ dành cho Admin.
- Admin xem được users, projects, support policies, Default SLAs, audit log và reports theo quyền; Agent chỉ xem reports trong phạm vi ticket được giao.
- Với mỗi bước ghi, kiểm tra trạng thái và nội dung sau khi API trả thành công; tải lại trang để xác nhận dữ liệu vẫn còn. Không bấm gửi lặp nếu chưa biết request trước đã được ghi hay chưa.

**Buổi test đạt khi** tạo được ít nhất một ticket đi hết `PENDING_REVIEW → ACCEPTED/OPEN → IN_PROGRESS → RESOLVED → CLOSED`, một ticket khác đi tới `REJECTED`, Customer xem được nội dung công khai nhưng không thấy nội bộ, quyền giữa các tài khoản đúng như trên, và kết quả SLA/notification hiển thị theo dữ liệu backend. Ghi lại ID ticket, bước lỗi và ảnh đã che email/token nếu cần báo lỗi.

> **Môi trường thật:** các bước tạo user, policy, Project và ticket đều ghi dữ liệu. Chỉ chạy trên môi trường đã được người quản lý cho phép. Dùng tài khoản riêng, dữ liệu giả/được phép, mã Project riêng cho từng Customer và không chạy `db:seed` trên production. Tài khoản seed, Project demo và ticket `[SMOKE]` chỉ phục vụ local/demo theo cấu hình; không mặc định có sẵn trên production.

### Quy trình thiết lập local

Với database local mới, làm theo [Thiết lập và chạy dự án](#thiết-lập-và-chạy-dự-án), [MySQL local](#mysql-local) và [Dữ liệu demo](#dữ-liệu-demo). Sau khi có tài khoản Admin và dữ liệu nền, dùng [Hướng dẫn HR và người kiểm thử](#hướng-dẫn-hr-và-người-kiểm-thử) để tạo user/project và chạy các luồng nghiệp vụ trên giao diện. Không dùng các bước tạo dữ liệu demo local cho production.

## Cấu hình môi trường

Biến backend hiện có nằm trong [server/.env.example](server/.env.example), gồm `PORT`, `DATABASE_URL`, `MIGRATE_DATABASE_URL`, `SEED_DEMO_PASSWORD`, `JWT_SECRET`, `JWT_ISSUER` và `JWT_AUDIENCE`. Dùng giá trị riêng theo môi trường; không đưa secret thật vào Git hoặc frontend bundle. File [.env.example](.env.example) ở thư mục gốc cung cấp mật khẩu cho Docker Compose local. File [client/.env.example](client/.env.example) chỉ có `API_PROXY_TARGET`, tùy chọn, dùng cho proxy của máy dev.

- Dùng dữ liệu giả và thông tin kết nối dành cho dev/test.
- Giữ bí mật ngoài Git. File `.env.example` khi được thêm chỉ chứa giá trị mẫu.
- Tách cấu hình frontend, backend và môi trường triển khai khi cần.

## Mục tiêu kiểm thử

| Nhóm                    | Kịch bản cần kiểm tra                                                                                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phân quyền              | Customer A không thể tạo ticket bằng mã dự án của B, đọc ticket của B, xem ghi chú nội bộ hoặc truy cập thông báo của người khác. Agent đang chờ duyệt đăng ký chưa được xử lý ticket.                        |
| Mã dự án                | Mã hợp lệ của Customer tạo ticket với đúng `project_id`. Mã không tồn tại và mã thuộc Customer khác trả cùng lỗi. Mã của dự án không đủ điều kiện hỗ trợ bị từ chối.                                          |
| Xét duyệt               | Backend chỉ nhận các mốc được phép. Khi dùng mốc mặc định của Priority cuối cùng, hệ thống giữ đề xuất gốc, ghi lý do thay đổi và thông báo cho Customer. Ticket bị từ chối không chạy SLA.                   |
| Phân công và trạng thái | Duyệt đăng ký và phân công trực tiếp đồng thời vẫn chỉ tạo một người phụ trách. Agent chưa được giao không thể xử lý. Chỉ Admin được đóng ticket đã `RESOLVED`.                                               |
| SLA                     | Hai SLA cùng bắt đầu khi chấp nhận. Lời nhắn công khai đủ điều kiện đầu tiên, kể cả lời nhắn khi chuyển sang chờ, hoàn tất First Response. Chỉ Resolution tạm dừng. Kiểm tra hoàn tất trước, đúng và sau hạn. |
| Thông báo               | Customer xem tóm tắt công khai ở `RESOLVED` và nhận thông báo hoàn tất khi Admin đóng. Nếu lưu thông báo bắt buộc thất bại, thao tác liên quan không được ghi dở dang.                                        |
| Toàn vẹn dữ liệu        | Ticket và bản ghi xét duyệt được tạo cùng giao dịch. Phân công, lịch sử và sự kiện liên quan nhất quán. Đổi chính sách không tự đổi mốc đã xác nhận của ticket cũ.                                            |

## Bảo mật và toàn vẹn dữ liệu

- Xác minh chữ ký JWT, thuật toán cho phép, thời hạn, issuer và audience theo cấu hình. Backend dùng danh tính đã xác thực để kiểm tra trạng thái tài khoản, vai trò hiện tại và quyền trên từng dự án, ticket và thông báo.
- Kiểm tra body, params, query, điều kiện chuyển trạng thái và tổ hợp Priority/SLA theo cấu hình.
- Giới hạn dữ liệu trả về cho Customer. Giữ ghi chú nội bộ và sự kiện dành cho nhân viên trong đúng phạm vi quyền.
- Dùng giao dịch cho cập nhật nhiều bản ghi và kiểm tra xung đột khi phân công đồng thời.
- Ghi người thực hiện, thời điểm và giá trị trước, sau khi có thay đổi quan trọng. Lưu thời điểm nhất quán theo UTC.
- Vô hiệu hóa người dùng và chính sách đã được tham chiếu để giữ lịch sử. Bảo toàn hồ sơ dự án có ticket liên quan.
- Lưu bản băm mật khẩu và bảo vệ thông tin xác thực khỏi log và phản hồi API.

Khóa ngoại bảo đảm bản ghi tham chiếu tồn tại. Dịch vụ nghiệp vụ kiểm tra bản ghi đó có đủ điều kiện và người dùng có quyền thực hiện thao tác hay không.

## Ngoài phạm vi MVP

- Danh sách dự án để Customer chọn khi tạo ticket.
- Đổi hoặc bỏ phân công Agent sau khi đã phân công ban đầu.
- Chuyển thẳng `WAITING_FOR_CUSTOMER → RESOLVED` và mở lại ticket đã `RESOLVED`.
- SaaS đa tenant hoặc nhiều workspace độc lập.
- Microservices, Kubernetes, Kafka hoặc RabbitMQ.
- Redis, tác vụ nền BullMQ và cập nhật WebSocket.
- Email, SMS, Slack, WhatsApp và các kênh thông báo bên ngoài.
- Tự đổi email đăng nhập và khôi phục mật khẩu qua email.
- Tệp đính kèm và hạ tầng lưu tệp riêng.
- Phân loại ticket bằng AI hoặc chatbot.
- Kho kiến thức, chat trực tiếp và tiếp nhận đa kênh.
- Lịch SLA theo giờ làm việc, ngày nghỉ và quy tắc múi giờ phức tạp.
- Trình tạo quy trình động hoặc bộ máy phân quyền có thể cấu hình.

## Lộ trình phát triển

### Hai mốc triển khai

C01–C40 là số thứ tự commit dự kiến.

- **Mốc demo (C01–C30):** đăng nhập, tạo và đọc ticket, xét duyệt, claim, phân công, trao đổi, hai SLA, quy trình xử lý, timeline, thông báo, giao diện ba vai trò và CI.
- **Mốc hoàn thiện (C31–C40):** OpenAPI và Swagger UI, quản trị kèm audit, báo cáo, dashboard, E2E trên trình duyệt và CD.

Cả hai mốc thuộc phạm vi dự án. Chỉ coi MVP hoàn tất sau khi xong mốc hoàn thiện và đối chiếu tiêu chí nghiệm thu.

### 1. Yêu cầu và nền tảng

- [x] Xác định phạm vi MVP, vai trò và quy tắc phân quyền.
- [x] Viết quy trình ticket, quy tắc SLA và bản nháp mô hình dữ liệu.
- [x] Viết [hợp đồng API](docs/05-api-design.md) cho luồng demo.
- [ ] Hoàn thiện khung ứng dụng và cách chạy local.

### 2. Nền tảng backend

- [ ] Hoàn thiện cấu hình Express 5, TypeScript và xử lý lỗi tập trung.
- [ ] Thêm endpoint health, xác thực JWT và phân quyền.
- [x] Cấu hình Prisma/MySQL, tạo migration ban đầu và seed dữ liệu dev.

### 3. Luồng ticket

- [ ] Quản lý hồ sơ dự án, chính sách hỗ trợ và cặp mốc mặc định theo Priority.
- [ ] Tạo ticket bằng mã dự án, kiểm tra quyền sở hữu và phạm vi hỗ trợ, xét duyệt và lưu lịch sử quyết định.
- [ ] Triển khai đăng ký nhận, phân công, phản hồi công khai và ghi chú nội bộ.
- [ ] Kiểm tra chuyển trạng thái, ghi sự kiện và gửi thông báo cần thiết.

### 4. SLA và theo dõi vận hành

- [ ] Triển khai First Response, Resolution và theo dõi vi phạm theo quy tắc đã chốt.
- [ ] Thêm màn hình thông báo, dashboard và báo cáo SLA cơ bản.
- [ ] Mô tả endpoint bằng OpenAPI và Swagger UI.

### 5. Tích hợp và kiểm chứng

- [ ] Xây giao diện ba vai trò và tích hợp REST API.
- [ ] Thêm test đơn vị, test API và test phân công cạnh tranh, rollback.
- [ ] Chuẩn bị dữ liệu giả và chạy thử toàn bộ luồng trước khi viết hướng dẫn demo và triển khai.

## Tài liệu dự án

| Tài liệu                                                       | Nội dung                                                             |
| -------------------------------------------------------------- | -------------------------------------------------------------------- |
| [01 — Phạm vi dự án](docs/01-project-scope.md)                 | Phạm vi hỗ trợ, tính năng MVP và tiêu chí nghiệm thu.                |
| [02 — Vai trò và phân quyền](docs/02-roles-and-permissions.md) | Quyền truy cập dự án, ticket, tin nhắn và thông báo.                 |
| [03 — Quy trình và SLA](docs/03-workflow-and-sla.md)           | Tiếp nhận, xét duyệt, phân công, chuyển trạng thái và tính thời hạn. |
| [04 — Mô hình dữ liệu](docs/04-data-model.md)                  | Bảng, quan hệ, ràng buộc, chỉ mục và yêu cầu giao dịch.              |
| [05 — Thiết kế REST API](docs/05-api-design.md) | Endpoint, quyền truy cập, request, response, mã lỗi và ví dụ demo. |

Khi thay đổi quy tắc nghiệp vụ, đối chiếu các tài liệu liên quan để phạm vi, phân quyền, luồng và mô hình dữ liệu nhất quán.

## Mục tiêu portfolio

Bản demo dùng dữ liệu giả. Customer nhập mã dự án của mình và gửi ticket. Admin duyệt, xác nhận SLA và phân công ban đầu. Agent phản hồi công khai, xử lý xong và ghi tóm tắt ở `RESOLVED` để Customer xem. Admin đóng ticket sang `CLOSED`, Customer nhận thông báo hoàn tất trong web. Luồng thứ hai minh họa Admin từ chối với lý do và SLA không bắt đầu.

Qua luồng đó, dự án thể hiện phân quyền theo tài nguyên, mô hình dữ liệu quan hệ, thiết kế giao dịch an toàn, tính thời hạn SLA và khả năng kiểm tra lại quyết định qua lịch sử.