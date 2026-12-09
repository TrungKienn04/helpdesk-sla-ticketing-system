# 01 — Phạm vi dự án

## 1. Bài toán

Công ty gia công phần mềm cần một hệ thống tập trung để tiếp nhận yêu cầu bảo trì và sửa lỗi, xác định mức độ ưu tiên, phân công người xử lý, trao đổi với khách hàng và theo dõi thời hạn phản hồi, xử lý.

Phạm vi hỗ trợ chỉ gồm bảo trì và sửa lỗi trên sản phẩm phần mềm mà công ty đã gia công cho chính khách hàng gửi yêu cầu. Dự án do bên khác thực hiện và sự cố phần cứng hoặc thiết bị vật lý của doanh nghiệp hay cá nhân nằm ngoài phạm vi hỗ trợ.

Hệ thống cần thể hiện rõ:

- Ai gửi yêu cầu, yêu cầu liên quan đến sản phẩm nào và ai chịu trách nhiệm xử lý.
- Ticket đang chờ xét duyệt hay đã vào quy trình xử lý.
- Mức độ ưu tiên và các mốc SLA nào đang được áp dụng.
- Ticket đã được xử lý xong hay đã đóng.
- Những quyết định và thay đổi quan trọng trong vòng đời ticket.

Thời gian chờ Admin xét duyệt phải được đo riêng với thời gian xử lý theo SLA.

## 2. Mục tiêu sản phẩm

Xây dựng **hệ thống Helpdesk & SLA Ticketing cho một workspace**, tập trung vào quy trình hỗ trợ có kiểm soát, phân quyền rõ ràng, theo dõi SLA và lưu lịch sử phục vụ kiểm tra.

MVP hướng đến các mục tiêu nghiệp vụ và kỹ thuật sau:

- Thiết kế cơ sở dữ liệu quan hệ phục vụ luồng nghiệp vụ thực tế.
- Kiểm soát quyền truy cập ở backend.
- Quản lý trạng thái ticket bằng các quy tắc chuyển trạng thái rõ ràng.
- Tách các bước xét duyệt, phân công Agent và xử lý ticket.
- Tính thời hạn SLA dựa trên các mốc đã được xác nhận.
- Ghi lại các quyết định và thay đổi quan trọng để đối chiếu và giải thích khi cần.

## 3. Người dùng và vai trò

### 3.1. Customer

- Tạo và theo dõi ticket của mình. Khi tạo ticket, Customer nhập mã dự án đã được công ty cấp.
- Đề xuất mức độ ưu tiên (Priority) khi tạo ticket.
- Xem hai mốc SLA mặc định ứng với Priority đã chọn. Với mỗi mốc, Customer có thể giữ nguyên ở `0%` hoặc đề xuất tăng, giảm từng `1%` đến `20%`.
- Xem quyết định xét duyệt của Admin, các giá trị áp dụng chính thức và lý do điều chỉnh nếu có.
- Thêm bình luận công khai vào ticket của mình theo quy trình.
- Xem thông báo trong ứng dụng, kết quả xử lý công khai và thông tin SLA được phép trên ticket của mình.

Quyền duyệt ticket, phân công Agent và xác nhận Priority/SLA thuộc về Admin.

### 3.2. Agent

- Xem ticket trong workspace theo quy định về quyền truy cập.
- Đăng ký nhận ticket đã được Admin chấp nhận, đang ở `OPEN` và chưa có Agent phụ trách.
- Xử lý ticket sau khi được Admin phân công trực tiếp hoặc phê duyệt yêu cầu đăng ký nhận.
- Gửi phản hồi công khai và thêm ghi chú nội bộ.
- Chuyển trạng thái trong luồng xử lý của ticket mình đang phụ trách theo mục 4.5.
- Xem thông tin SLA và lịch sử hoạt động liên quan đến công việc của mình.

Agent không có quyền duyệt yêu cầu đăng ký nhận ticket, xét duyệt ticket mới hoặc sửa chính sách SLA của công ty.

### 3.3. Admin

