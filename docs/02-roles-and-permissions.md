# 02 — Vai trò và phân quyền

## 1. Nguyên tắc phân quyền

### 1.1. Phạm vi hệ thống

MVP hỗ trợ một workspace. Các quyền trong tài liệu áp dụng trong workspace đó. Hỗ trợ nhiều tổ chức độc lập và phân tách dữ liệu giữa các tenant nằm ngoài phạm vi MVP.

### 1.2. Kiểm tra quyền ở backend

Backend kiểm tra quyền trên mỗi thao tác. Ẩn nút hoặc chặn trang ở frontend giúp người dùng thao tác đúng, còn API và tầng nghiệp vụ vẫn phải kiểm tra quyền.

Hệ thống **từ chối mặc định**. Chỉ cho phép thao tác khi vai trò, quyền trên tài nguyên và điều kiện của quy trình đều phù hợp.

### 1.3. Vai trò và trạng thái của quy trình

Quyền thực hiện một thao tác phụ thuộc vào:

- Vai trò của người dùng.
- Quyền của người dùng trên dự án hoặc ticket cụ thể.
- Trạng thái xét duyệt và trạng thái xử lý của ticket.
- Agent đang phụ trách ticket.
- Các điều kiện nghiệp vụ của thao tác.

Backend kiểm tra các điều kiện tương ứng trên từng tài nguyên và từng yêu cầu.

### 1.4. Bảo vệ dữ liệu Customer

- Customer chỉ được xem các ticket do mình gửi và thông tin được phép của dự án gắn với các ticket đó.
- Phạm vi thông tin dự án hiển thị cho Customer được quy định tại mục 5.1.
- Phản hồi công khai hiển thị cho Customer có quyền truy cập ticket.
- Ghi chú nội bộ và dữ liệu dành cho nhân viên chỉ hiển thị cho Agent và Admin có quyền phù hợp.
- Lịch sử hoạt động phải được lọc theo quyền xem từng sự kiện.
- Chi tiết ticket của nhân viên tách Public replies, Internal notes và History theo dữ liệu được phép đọc. Comments của Customer chỉ hiển thị tin nhắn công khai. Quyền gửi tin nhắn hoặc ghi chú vẫn được kiểm theo vai trò, phân công và trạng thái ticket.

## 2. Vai trò

### 2.1. Customer

Customer là người gửi yêu cầu bảo trì hoặc sửa lỗi cho sản phẩm phần mềm công ty đã gia công cho mình. Customer có thể:

- Tạo ticket bằng mã dự án do công ty cấp cho mình, nếu dự án đủ điều kiện hỗ trợ.
- Đề xuất Priority khi tạo ticket.
- Xem mốc First Response SLA và Resolution SLA mặc định theo Priority đã chọn. Với từng mốc, Customer có thể giữ nguyên hoặc đề xuất tăng, giảm từng `1%` đến `20%`.
- Xem trạng thái xét duyệt, trạng thái xử lý và thông tin được phép của ticket mình gửi, gồm tóm tắt xử lý công khai khi ticket đã `RESOLVED`.
- Xem Priority và SLA chính thức, lý do Admin điều chỉnh hoặc từ chối ticket.
- Thêm bình luận công khai vào ticket của mình theo quy trình.
- Xem thông báo trong ứng dụng gửi cho mình.

Customer không có quyền:

- Tạo ticket thay người dùng khác bằng cách gửi một `requesterId` tùy ý.
- Xem hoặc dùng mã dự án của Customer khác, chỉnh hồ sơ dự án, quan hệ giữa dự án và khách hàng, hoặc cấu hình chính sách hỗ trợ.
- Chấp nhận hoặc từ chối ticket của mình, phân công Agent hoặc trực tiếp đổi trạng thái xử lý.
- Trực tiếp đổi Priority hoặc SLA đã được Admin xác nhận.
- Xem ghi chú nội bộ, dữ liệu quản trị hoặc ticket của Customer khác.