- Quản lý người dùng và vai trò.
- Quản lý hồ sơ dự án đã gia công, khách hàng của từng dự án và chính sách hỗ trợ áp dụng.
- Quản lý các mức Priority và cặp mốc SLA mặc định cho từng mức.
- Xét duyệt ticket mới và quyết định chấp nhận hoặc từ chối.
- Xác nhận hoặc điều chỉnh Priority theo chính sách công ty. Khi chấp nhận ticket, Admin duyệt mốc SLA Customer đề xuất hoặc áp dụng mốc mặc định nếu đề xuất chưa hợp lý.
- Ghi lý do khi giá trị chính thức khác với giá trị Customer đã đề xuất.
- Thông báo ngay cho Customer về quyết định xét duyệt và các điều chỉnh.
- Duyệt hoặc từ chối yêu cầu đăng ký nhận ticket của Agent.
- Phân công Agent ban đầu cho ticket đủ điều kiện và đóng ticket đã được xử lý xong.
- Theo dõi dashboard, báo cáo và kết quả SLA.

Các thao tác của Admin phải tuân theo quy trình và được ghi nhận theo quy tắc lưu vết.

## 4. Tính năng MVP

### 4.1. Xác thực và quản lý người dùng

- Xác thực cho ba vai trò Customer, Agent và Admin.
- Admin cấp tài khoản và quản lý vai trò. MVP không có tự đăng ký công khai. Demo dùng tài khoản seed cho đến khi có API quản trị tài khoản.
- Backend kiểm soát quyền truy cập.
- Customer, Agent và Admin đang hoạt động có thể vào Account settings để xem email đăng nhập, tự đổi tên hiển thị và tự đổi mật khẩu của tài khoản hiện tại. Email chỉ đọc.
- Người dùng đăng xuất bằng cách xóa phiên và dữ liệu theo tài khoản trên giao diện. Khi access token hết hạn, người dùng đăng nhập lại.
- Đổi mật khẩu cần mật khẩu hiện tại. Sau khi đổi tên hiển thị hoặc mật khẩu thành công, các access token đã phát hành trước đó mất hiệu lực và người dùng đăng nhập lại.

### 4.2. Hồ sơ dự án được hỗ trợ và quản lý ticket

- Tạo ticket, xem danh sách và chi tiết ticket.
- Lưu hồ sơ các dự án phần mềm công ty đã gia công, gồm mã dự án duy nhất do công ty cấp, khách hàng, ngày hoàn thành, ngày bàn giao và chính sách hỗ trợ áp dụng.
- Mã dự án là thông tin bắt buộc khi Customer tạo ticket. Mỗi mã đại diện cho một dự án.
- Mỗi ticket gắn với một dự án trong danh mục công ty đã gia công cho chính khách hàng gửi yêu cầu. Backend tra mã theo danh tính Customer đã đăng nhập, kiểm tra dự án đã bàn giao và chính sách hỗ trợ đang hoạt động.
- Nếu chính sách quy định số ngày bảo hành, backend kiểm tra thời hạn tính từ thời điểm bàn giao. Nếu chính sách không quy định số ngày, hệ thống không tự chặn theo hạn bảo hành. Admin đánh giá nội dung sự cố khi xét duyệt để xác định yêu cầu có thuộc phạm vi hỗ trợ.
- Tìm kiếm, lọc, sắp xếp và phân trang danh sách ticket.
- Theo dõi trạng thái xét duyệt, trạng thái xử lý và Agent phụ trách.
- Hỗ trợ phản hồi công khai và ghi chú nội bộ với quyền xem riêng.
- Lưu lịch sử hoạt động và các sự kiện quan trọng của ticket.

### 4.3. Chọn mức độ ưu tiên, đề xuất SLA và xét duyệt ticket

1. Customer đăng nhập, nhập mã dự án cần bảo trì hoặc sửa lỗi và chọn mức độ ưu tiên (Priority).
2. Hệ thống hiển thị hai thời lượng mặc định do công ty quy định cho mức đó: thời hạn phản hồi đầu tiên (First Response SLA) và thời hạn xử lý xong (Resolution SLA).
3. Customer mở popover Priority để chọn mức ưu tiên rồi điều chỉnh hai mốc trong cùng popover. Mỗi mốc bắt đầu ở `0%` khi đổi Priority. Customer kéo thanh từ `−20%` đến `+20%` theo bước `1%` hoặc nhập giờ và phút để chọn thời lượng hợp lệ. Hai cách nhập đồng bộ và hai mốc được chọn độc lập. Khi bấm Apply, popover đóng và form hiện tóm tắt lựa chọn. Backend tính các lựa chọn theo [quy tắc SLA](03-workflow-and-sla.md#82-các-mốc-sla-do-customer-đề-xuất) và kiểm số phút được gửi.

Khi Customer gửi yêu cầu hợp lệ:

- Hệ thống lưu ticket ở `PENDING_REVIEW` cùng các giá trị Customer gửi để Admin xét duyệt. Hai mốc SLA chính thức chỉ được lưu khi Admin chấp nhận ticket.
- Ticket chưa có trạng thái xử lý, chưa được phân công và chưa đủ điều kiện để Agent đăng ký nhận.
- Hai SLA xử lý chỉ bắt đầu sau khi Admin chấp nhận. Thời gian chờ xét duyệt được đo riêng.

Admin xem xét phạm vi hỗ trợ, Priority và các mốc SLA của ticket. Admin có thể:

- Chấp nhận ticket và xác nhận đề xuất của Customer nếu giữ nguyên Priority và đề xuất vẫn hợp lệ, phù hợp tại lúc duyệt.
- Chấp nhận ticket với cặp mốc mặc định hiện hành của Priority cuối cùng nếu Admin bác đề xuất thời gian, đổi Priority, hoặc đề xuất không còn hợp lệ do chính sách đã đổi.
- Từ chối ticket, chẳng hạn khi nội dung yêu cầu nằm ngoài phạm vi hỗ trợ. Admin phải nêu lý do từ chối.

Khi giá trị chính thức khác đề xuất, hệ thống lưu cả giá trị ban đầu và giá trị áp dụng, cùng lý do, người xét duyệt và thời điểm quyết định. Customer nhận thông báo trong ứng dụng ngay khi có quyết định, kèm các điều chỉnh và lý do nếu có.

Khi ticket được chấp nhận:

- Trạng thái xét duyệt chuyển sang `ACCEPTED`.
- Trạng thái xử lý bắt đầu ở `OPEN`.
- Hệ thống lưu Priority và hai mốc SLA chính thức.
- Cả hai SLA bắt đầu tính từ thời điểm chấp nhận.
- Ticket đủ điều kiện phân công. Agent có thể đăng ký nhận nếu ticket chưa có người phụ trách.

Khi ticket bị từ chối:

- Trạng thái xét duyệt chuyển sang `REJECTED`.
- Hệ thống lưu lý do từ chối và thông tin về quyết định.
- Customer nhận thông báo.
- Ticket không được phân công, không vào quy trình xử lý và không bắt đầu tính SLA.

### 4.4. Đăng ký nhận và phân công ticket

- Chỉ Agent đang hoạt động mới được đăng ký nhận ticket đã được chấp nhận, đang ở `OPEN` và chưa có người phụ trách.
- Yêu cầu đăng ký nhận có trạng thái riêng. Agent có quyền xử lý khi được phân công.
- Admin có thể duyệt hoặc từ chối yêu cầu đăng ký nhận.
- Admin có thể phân công trực tiếp hoặc duyệt đăng ký nhận để phân công ban đầu. Khi phân công, backend kiểm tra lại ticket vẫn ở `ACCEPTED/OPEN`, chưa có người phụ trách và Agent được giao còn hoạt động.
- Mỗi ticket có tối đa một Agent đang phụ trách.
- Backend phải xử lý an toàn các yêu cầu đồng thời để tránh phân công xung đột.

### 4.5. Trạng thái xử lý ticket

MVP hỗ trợ các trạng thái xử lý sau:

- `OPEN`
- `IN_PROGRESS`
- `WAITING_FOR_CUSTOMER`
- `RESOLVED`
- `CLOSED`

Chỉ ticket được Admin chấp nhận mới vào quy trình xử lý. Backend kiểm tra mọi lần chuyển trạng thái theo quy tắc của quy trình.

| Chuyển trạng thái                    | Người thực hiện      | Điều kiện hoặc kết quả                                                                                                                                 |
| ------------------------------------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `OPEN → IN_PROGRESS`                 | Agent đang phụ trách | Bắt đầu xử lý.                                                                                                                                         |
| `IN_PROGRESS → WAITING_FOR_CUSTOMER` | Agent đang phụ trách | Nhập nội dung bắt buộc nêu rõ Customer cần bổ sung gì. Hệ thống lưu lời nhắn công khai trên ticket, tạm dừng Resolution SLA và thông báo cho Customer. |
| `WAITING_FOR_CUSTOMER → IN_PROGRESS` | Agent đang phụ trách | Đã có thông tin cần thiết để tiếp tục. Resolution SLA tiếp tục chạy.                                                                                   |
| `IN_PROGRESS → RESOLVED`             | Agent đang phụ trách | Nhập tóm tắt xử lý công khai. Hệ thống ghi thời điểm và kết quả Resolution SLA. Customer xem được tóm tắt ngay trên ticket.                            |
| `RESOLVED → CLOSED`                  | Admin                | Đóng ticket đã có kết quả xử lý, ghi thời điểm đóng và gửi thông báo hoàn tất cho Customer.                                                            |

Tóm tắt xử lý có thể ghi nội dung đã sửa và kết quả kiểm tra nếu có. MVP không yêu cầu bước kiểm thử riêng hoặc Customer xác nhận trước khi Admin đóng ticket. `CLOSED` là trạng thái cuối. Ticket rời danh sách công việc đang mở và vẫn nằm trong bảng `tickets` cùng lịch sử liên quan để tra cứu.

### 4.6. SLA và theo dõi thời hạn

Công ty quy định một cặp mốc mặc định cho mỗi Priority:

- **First Response SLA** là thời lượng mục tiêu đến phản hồi công khai hợp lệ đầu tiên của Agent được giao.
- **Resolution SLA** là thời lượng mục tiêu đến lúc sự cố được xử lý xong, ghi nhận khi ticket chuyển sang `RESOLVED`.

Các mốc chính thức được xác nhận theo quy trình ở mục 4.3. Cả hai SLA bắt đầu khi Admin chấp nhận ticket và xác nhận giá trị chính thức. Thời gian chờ xét duyệt được đo riêng. Việc đổi chính sách về sau không làm đổi mốc đã lưu trên ticket.

MVP dùng đồng hồ 24/7. Chỉ Resolution SLA tạm dừng khi ticket ở `WAITING_FOR_CUSTOMER` và tiếp tục khi ticket trở lại `IN_PROGRESS`. Hệ thống ghi lại các khoảng tạm dừng để tính thời hạn. Lời nhắn công khai khi chuyển sang chờ được tính là First Response nếu đó là phản hồi hợp lệ đầu tiên của Agent đang phụ trách. Nếu lời nhắn đến sau hạn, ghi nhận phản hồi trễ. Nếu đã có phản hồi đầu tiên, giữ nguyên thời điểm đã ghi.

Hoàn tất trước hoặc đúng thời hạn là đạt (`MET`). Quá hạn là vi phạm (`BREACHED`). Khi hoàn tất sau hạn, giữ `BREACHED` và ghi thời điểm hoàn tất thực tế để phân biệt với trường hợp đã quá hạn nhưng chưa hoàn tất.

### 4.7. Thông báo và lịch sử

- Thông báo trong ứng dụng khi Admin chấp nhận, từ chối hoặc đóng ticket, và khi Agent yêu cầu Customer bổ sung thông tin. Nếu Priority hoặc SLA được điều chỉnh, nêu giá trị thay đổi và lý do trong thông báo chấp nhận.
- Agent nhận thông báo khi được phân công hoặc khi yêu cầu đăng ký nhận bị Admin từ chối. Claim bị hủy do phân công không tạo thông báo. Phân công hoặc duyệt claim chỉ tạo một thông báo `TICKET_ASSIGNED`.
- Ở `RESOLVED`, Customer xem kết quả công khai trên ticket. Thông báo hoàn tất được gửi khi Admin chuyển sang `CLOSED`, kèm đường dẫn đến ticket để xem kết quả.
- Lưu lịch sử quyết định, điều chỉnh, phân công, chuyển trạng thái và các sự kiện SLA quan trọng.
- Phân biệt nội dung công khai và ghi chú nội bộ theo quyền xem.
- Lưu cập nhật nghiệp vụ, lịch sử và thông báo bắt buộc liên quan trong cùng giao dịch.

### 4.8. Dashboard, báo cáo và kiểm thử

- Dashboard cơ bản cho trạng thái ticket và khối lượng công việc.
- Báo cáo tổng hợp SLA.
- Kiểm thử tự động cho phân quyền, quy trình, xét duyệt, phân công, quyền xem nội dung và tính SLA.
- Tài liệu API dùng OpenAPI/Swagger UI.
- Hướng dẫn thiết lập cùng dữ liệu và tài khoản demo không chứa thông tin nhạy cảm thật.

## 5. Tiêu chí nghiệm thu

- Cả ba vai trò đang hoạt động có thể tự đổi tên hiển thị và mật khẩu. Backend xác định tài khoản từ phiên xác thực, từ chối các trường ngoài hợp đồng và giữ nguyên thông tin khi mật khẩu hiện tại sai. Sau mỗi lần đổi thành công, token cũ mất hiệu lực. Sau đổi tên, người dùng đăng nhập lại bằng mật khẩu hiện tại. Sau đổi mật khẩu, người dùng đăng nhập bằng mật khẩu mới và mật khẩu cũ bị từ chối nếu hai mật khẩu khác nhau.
- Kiểm quyền cấp tài khoản của Admin, đăng nhập bằng tài khoản đang hoạt động và đăng xuất trên giao diện. Sau đăng xuất phải xóa token và dữ liệu theo tài khoản, kể cả khi request cũ trả về muộn.
- Customer không thể truy cập ticket của Customer khác, kể cả khi thay ID trong yêu cầu API. Backend thực thi phân quyền.
- Hồ sơ dự án cho biết mã duy nhất, khách hàng sở hữu, ngày hoàn thành, ngày bàn giao và chính sách hỗ trợ đang áp dụng. Backend chặn việc dùng mã dự án của khách hàng khác.
- Khi tạo ticket, mã không tồn tại và mã thuộc khách hàng khác đều trả lỗi “Mã dự án không hợp lệ.” Nếu mã thuộc đúng khách hàng nhưng dự án không đủ điều kiện hỗ trợ, hệ thống báo rõ lý do này. Các trường hợp đó đều không tạo ticket.
- Backend chặn dự án chưa bàn giao, chính sách hỗ trợ không hoạt động hoặc dự án đã hết hạn bảo hành theo chính sách có quy định thời hạn.
- Ticket chỉ được tạo cho sản phẩm thuộc phạm vi hỗ trợ của Customer. Các yêu cầu sửa dự án do bên khác thực hiện và sự cố thiết bị vật lý không được chấp nhận vào quy trình xử lý.
- Ticket mới ở `PENDING_REVIEW` trước khi có quyết định. Chỉ Admin có quyền chấp nhận hoặc từ chối. Từ chối phải ghi rõ lý do.
- Khi Customer chọn Priority, hệ thống hiển thị đúng cặp mốc mặc định và 41 mức phần trăm cho mỗi mốc. Kiểm cả hai biên, mức giữa như `+13%`, trường hợp nhiều mức cho cùng số phút và số phút không thuộc tập hợp lệ. Backend từ chối đề xuất hết hợp lệ theo cấu hình hiện hành.
- Admin thiết lập được cấu hình lần đầu cho Priority đã có trong hệ thống. Khi Priority cuối thiếu cấu hình đang hoạt động, Accept không thành công và ticket tiếp tục ở `PENDING_REVIEW`. Cập nhật cấu hình giữ nguyên snapshot và kết quả của ticket đã chấp nhận.
- Admin có thể xác nhận đề xuất phù hợp. Nếu Admin bác đề xuất, đổi Priority hoặc đề xuất hết hợp lệ do đổi chính sách, hệ thống áp dụng cặp mốc mặc định hiện hành của Priority cuối cùng.
- Mỗi điều chỉnh lưu giá trị ban đầu, giá trị chính thức, lý do, người thực hiện và thời điểm. Customer nhận thông báo trong ứng dụng ngay khi có quyết định hoặc điều chỉnh.
- Hai SLA chỉ bắt đầu khi ticket được chấp nhận. Thời gian chờ xét duyệt được đo riêng.
- Ticket bị từ chối không được phân công, không vào quy trình xử lý và không bắt đầu tính SLA.
- Agent đang hoạt động chỉ có thể đăng ký nhận ticket `ACCEPTED/OPEN` chưa có người phụ trách. Yêu cầu đang chờ duyệt chưa cấp quyền xử lý. Chỉ Admin được duyệt hoặc phân công trực tiếp.
- Mỗi ticket có tối đa một Agent đang phụ trách.
- First Response SLA chỉ hoàn tất khi có phản hồi công khai hợp lệ đầu tiên của Agent được giao. Ghi chú nội bộ và chuyển trạng thái không hoàn tất SLA này.
- Chuyển sang chờ yêu cầu lời nhắn công khai và chỉ tạm dừng Resolution SLA. Resolution SLA kết thúc tại `RESOLVED`. Hoàn tất đúng hạn là `MET`, hoàn tất trễ vẫn là `BREACHED` và có thời điểm hoàn tất thực tế.
- Customer xem được tóm tắt xử lý ở `RESOLVED`. Chỉ Admin được đóng ticket và hệ thống gửi thông báo hoàn tất khi chuyển sang `CLOSED`. Ticket đã đóng vẫn tra cứu được.
- Backend từ chối chuyển trạng thái không hợp lệ.
- Các quyết định và thay đổi quan trọng có trong lịch sử hoạt động.
- Ứng dụng có hướng dẫn thiết lập và có thể trình diễn bằng dữ liệu mẫu.

## 6. Tính năng ngoài MVP

Các tính năng sau được dự kiến phát triển sau khi quy trình cốt lõi ổn định:

- Hiển thị danh sách dự án của Customer để chọn khi tạo ticket, dựa trên tài khoản đã đăng nhập.
- Đổi Agent sau khi đã phân công ban đầu, chuyển trực tiếp từ `WAITING_FOR_CUSTOMER` sang `RESOLVED` và mở lại ticket đã `RESOLVED`.
- SaaS đa tenant hoặc hỗ trợ nhiều tổ chức độc lập.
- Microservices và hạ tầng điều phối phức tạp.
- Bộ nhớ đệm Redis.
- Tiến trình xử lý nền dùng BullMQ/Redis.
- Cập nhật thời gian thực qua WebSockets.
- Email/SMS và tích hợp Slack, WhatsApp hoặc hệ thống bên ngoài.
- Thông báo tự động qua email.
- Tự đổi email đăng nhập và khôi phục mật khẩu qua email.
- Tệp đính kèm.
- Phân loại ticket bằng AI hoặc chatbot.
- Kho kiến thức, khảo sát, chat trực tiếp và quy trình hỗ trợ đa kênh.
- Lịch giờ làm việc, ngày nghỉ và quy tắc SLA nâng cao theo giờ làm việc.

Đây là các hướng mở rộng đã dự kiến sau MVP.

## 7. Giá trị đối với portfolio

Dự án tập trung vào các năng lực kỹ thuật có thể kiểm chứng qua mã nguồn và bản demo chạy được:

- Phân quyền ở backend và bảo vệ dữ liệu theo chủ sở hữu.
- Luồng ticket rõ ràng và kiểm soát chuyển trạng thái.
- Tách bước xét duyệt, phân công và xử lý ticket.
- Lưu vết đề xuất, xác nhận và điều chỉnh Priority/SLA.
- Tính First Response SLA và Resolution SLA.
- Áp dụng nhất quán quy tắc tạm dừng và tiếp tục SLA.
- Cập nhật dữ liệu nhất quán bằng transaction và lưu lịch sử hoạt động.
- Kiểm thử tự động và tài liệu API.
- Có bản demo chạy được hoặc triển khai được với dữ liệu mẫu an toàn.