### 2.2. Agent

Agent là nhân viên hỗ trợ phụ trách xử lý ticket được giao. Agent có thể:

- Xem ticket trong workspace, kể cả ticket chưa được phân công khi chính sách truy cập cho phép.
- Đăng ký nhận ticket `ACCEPTED/OPEN` chưa có Agent phụ trách khi tài khoản còn hoạt động. Agent có thể xem trạng thái các yêu cầu đăng ký của mình.
- Xử lý ticket sau khi được phân công hợp lệ.
- Gửi phản hồi công khai, thêm ghi chú nội bộ và thực hiện các chuyển trạng thái được phép trên ticket mình được quyền xử lý.
- Xem thông tin dự án cần thiết để xử lý ticket mà mình được phép truy cập. Phạm vi xem dự án gắn với quyền trên ticket.
- Xem thông tin SLA, lịch sử hoạt động liên quan đến công việc và thông báo trong ứng dụng gửi cho mình.

Agent không có quyền:

- Duyệt hoặc từ chối yêu cầu đăng ký nhận ticket.
- Tự gán ticket cho mình hoặc cho Agent khác bằng cách bỏ qua quy trình.
- Xử lý ticket khi yêu cầu đăng ký nhận mới ở trạng thái `PENDING`.
- Chấp nhận hoặc từ chối ticket trong bước xét duyệt, hay chuyển ticket sang `CLOSED`.
- Tự đổi Priority hoặc SLA đã được Admin xác nhận.
- Quản lý hồ sơ dự án, chính sách hỗ trợ, cấu hình SLA, người dùng hoặc vai trò.

### 2.3. Admin

Admin phụ trách quản trị và điều phối quy trình. Admin có thể:

- Xem ticket trong workspace.
- Quản lý hồ sơ dự án, khách hàng của dự án, ngày hoàn thành, ngày bàn giao và chính sách hỗ trợ áp dụng.
- Chấp nhận hoặc từ chối ticket đang chờ xét duyệt.
- Xem Priority và hai mốc SLA Customer gửi. Admin xác nhận Priority và các mốc chính thức theo quy tắc tại mục 4.2.
- Ghi lý do bắt buộc khi điều chỉnh Priority/SLA hoặc từ chối ticket. Hệ thống thông báo ngay cho Customer về quyết định và lý do liên quan.
- Duyệt hoặc từ chối yêu cầu đăng ký nhận ticket.
- Phân công Agent ban đầu cho ticket đủ điều kiện.
- Đóng ticket đã `RESOLVED`. Các chuyển trạng thái xử lý trước đó do Agent đang phụ trách thực hiện.
- Quản lý người dùng, vai trò, các mức Priority và mốc SLA mặc định.
- Xem dashboard, báo cáo và lịch sử quản trị của workspace.

Admin phải tuân theo quy tắc toàn vẹn dữ liệu. Các quyết định quan trọng, đặc biệt là điều chỉnh Priority/SLA, phải được lưu vết và thông báo theo quy trình.

## 3. Ma trận quyền

| Thao tác | Customer | Agent | Admin |
|---|---|---|---|
| Đăng nhập | Có | Có | Có |
| Đăng xuất khỏi phiên trên giao diện | Có | Có | Có |
| Cấp tài khoản mới | Không | Không | Có, qua chức năng quản trị |
| Tự đổi tên hiển thị | Có, tài khoản đang hoạt động của mình | Có, tài khoản đang hoạt động của mình | Có, tài khoản đang hoạt động của mình |
| Tự đổi mật khẩu | Có, cần mật khẩu hiện tại | Có, cần mật khẩu hiện tại | Có, cần mật khẩu hiện tại |
| Xem thông tin dự án | Thông tin được phép trên ticket của mình | Theo quyền trên ticket và nhu cầu xử lý | Có |
| Quản lý hồ sơ dự án và chính sách hỗ trợ áp dụng | Không | Không | Có |
| Tạo ticket cho chính mình | Có, bằng mã dự án của mình đủ điều kiện hỗ trợ | Không trong MVP | Không trong MVP |
| Xem ticket của mình | Có | Nếu là người yêu cầu hoặc được chính sách cho phép | Có |
| Xem ticket trong workspace theo chính sách | Không | Có | Có |
| Đề xuất Priority khi tạo ticket | Có | Không | Xác nhận hoặc điều chỉnh khi xét duyệt |
| Đề xuất mốc SLA khi tạo ticket | Có, chọn mặc định hoặc tăng, giảm từng `1%` đến `20%` cho từng mốc | Không | Xác nhận khi xét duyệt |
| Chấp nhận hoặc từ chối ticket mới | Không | Không | Có |
| Xác nhận hoặc điều chỉnh Priority/SLA khi xét duyệt | Không | Không | Có |
| Ghi lý do điều chỉnh Priority/SLA | Không | Không | Bắt buộc khi điều chỉnh |
| Xem quyết định xét duyệt và lý do điều chỉnh | Ticket của mình | Theo quyền truy cập | Có |
| Xem lý do từ chối ticket | Ticket của mình | Theo quyền truy cập | Có |
| Đăng ký nhận ticket chưa phân công | Không | Có, khi còn hoạt động và ticket ở `ACCEPTED/OPEN` | Không |
| Duyệt hoặc từ chối yêu cầu đăng ký nhận ticket | Không | Không | Có |
| Phân công Agent ban đầu | Không | Không | Có, khi ticket ở `ACCEPTED/OPEN` và chưa có người phụ trách |
| Sửa Priority/SLA sau khi ticket được chấp nhận | Không | Không | Không trong MVP |
| Bắt đầu, chờ Customer, tiếp tục hoặc đánh dấu xử lý xong | Không | Chỉ Agent đang phụ trách, theo mục 4.5 | Không |
| Đóng ticket `RESOLVED` | Không | Không | Có |
| Gửi phản hồi công khai | Ticket của mình | Ticket được quyền xử lý | Ticket `ACCEPTED` ở `OPEN`, `IN_PROGRESS` hoặc `WAITING_FOR_CUSTOMER`. Không hoàn tất First Response |
| Thêm ghi chú nội bộ | Không | Theo quyền truy cập | Có |
| Đọc ghi chú nội bộ | Không | Theo quyền truy cập | Có |
| Xem lịch sử hoạt động của ticket | Sự kiện được phép trên ticket của mình | Theo quyền truy cập | Có |
| Xem thông báo trong ứng dụng gửi cho mình | Có | Có | Có |
| Quản lý người dùng và vai trò | Không | Không | Có |
| Quản lý Priority và các mốc SLA mặc định | Không | Không | Có |
| Xem dashboard và báo cáo của workspace | Không | Báo cáo vận hành giới hạn | Có |

Khi thực hiện từng thao tác, backend vẫn phải kiểm tra chủ sở hữu, trạng thái và điều kiện của quy trình.

Account settings hiển thị email đăng nhập ở chế độ chỉ đọc. Hai API tự phục vụ xác định tài khoản từ `sub` của JWT đã xác minh, không nhận ID tài khoản đích. Quyền quản trị người dùng của Admin tiếp tục áp dụng qua các endpoint quản trị theo [hợp đồng API](05-api-design.md#2-xác-thực-và-quyền-truy-cập).

MVP dùng tài khoản được Admin cấp hoặc tài khoản seed khi demo. Không có luồng tự đăng ký công khai. Người dùng ở cả ba vai trò có thể đăng xuất khỏi phiên trên giao diện. Tự đổi tên hiển thị hoặc mật khẩu thành công yêu cầu đăng nhập lại và không làm thay đổi quyền theo vai trò.

## 4. Quyền theo từng bước nghiệp vụ

### 4.1. Customer nhập mã dự án, chọn mức độ ưu tiên và gửi ticket

- Customer nhập mã dự án do công ty cấp. Backend tra đồng thời theo mã dự án và ID Customer từ phiên đã xác thực. Biểu mẫu MVP không yêu cầu mã khách hàng hoặc mã công ty.
- Backend kiểm tra dự án đã bàn giao và chính sách hỗ trợ đang hoạt động. Nếu chính sách có số ngày bảo hành, thời hạn tính từ lúc bàn giao. Nếu chính sách không quy định số ngày, backend không tự chặn theo hạn bảo hành.
- Mã không tồn tại và mã thuộc Customer khác trả cùng lỗi “Mã dự án không hợp lệ.” Nếu mã thuộc đúng Customer nhưng dự án không đủ điều kiện hỗ trợ, trả lỗi “Dự án này hiện không đủ điều kiện hỗ trợ.” Cả hai trường hợp đều dừng trước khi tạo ticket.
- Khi Customer chọn Priority, hệ thống hiển thị cặp mốc mặc định. Backend tính 41 mức phần trăm theo bước `1%` và kiểm tra hai số phút đề xuất độc lập theo mục 4.3 của tài liệu phạm vi. Chỉ Admin thiết lập hoặc cập nhật cấu hình mặc định và xác nhận SLA áp dụng trong bước xét duyệt.
- Ticket hợp lệ được lưu cùng đề xuất ban đầu ở trạng thái `PENDING_REVIEW`.
- Customer không được đặt trạng thái xét duyệt, trạng thái xử lý, thời điểm bắt đầu SLA hoặc deadline.
- Sau khi gửi, Customer không được thay đề xuất qua API cập nhật ticket thông thường. Admin thực hiện điều chỉnh qua luồng xét duyệt.

### 4.2. Admin xét duyệt ticket

Chỉ Admin có quyền chấp nhận hoặc từ chối ticket. Admin xem hồ sơ dự án và kiểm tra nội dung yêu cầu thuộc phạm vi bảo trì, sửa lỗi được hỗ trợ. Yêu cầu về dự án do bên khác thực hiện hoặc sự cố phần cứng, thiết bị vật lý nằm ngoài phạm vi hỗ trợ.

Khi chấp nhận ticket:

- Admin có thể duyệt đề xuất nếu giữ nguyên Priority và đề xuất vẫn hợp lệ, phù hợp tại lúc duyệt. Nếu Admin bác đề xuất, đổi Priority hoặc đề xuất hết hợp lệ do chính sách đã đổi, áp dụng cặp mốc mặc định hiện hành của Priority cuối cùng.
- Trạng thái xét duyệt chuyển sang `ACCEPTED` và trạng thái xử lý bắt đầu ở `OPEN`.
- Hệ thống lưu Priority và hai mốc SLA chính thức. Cả hai SLA bắt đầu tính ở thời điểm chấp nhận.
- Ticket đủ điều kiện phân công.

Khi điều chỉnh Priority hoặc SLA:

- Admin phải nêu lý do.
- Hệ thống giữ đề xuất gốc và lưu riêng giá trị chính thức trên ticket.
- Hệ thống ghi người thực hiện và thời điểm, đồng thời thông báo ngay cho Customer về giá trị cũ, giá trị mới và lý do.

Khi từ chối ticket:

- Admin phải nêu lý do. Hệ thống chuyển ticket sang `REJECTED` và thông báo quyết định cùng lý do cho Customer.
- Ticket không được phân công, không vào quy trình xử lý và không bắt đầu tính SLA.

### 4.3. Agent đăng ký nhận ticket

- Agent đang hoạt động chỉ được đăng ký nhận ticket `ACCEPTED/OPEN` chưa có Agent phụ trách.
- Yêu cầu đăng ký nhận được lưu riêng, bắt đầu ở `PENDING`.
- Chỉ Admin được duyệt hoặc từ chối yêu cầu. Khi duyệt, backend kiểm tra lại yêu cầu đang chờ, ticket vẫn ở `ACCEPTED/OPEN`, chưa có người phụ trách và Agent còn hoạt động. Agent chỉ được xử lý khi phân công đã được lưu.
- Nếu ticket đã được phân công qua thao tác khác, hệ thống xử lý các yêu cầu đang chờ để tránh phân công xung đột.
- Claim ticket không tồn tại hoặc ngoài phạm vi đọc của Agent trả `404`. Nếu Agent đọc được ticket lúc yêu cầu được tiếp nhận nhưng thua một phân công khác, hoặc chính Agent đã phụ trách, trả `409 ALREADY_ASSIGNED`. Claim `PENDING` bị lặp trả `409 CLAIM_ALREADY_PENDING`.

### 4.4. Admin phân công trực tiếp

- Admin có thể phân công trực tiếp khi ticket ở `ACCEPTED/OPEN`, chưa có người phụ trách và Agent được giao còn hoạt động. Đổi Agent sau khi phân công ban đầu nằm ngoài MVP.
- Mỗi ticket có tối đa một Agent đang phụ trách, kể cả khi có thao tác đồng thời.
- Hệ thống lưu lịch sử phân công và người thực hiện.

### 4.5. Agent xử lý ticket

- Agent phải được phân công hợp lệ trước khi thực hiện thao tác xử lý yêu cầu quyền của người phụ trách.
- Agent đang phụ trách được chuyển `OPEN → IN_PROGRESS`, `IN_PROGRESS → WAITING_FOR_CUSTOMER`, `WAITING_FOR_CUSTOMER → IN_PROGRESS` và `IN_PROGRESS → RESOLVED`. Chuyển thẳng từ chờ sang xử lý xong và mở lại ticket đã `RESOLVED` nằm ngoài MVP.
- Khi chuyển sang `WAITING_FOR_CUSTOMER`, Agent phải nhập nội dung nêu rõ Customer cần bổ sung gì. Hệ thống lưu lời nhắn công khai trên chính ticket để Customer có thể đọc.
- Khi chuyển sang `RESOLVED`, Agent phải ghi tóm tắt công khai để Customer xem. Kết quả kiểm tra có thể ghi trong tóm tắt nếu có.
- Ghi chú nội bộ chỉ hiển thị cho người có quyền.
- Agent không được đổi Priority/SLA chính thức bằng cách bỏ qua quy trình xét duyệt.
- Hệ thống chỉ ghi nhận First Response SLA khi Agent đang phụ trách gửi phản hồi công khai hợp lệ.

### 4.6. Admin đóng ticket

- Chỉ Admin được chuyển `RESOLVED → CLOSED` khi ticket đã có kết quả xử lý. MVP không yêu cầu Customer xác nhận hoặc một bước kiểm thử riêng để đóng.
- Hệ thống ghi thời điểm đóng và gửi thông báo hoàn tất trong ứng dụng cho Customer. Customer vẫn có thể xem ticket đã đóng và lịch sử được phép.

## 5. Quyền truy cập dữ liệu

### 5.1. Customer

Backend dùng danh tính đã xác thực để kiểm tra quyền sở hữu dự án khi tạo ticket và quyền sở hữu ticket khi đọc dữ liệu. MVP hiển thị thông tin dự án được phép qua ticket của chính Customer. Danh sách dự án để chọn khi tạo ticket được dành cho giai đoạn sau.

Customer được xem:

- Mã dự án, tên dự án và ngày bàn giao của dự án gắn với ticket của mình, tương ứng với `project.code`, `project.name` và `project.handedOverAt` trong [`TicketDetail`](05-api-design.md#10-kiểu-dữ-liệu-dùng-chung-cho-frontend).
- Thông tin ticket của mình và các phản hồi công khai.
- Priority và SLA chính thức, thông tin đề xuất ban đầu và các điều chỉnh được phép xem.
- Sự kiện công khai, thông báo liên quan và thông tin SLA được phép hiển thị.

API dành cho Customer phải loại bỏ:

- Dự án và ticket của Customer khác.
- Ghi chú nội bộ, dữ liệu quản trị và chi tiết kiểm toán nội bộ.
- Bí mật xác thực và thông tin riêng tư của Agent hoặc người dùng khác không cần thiết cho việc theo dõi ticket.

### 5.2. Agent

Agent có thể xem dữ liệu cần thiết để làm việc trong workspace theo chính sách truy cập. Quyền đọc ghi chú nội bộ, lịch sử nghiệp vụ và thông tin dự án dựa trên quyền đối với ticket liên quan. Quyền xem ticket không tự cấp quyền xử lý.

### 5.3. Admin

Admin được xem hồ sơ dự án, dữ liệu quản trị và lịch sử kiểm toán trong phạm vi trách nhiệm. Hệ thống phải ghi lại các quyết định xét duyệt, điều chỉnh, từ chối, phân công và thay đổi trong quy trình để có thể đối chiếu.

## 6. Phản hồi công khai, ghi chú nội bộ và lịch sử

### 6.1. Phản hồi công khai

Customer có quyền truy cập ticket có thể xem phản hồi công khai. Customer chỉ bình luận trên ticket của mình và theo giới hạn của trạng thái. Ví dụ, MVP không cho thêm bình luận khi ticket đã `CLOSED`.

### 6.2. Ghi chú nội bộ

Ghi chú nội bộ chỉ dành cho Agent và Admin có quyền phù hợp. API phải bảo vệ cả nội dung ghi chú và các trường liên quan trong phản hồi API và lịch sử hoạt động.

### 6.3. Lịch sử hoạt động

Sự kiện quan trọng phải có người thực hiện, thời điểm, loại thao tác và các giá trị liên quan đã thay đổi. Các sự kiện gồm:

- Tạo và gửi ticket.
- Đề xuất Priority/SLA ban đầu.
- Quyết định chấp nhận hoặc từ chối.
- Điều chỉnh Priority/SLA và lý do.
- Phân công ban đầu và quyết định về yêu cầu đăng ký nhận.
- Chuyển trạng thái.
- Phản hồi công khai và ghi chú nội bộ.
- Bắt đầu SLA, phản hồi đầu tiên, tạm dừng và tiếp tục SLA, xử lý xong và đóng ticket.

Customer chỉ được xem các sự kiện được phép hiển thị trong lịch sử ticket. Nhật ký kiểm toán đầy đủ dành cho người có quyền quản trị. Sự kiện phân công và vi phạm SLA là `STAFF_ONLY`. Customer vẫn xem `status`, `breachedAt` và `completedAt` trong `sla` của chi tiết ticket.

## 7. Quy tắc SLA và thông báo

- Customer đề xuất SLA theo các lựa chọn tại mục 4.1. Hệ thống giữ các mốc chính thức sau khi chấp nhận, kể cả khi chính sách đổi về sau.
- Admin xác nhận Priority và SLA theo mục 4.2. Mọi điều chỉnh đều cần lý do và thông báo ngay cho Customer.
- SLA bắt đầu khi Admin chấp nhận ticket và xác nhận các giá trị chính thức. Thời gian chờ xét duyệt được đo riêng. Ticket bị từ chối không bắt đầu tính SLA.
- First Response SLA ghi nhận phản hồi công khai hợp lệ đầu tiên của Agent đang phụ trách. Lời nhắn khi chuyển sang chờ có thể là phản hồi đầu tiên. Nếu lời nhắn gửi sau hạn, ghi nhận phản hồi trễ. Nếu đã có phản hồi đầu tiên, giữ nguyên thời điểm cũ.
- Chỉ Resolution SLA tạm dừng ở `WAITING_FOR_CUSTOMER`. SLA này tiếp tục khi ticket trở về `IN_PROGRESS` và hoàn tất ở `RESOLVED`. Hoàn tất đúng hạn hoặc trước hạn là `MET`. Hoàn tất trễ vẫn giữ `BREACHED` và lưu thời điểm hoàn tất.
- Customer nhận thông báo trong ứng dụng khi Admin chấp nhận hoặc từ chối, khi Agent yêu cầu bổ sung thông tin và khi Admin đóng ticket. Điều chỉnh Priority/SLA được giải thích trong thông báo chấp nhận. Thông báo hoàn tất được gửi ở `CLOSED`. Email nằm ngoài MVP.
- Khi Admin từ chối claim, Agent gửi yêu cầu nhận thông báo. Claim bị `CANCELLED` do phân công không tạo thông báo, Agent xem kết quả qua danh sách yêu cầu của mình. Phân công trực tiếp hoặc duyệt claim tạo đúng một thông báo `TICKET_ASSIGNED` cho Agent được giao, không có thông báo duyệt claim riêng. Các thông báo bắt buộc này được ghi trong cùng giao dịch với quyết định.
- Thông báo chỉ đến người nhận có quyền. Lưu thông báo bắt buộc cùng cập nhật nghiệp vụ và lịch sử liên quan trong một giao dịch.

## 8. Quy tắc xử lý lỗi

Backend trả lỗi nhất quán để ứng dụng gọi API có thể xử lý đúng.

| Tình huống | Mã HTTP đề xuất |
|---|---|
| Yêu cầu chưa xác thực | `401 Unauthorized` |
| Người dùng đã xác thực nhưng thiếu quyền | `403 Forbidden` |
| Customer yêu cầu mở ticket hoặc dự án ngoài phạm vi truy cập | `404 Not Found` |
| Dữ liệu đầu vào không hợp lệ | `400 Bad Request` hoặc `422 Unprocessable Content` theo quy ước API được chọn |
| Chuyển trạng thái hoặc thao tác xung đột với trạng thái hiện tại | `409 Conflict` |

Hệ thống chỉ trả thành công sau khi thao tác nghiệp vụ đã được lưu thành công.

## 9. Nguyên tắc triển khai và kiểm thử

- Dùng lại middleware hoặc dịch vụ phân quyền khi phù hợp. Tầng nghiệp vụ vẫn kiểm tra quyền trên dự án, chủ sở hữu ticket và điều kiện của quy trình.
- Không tin các giá trị do client gửi như `requesterId`, vai trò, trạng thái xét duyệt, trạng thái xử lý, người phụ trách, thời điểm bắt đầu SLA hoặc deadline.
- Kiểm tra Priority và các mốc SLA theo chính sách công ty ở backend.
- Lưu nhất quán quyết định xét duyệt, giá trị trước và sau, lý do điều chỉnh và sự kiện kiểm toán.
- Bảo đảm duyệt đăng ký nhận và phân công an toàn khi có thao tác đồng thời.
- Kiểm thử Customer không thể xem ticket hoặc dữ liệu dự án của Customer khác. Nhập mã của Customer khác phải trả cùng lỗi như mã không tồn tại và không tạo ticket.
- Kiểm thử Agent chưa được phân công không thể xử lý ticket. Agent không thể đóng ticket và Admin không thực hiện các chuyển trạng thái dành cho Agent đang phụ trách.
- Kiểm thử chuyển sang chờ cần lời nhắn công khai, và Customer xem được tóm tắt ở `RESOLVED`. Thông báo hoàn tất được tạo khi Admin đóng ticket.
- Kiểm thử Admin phải ghi lý do khi điều chỉnh Priority/SLA và Customer nhận được thông báo.
- Kiểm thử SLA chưa chạy trước lúc chấp nhận. Ticket bị từ chối không thể được phân công và không bắt đầu tính SLA.

## 10. Tài liệu liên quan

- [Phạm vi dự án](01-project-scope.md)
- [Quy trình và SLA](03-workflow-and-sla.md)
- [Mô hình dữ liệu](04-data-model.md)
- [Thiết kế REST API](05-api-design.md)
