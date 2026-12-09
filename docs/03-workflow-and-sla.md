# 03 - Quy trình và SLA

## 1. Mục đích

Tài liệu mô tả quy trình nghiệp vụ và các quy tắc về cam kết mức dịch vụ (SLA) của hệ thống Helpdesk & SLA Ticketing.

Nội dung gồm:

- Tiếp nhận ticket và xét duyệt của Admin.
- Mức độ ưu tiên (Priority) và các mốc SLA do Customer đề xuất.
- Quyết định xác nhận, điều chỉnh hoặc từ chối của Admin.
- Yêu cầu đăng ký nhận ticket của Agent và việc phân công.
- Các chuyển trạng thái xử lý ticket.
- SLA phản hồi đầu tiên (First Response SLA) và SLA xử lý xong (Resolution SLA).
- Cách đo SLA, tạm dừng, xác định hạn và ghi nhận vi phạm.
- Lịch sử hoạt động, thông báo và toàn vẹn dữ liệu.

Hệ thống tách **xét duyệt ticket**, **phân công** và **xử lý ticket** thành ba bước riêng.

Người dùng đăng nhập bằng tài khoản được cấp để bắt đầu công việc. Khi đăng xuất, giao diện xóa phiên và dữ liệu theo tài khoản rồi chuyển về màn đăng nhập. Các ticket và SLA tiếp tục theo trạng thái đã lưu.

Đổi tên hiển thị hoặc mật khẩu trong Account settings giữ nguyên ID tài khoản, quyền theo vai trò, quyền sở hữu và phân công ticket. Các thao tác này không chuyển trạng thái ticket, không tạo sự kiện trong dòng thời gian ticket và không làm thay đổi mốc hoặc kết quả SLA. Sau khi đổi tên hiển thị hoặc mật khẩu thành công, người dùng đăng nhập lại để tiếp tục công việc theo [hợp đồng xác thực](05-api-design.md#2-xác-thực-và-quyền-truy-cập).

## 2. Định nghĩa trạng thái

### 2.1. Trạng thái xét duyệt ticket

Trạng thái xét duyệt cho biết Admin đã quyết định về ticket được gửi hay chưa.

| Trạng thái       | Mô tả                                                      |
| ---------------- | ---------------------------------------------------------- |
| `PENDING_REVIEW` | Customer đã gửi ticket và đang chờ Admin quyết định.       |
| `ACCEPTED`       | Admin đã chấp nhận cho ticket vào quy trình xử lý.         |
| `REJECTED`       | Admin đã từ chối ticket. Ticket không vào quy trình xử lý. |

Trạng thái xét duyệt được lưu riêng với trạng thái xử lý.

### 2.2. Trạng thái xử lý ticket

Trạng thái xử lý mô tả tiến độ của ticket đã được chấp nhận.

| Trạng thái             | Mô tả                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `OPEN`                 | Ticket đã được chấp nhận và đang chờ bắt đầu xử lý. Ticket có thể đã hoặc chưa được phân công. |
| `IN_PROGRESS`          | Agent được giao đang xử lý ticket.                                                             |
| `WAITING_FOR_CUSTOMER` | Agent cần Customer cung cấp thông tin hoặc thực hiện một thao tác để có thể tiếp tục.          |
| `RESOLVED`             | Sự cố đã được xử lý xong và Agent đã đánh dấu kết quả.                                         |
| `CLOSED`               | Ticket đã chính thức đóng và hoàn tất quy trình xử lý thông thường.                            |

Trạng thái xét duyệt, trạng thái xử lý và thông tin phân công được theo dõi riêng. Ticket chỉ vào quy trình xử lý sau khi Admin chấp nhận.

### 2.3. Trạng thái yêu cầu đăng ký nhận ticket

Agent đang hoạt động có thể đăng ký nhận ticket `ACCEPTED/OPEN` chưa được phân công.

| Trạng thái  | Mô tả                                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `PENDING`   | Yêu cầu đăng ký nhận đang chờ Admin quyết định.                                                                                   |
| `APPROVED`  | Admin đã duyệt và ticket đã được giao cho Agent gửi yêu cầu.                                                                      |
| `REJECTED`  | Admin đã từ chối yêu cầu đăng ký nhận.                                                                                            |
| `CANCELLED` | Yêu cầu không còn đủ điều kiện để duyệt, chẳng hạn ticket đã được phân công hợp lệ qua thao tác khác hoặc không còn đủ điều kiện. |

Yêu cầu đăng ký đang chờ duyệt chưa cấp quyền xử lý cho Agent.

## 3. Tổng quan quy trình ticket

Quy trình có ba bước:

1. **Xét duyệt:** Customer gửi ticket và Admin quyết định chấp nhận hoặc từ chối. Admin cũng xác nhận hoặc điều chỉnh Priority và các mốc SLA được đề xuất.
2. **Phân công:** Sau khi chấp nhận, Admin có thể giao ticket trực tiếp hoặc duyệt yêu cầu đăng ký nhận của Agent.
3. **Xử lý:** Agent được giao xử lý ticket đến `RESOLVED`. Sau đó Admin đóng ticket và hệ thống gửi thông báo hoàn tất cho Customer.

`Customer gửi ticket → Admin xét duyệt → Chấp nhận hoặc từ chối`

Khi chấp nhận:

`Chấp nhận → Phân công → Xử lý → Xử lý xong → Đóng`

Khi từ chối:

`Chờ xét duyệt → Từ chối`

Ticket bị từ chối dừng trước bước phân công và xử lý.

## 4. Tiếp nhận và xét duyệt ticket

### 4.1. Customer gửi yêu cầu

Customer cung cấp thông tin theo biểu mẫu tạo ticket:

- Mã dự án bắt buộc do công ty cấp. Mỗi mã đại diện cho một dự án.
- Tiêu đề và mô tả ticket.
- Priority do Customer đề xuất.
- Mốc First Response SLA đề xuất.
- Mốc Resolution SLA đề xuất.
- Các thông tin bắt buộc khác của ticket.

MVP hỗ trợ bảo trì, sửa lỗi phần mềm do công ty gia công cho chính Customer gửi yêu cầu. Dự án do bên khác thực hiện và sự cố phần cứng hoặc thiết bị vật lý nằm ngoài phạm vi hỗ trợ.

Khi Customer gửi yêu cầu, backend tra dự án theo mã đã nhập và ID Customer lấy từ phiên đăng nhập. Mã không tồn tại hoặc mã thuộc Customer khác đều trả lỗi “Mã dự án không hợp lệ.” Nếu mã thuộc đúng Customer nhưng dự án không đủ điều kiện hỗ trợ, backend trả lỗi “Dự án này hiện không đủ điều kiện hỗ trợ.” Hệ thống chỉ tiếp tục tạo ticket sau khi kiểm tra thành công.

Dự án phải đã bàn giao và có chính sách hỗ trợ đang hoạt động. Nếu chính sách quy định số ngày bảo hành, backend kiểm tra thời hạn tính từ lúc bàn giao. Nếu chính sách không quy định số ngày, backend không tự chặn theo hạn bảo hành. Admin đánh giá nội dung sự cố ở bước xét duyệt.

Khi Customer chọn Priority, hệ thống hiển thị hai thời lượng mặc định của mức đó. Customer chọn mức đề xuất riêng cho từng mốc theo mục 8.2.

Sau khi gửi thành công:

- Ticket được liên kết bằng `project_id` của dự án đã tra được và có trạng thái xét duyệt `PENDING_REVIEW`.
- Ticket chưa đủ điều kiện phân công hoặc xử lý.
- Hệ thống ghi thời điểm gửi.
- Hệ thống ghi Priority và hai mốc SLA Customer gửi dưới dạng đề xuất.
- Các đồng hồ SLA xử lý chưa chạy.
- Thời gian chờ xét duyệt được theo dõi riêng với thời gian xử lý theo SLA.

Hệ thống giữ nguyên đề xuất ban đầu dù Admin thay đổi các giá trị áp dụng.

### 4.2. Admin xem xét và quyết định

Admin xem hồ sơ dự án, kiểm tra sự cố có thuộc phạm vi hỗ trợ và xem Priority cùng hai mốc SLA được đề xuất.

Admin có thể:

1. Chấp nhận ticket và giữ đề xuất nếu giữ nguyên Priority và đề xuất vẫn hợp lệ, phù hợp lúc duyệt.
2. Chấp nhận ticket với cặp mốc mặc định hiện hành của Priority cuối cùng nếu Admin bác đề xuất thời gian, đổi Priority hoặc đề xuất hết hợp lệ vì chính sách đã thay đổi. Admin giải thích khi giá trị chính thức khác đề xuất.
3. Từ chối ticket và ghi lý do bắt buộc, chẳng hạn khi sự cố được mô tả nằm ngoài phạm vi hỗ trợ.

Hệ thống lưu riêng đề xuất gốc của Customer và giá trị chính thức do Admin xác nhận.

Trong giao dịch xét duyệt, backend kiểm tra cấu hình đang hoạt động của Priority cuối và kiểm lại số phút đề xuất nếu Admin muốn giữ đề xuất. Nếu thiếu cấu hình, từ chối Accept, giữ `PENDING_REVIEW` và không ghi SLA hoặc dữ liệu của quyết định chấp nhận. Khi Admin thiết lập cấu hình, có thể tải lại dữ liệu rồi duyệt tiếp.

### 4.3. Quy tắc xác nhận và điều chỉnh

Khi Admin chấp nhận mà giữ nguyên đề xuất, hệ thống lưu giá trị chính thức và thông báo quyết định cho Customer.

Khi Admin điều chỉnh bất kỳ giá trị nào, hệ thống thông báo ngay cho Customer với các thông tin sau:

- Giá trị Customer đề xuất ban đầu.
- Giá trị cuối cùng do Admin xác nhận.
- Lý do của từng điều chỉnh.
- Admin ra quyết định.
- Thời điểm ra quyết định.
- Ticket được chấp nhận hay bị từ chối.

Mọi thay đổi Priority hoặc SLA phải được thông báo. Với ticket được chấp nhận, hệ thống áp dụng các giá trị Admin đã xác nhận. Customer có thể xem giá trị cuối cùng và lời giải thích, đồng thời quy trình không yêu cầu Customer duyệt thêm.

Hệ thống chỉ thông báo quyết định đã hoàn tất sau khi lưu thành công quyết định và các giá trị cuối cùng.

### 4.4. Quy tắc chấp nhận

Khi Admin chấp nhận ticket:

- Trạng thái xét duyệt chuyển từ `PENDING_REVIEW` sang `ACCEPTED`.
- Trạng thái xử lý chuyển sang `OPEN`.
- Hệ thống lưu Priority chính thức.
- Hệ thống lưu mốc First Response SLA chính thức.
- Hệ thống lưu mốc Resolution SLA chính thức.
- Hệ thống ghi thời điểm chấp nhận.
- Hệ thống ghi thời điểm bắt đầu tính SLA xử lý.
- Ticket đủ điều kiện phân công.
- Customer nhận thông báo chấp nhận và xem được các giá trị chính thức.

Hệ thống tính SLA xử lý từ thời điểm chấp nhận. Nếu Admin điều chỉnh đề xuất, thông báo chấp nhận phải gồm các thay đổi và lý do.

### 4.5. Quy tắc từ chối

Khi Admin từ chối ticket:

- Trạng thái xét duyệt chuyển từ `PENDING_REVIEW` sang `REJECTED`.
- Admin phải ghi lý do từ chối.
- Hệ thống lưu người và thời điểm ra quyết định.
- Customer nhận thông báo từ chối kèm lý do.
- Ticket không đủ điều kiện phân công hoặc xử lý.
- Các đồng hồ SLA xử lý không bắt đầu.

Ticket bị từ chối giữ trạng thái xét duyệt `REJECTED` và không có trạng thái xử lý.

### 4.6. Chuyển trạng thái xét duyệt

| Trạng thái hiện tại | Hành động                             | Trạng thái mới                               | SLA xử lý                 |
| ------------------- | ------------------------------------- | -------------------------------------------- | ------------------------- |
| Chưa tạo            | Customer gửi ticket                   | `PENDING_REVIEW`                             | Chưa bắt đầu              |
| `PENDING_REVIEW`    | Admin chấp nhận và giữ nguyên đề xuất | `ACCEPTED`                                   | Bắt đầu tại lúc chấp nhận |
| `PENDING_REVIEW`    | Admin điều chỉnh và chấp nhận         | `ACCEPTED`                                   | Bắt đầu tại lúc chấp nhận |
| `PENDING_REVIEW`    | Admin từ chối và ghi lý do            | `REJECTED`                                   | Không bắt đầu             |
| `ACCEPTED`          | Yêu cầu xét duyệt lại                 | Không được phép trong quy trình thông thường | Giữ nguyên                |
| `REJECTED`          | Yêu cầu xét duyệt lại                 | Không được phép trong quy trình thông thường | Chưa bắt đầu              |

Mở lại hoặc tiếp nhận lại ticket bị từ chối nằm ngoài phạm vi MVP hiện tại.

## 5. Đăng ký nhận và phân công ticket

Phân công là bước riêng sau xét duyệt. MVP chỉ phân công ban đầu cho ticket `ACCEPTED/OPEN` chưa có người phụ trách.

### 5.1. Agent đăng ký nhận ticket

Agent đang hoạt động có thể đăng ký nhận ticket `ACCEPTED/OPEN` chưa có người phụ trách.

Khi tạo yêu cầu đăng ký nhận:

- Trạng thái yêu cầu là `PENDING`.
- Hệ thống ghi thời điểm gửi và Agent gửi yêu cầu.
- Ticket vẫn chưa được phân công trong luồng này cho tới khi Admin duyệt.
- Agent chỉ được xử lý sau khi đã được phân công.

Khi nhận yêu cầu, backend kiểm tra tài khoản Agent đang hoạt động và ticket đủ điều kiện phân công ban đầu.

### 5.2. Admin duyệt hoặc từ chối yêu cầu đăng ký

Chỉ Admin được duyệt hoặc từ chối yêu cầu đang chờ. Khi duyệt, backend kiểm tra lại yêu cầu vẫn ở `PENDING`, ticket vẫn ở `ACCEPTED/OPEN`, chưa có người phụ trách và Agent còn hoạt động.

Khi duyệt:

- Yêu cầu chuyển sang `APPROVED`.
- Ticket được giao cho Agent đã gửi yêu cầu.
- Hệ thống ghi thời điểm phân công và Admin duyệt.
- Agent được xử lý theo trạng thái hiện tại của ticket và các quyền liên quan.

Khi từ chối:

- Yêu cầu chuyển sang `REJECTED`.
- Hệ thống ghi người ra quyết định, thời điểm và giải thích nếu áp dụng.
- Ticket vẫn chưa có người phụ trách, trừ khi đã được giao qua một thao tác hợp lệ khác.

Yêu cầu đang chờ chỉ là đăng ký nhận, quyền xử lý phát sinh khi phân công hợp lệ.

### 5.3. Admin phân công trực tiếp

Admin có thể giao trực tiếp ticket `ACCEPTED/OPEN` chưa có người phụ trách cho Agent đang hoạt động.

Hệ thống ghi:

- Agent được giao.
- Admin phân công.
- Thời điểm phân công.
- Lý do phân công nếu quy định yêu cầu.

Đổi Agent sau khi phân công ban đầu nằm ngoài MVP.

### 5.4. Toàn vẹn khi phân công

Hệ thống thực thi các quy tắc sau:

- Mỗi ticket có tối đa một Agent đang phụ trách.
- Chỉ ticket `ACCEPTED/OPEN` chưa có Agent phụ trách mới được phân công.
- Yêu cầu đăng ký đang chờ chưa cấp quyền xử lý.
- Agent chỉ được xử lý ticket đang được giao cho mình.
- Ticket đã đóng hoặc không còn đủ điều kiện không nhận phân công mới qua luồng thông thường.
- Duyệt yêu cầu đăng ký và phân công trực tiếp phải an toàn khi xảy ra đồng thời.

Ví dụ, hệ thống ngăn phân công xung đột khi hai Agent cùng đăng ký một ticket chưa có người phụ trách, hoặc khi Admin phân công trong lúc có yêu cầu đang chờ.

Khi phân công thành công, các yêu cầu đang chờ không còn đủ điều kiện chuyển sang `CANCELLED` trong cùng giao dịch. Khi Admin từ chối claim, Agent gửi yêu cầu nhận thông báo. Claim bị `CANCELLED` do phân công không tạo thông báo, Agent xem kết quả qua danh sách yêu cầu của mình. Phân công trực tiếp hoặc duyệt claim tạo đúng một thông báo `TICKET_ASSIGNED` cho Agent được giao, không có thông báo duyệt claim riêng. Các thông báo bắt buộc này được ghi trong cùng giao dịch với quyết định.

Hệ thống lưu thay đổi phân công và quyết định về yêu cầu đăng ký trong lịch sử hoạt động.

## 6. Trạng thái xử lý ticket

### 6.1. `OPEN`

Ticket đã được chấp nhận và sẵn sàng xử lý.

Ticket có thể chưa có người phụ trách trong lúc chờ phân công. Những thao tác yêu cầu quyền của Agent phụ trách chỉ được thực hiện sau khi đã phân công.

### 6.2. `IN_PROGRESS`

Agent được giao đang xử lý sự cố.

Agent có thể thực hiện thao tác xử lý được phép, thêm bình luận công khai hoặc ghi chú nội bộ, và cập nhật ticket theo vai trò và quy trình.

### 6.3. `WAITING_FOR_CUSTOMER`

Agent cần Customer cung cấp thông tin hoặc thực hiện thao tác để tiếp tục xử lý.

Agent đang phụ trách phải nhập nội dung nêu rõ Customer cần bổ sung gì. Backend lưu lời nhắn công khai trên ticket, cập nhật trạng thái và thời điểm, tạm dừng Resolution SLA và tạo thông báo trong ứng dụng cho Customer trong cùng giao dịch.

Khi có thông tin cần thiết, Agent chuyển về `IN_PROGRESS` để tiếp tục xử lý và tiếp tục Resolution SLA.

### 6.4. `RESOLVED`

Agent đang phụ trách xác nhận đã xử lý xong và nhập tóm tắt công khai. Tóm tắt có thể ghi nội dung đã sửa và kết quả kiểm tra nếu có.

Hệ thống lưu tóm tắt, thời điểm xử lý xong và kết quả Resolution SLA. Customer xem được tóm tắt trên ticket. Thông báo hoàn tất được gửi ở bước đóng.

### 6.5. `CLOSED`

Chỉ Admin đóng ticket đã `RESOLVED` và có tóm tắt xử lý. MVP không yêu cầu bước kiểm thử riêng hoặc Customer xác nhận trước khi đóng.

Hệ thống ghi thời điểm đóng và tạo thông báo hoàn tất trong ứng dụng cho Customer, kèm đường dẫn tới ticket. `CLOSED` là trạng thái cuối. Ticket rời danh sách công việc đang mở và vẫn nằm trong bảng `tickets` để tra cứu cùng lịch sử.

## 7. Chuyển trạng thái xử lý

| Trạng thái hiện tại    | Người thực hiện      | Trạng thái mới         | Điều kiện hoặc kết quả                                                                 |
| ---------------------- | -------------------- | ---------------------- | -------------------------------------------------------------------------------------- |
| `OPEN`                 | Agent đang phụ trách | `IN_PROGRESS`          | Bắt đầu xử lý.                                                                         |
| `IN_PROGRESS`          | Agent đang phụ trách | `WAITING_FOR_CUSTOMER` | Bắt buộc lưu lời nhắn công khai yêu cầu Customer bổ sung. Chỉ Resolution SLA tạm dừng. |
| `WAITING_FOR_CUSTOMER` | Agent đang phụ trách | `IN_PROGRESS`          | Đã có thông tin để tiếp tục. Resolution SLA tiếp tục chạy.                             |
| `IN_PROGRESS`          | Agent đang phụ trách | `RESOLVED`             | Có tóm tắt công khai, thời điểm xử lý xong và kết quả Resolution SLA.                  |
| `RESOLVED`             | Admin                | `CLOSED`               | Ghi thời điểm đóng và thông báo hoàn tất cho Customer.                                 |

Quy trình MVP thông thường từ chối các chuyển trạng thái sau:

- Từ `PENDING_REVIEW` trực tiếp sang `IN_PROGRESS`.
- Từ `PENDING_REVIEW` trực tiếp sang `RESOLVED` hoặc `CLOSED`.
- Từ `REJECTED` sang một trạng thái xử lý.
- Từ `OPEN` sang `RESOLVED` khi chưa đi qua luồng xử lý được phép.
- Từ `WAITING_FOR_CUSTOMER` sang thẳng `RESOLVED`.
- Từ `RESOLVED` trở lại `IN_PROGRESS`.
- Từ `CLOSED` trở về một trạng thái xử lý đang hoạt động.

Backend kiểm tra tất cả các chuyển trạng thái. Frontend có thể hướng dẫn thao tác, còn backend chịu trách nhiệm thực thi quy trình.

## 8. Cam kết mức dịch vụ (SLA)

### 8.1. Tổng quan SLA

MVP hỗ trợ hai mốc SLA xử lý:

1. **First Response SLA** là thời lượng mục tiêu đến phản hồi công khai hợp lệ đầu tiên của Agent được giao.
2. **Resolution SLA** là thời lượng mục tiêu đến khi sự cố được xử lý xong.

**Priority** biểu thị mức độ khẩn cấp hoặc quan trọng của ticket. Công ty quy định một cặp thời lượng mặc định cho mỗi Priority được hỗ trợ. Hệ thống kiểm tra tổ hợp giá trị chính thức theo cấu hình.

### 8.2. Các mốc SLA do Customer đề xuất

Khi gửi ticket, Customer thấy mốc First Response và Resolution mặc định của Priority đã chọn. Mỗi mốc có 41 mức phần trăm độc lập từ `−20%` đến `+20%`, bước `1%`, với `0%` là mặc định. Backend tính số phút cho từng mức, làm tròn nửa lên đến phút nguyên, tối thiểu 1: `max(1, floor((base × (100 + p) + 50) / 100))`. Trong đó `base` là số phút mặc định, `p` là phần trăm điều chỉnh. Ví dụ 15 phút giảm 10% thành 14 phút và 60 phút tăng 13% thành 68 phút.

Slider cập nhật ô giờ và phút theo kết quả backend trả về. Khi nhập tay, quy đổi sang tổng số phút và đối chiếu với danh sách của đúng mốc. Nếu nhiều mức phần trăm cùng khớp, giữ mức đang chọn nếu còn khớp, nếu không thì chọn mức gần `0%` nhất. Nếu không có mức khớp, giữ nội dung nhập và báo lỗi tại trường. Backend kiểm hai số phút gửi lên theo cấu hình đang hoạt động tại bước tạo ticket. Nếu đề xuất không còn hợp lệ sau khi đổi cấu hình, giao diện giữ nội dung form, tải lại lựa chọn và để Customer xác nhận lại.

Các giá trị này là đề xuất cho đến khi Admin hoàn tất xét duyệt.

Hệ thống lưu:

- Priority Customer đề xuất ban đầu.
- Mốc First Response SLA Customer đề xuất ban đầu.
- Mốc Resolution SLA Customer đề xuất ban đầu.
- Priority và hai mốc SLA cuối cùng do Admin xác nhận.
- Lý do điều chỉnh nếu có.
- Người và thời điểm ra quyết định.

Hệ thống từ chối Priority hoặc mốc SLA nằm ngoài chính sách công ty.

### 8.3. Admin xác nhận và điều chỉnh SLA

Admin xác nhận các mốc SLA theo mục 4.2. Nếu phải áp dụng mốc mặc định, dùng cấu hình hiện hành của Priority cuối cùng lúc duyệt.

Nếu có điều chỉnh, hệ thống thông báo ngay cho Customer giá trị thay đổi và lý do.

Sau khi chấp nhận, hệ thống tính SLA bằng số phút chính thức đã lưu trên ticket. Đổi chính sách về sau không đổi các mốc đã lưu. SLA chưa chạy khi ticket còn ở `PENDING_REVIEW`.

### 8.4. Thời điểm bắt đầu SLA

SLA xử lý chỉ bắt đầu khi Admin chấp nhận đưa ticket vào quy trình xử lý.

Khi chấp nhận, hệ thống ghi thời điểm chấp nhận và dùng thời điểm đó làm mốc bắt đầu cho các phép tính SLA.

Trước khi chấp nhận:

- First Response SLA chưa chạy.
- Resolution SLA chưa chạy.
- Thời gian chờ xét duyệt được theo dõi riêng.

Ticket bị từ chối không bắt đầu tính SLA. Việc tách hai khoảng thời gian giúp thời gian chờ xét duyệt không bị tính vào thời gian xử lý.

### 8.5. First Response SLA

First Response SLA đo từ lúc ticket được chấp nhận đến phản hồi công khai hợp lệ đầu tiên của Agent được giao.

Phản hồi hợp lệ phải công khai, hiển thị cho Customer và có nội dung phản hồi yêu cầu trong ticket.

Các thao tác dưới đây tự chúng không hoàn tất First Response SLA:

- Thêm ghi chú nội bộ.
- Thay đổi phân công.
- Gửi yêu cầu đăng ký nhận hoặc quyết định về yêu cầu đó.
- Đổi trạng thái mà chưa có phản hồi công khai hợp lệ.
- Gửi thông báo tự động.
- Phản hồi công khai của Admin.

Admin được gửi phản hồi công khai trên ticket `ACCEPTED` ở `OPEN`, `IN_PROGRESS` hoặc `WAITING_FOR_CUSTOMER`. Phản hồi này không hoàn tất First Response.

Lời nhắn công khai khi chuyển sang chờ được tính nếu đó là phản hồi hợp lệ đầu tiên của Agent đang phụ trách. Nếu gửi sau hạn, hệ thống ghi thời điểm phản hồi thực tế và giữ kết quả vi phạm theo mục 8.8. Nếu đã có phản hồi hợp lệ, giữ nguyên thời điểm đầu tiên.

### 8.6. Resolution SLA

Resolution SLA đo thời gian từ lúc chấp nhận đến khi sự cố được đánh dấu `RESOLVED`, có tính đến các khoảng tạm dừng hợp lệ.

Hệ thống ghi thời điểm xử lý xong và so sánh với thời hạn Resolution SLA áp dụng.

Chuyển sang `WAITING_FOR_CUSTOMER` tạm dừng Resolution SLA. Chuyển sang `CLOSED` giữ nguyên kết quả SLA đã ghi.

### 8.7. Tạm dừng và tiếp tục Resolution SLA

MVP luôn tạm dừng **Resolution SLA** khi ticket ở `WAITING_FOR_CUSTOMER`. Hệ thống ghi thời điểm bắt đầu và mỗi chu kỳ Resolution có tối đa một khoảng tạm dừng đang mở.

Khi ticket trở về `IN_PROGRESS`, hệ thống đóng khoảng tạm dừng, cộng thời lượng đã chờ vào thời hạn và tiếp tục đếm. Vi phạm đã ghi nhận trước khi tạm dừng được giữ nguyên.

First Response SLA tiếp tục chạy nếu chưa có phản hồi hợp lệ. Chuyển trạng thái không đặt lại đồng hồ hoặc ghi đè kết quả First Response.

### 8.8. Thời hạn và vi phạm SLA

Với mỗi ticket được chấp nhận, hệ thống xác định được:

- Mốc SLA áp dụng.
- Thời điểm bắt đầu SLA.
- Thời hạn tính được.
- Thời điểm của sự kiện đáp ứng SLA, nếu đã có.
- SLA đạt hay vi phạm.
- Các khoảng tạm dừng hợp lệ của Resolution SLA.

Hoàn tất trước hoặc đúng thời hạn là `MET`. Khi đã qua hạn mà chưa hoàn tất, SLA là `BREACHED` và thời điểm hoàn tất còn trống. Nếu hoàn tất sau hạn, giữ `BREACHED` và ghi thời điểm hoàn tất thực tế. Áp dụng cùng quy tắc cho First Response và Resolution.

- `due_at` là deadline. `breached_at` là thời điểm hệ thống lần đầu phát hiện và ghi nhận vi phạm. Giá trị đã ghi được giữ nguyên.
- GET chỉ tính trạng thái SLA hiệu lực và không ghi dữ liệu.
- Vi phạm được ghi trong cùng giao dịch với thao tác đánh giá SLA hoặc worker nền. Các thao tác nghiệp vụ tiếp tục đánh giá chu kỳ liên quan ngay trong giao dịch của chúng.
- Worker chạy ngay khi backend khởi động rồi quét mỗi 30 giây, tối đa 500 chu kỳ mỗi lượt theo thứ tự deadline cũ nhất. Worker chỉ xử lý chu kỳ `ACTIVE`, chưa hoàn tất, chưa ghi vi phạm và có `due_at < thời điểm quét`; đúng hạn vẫn là `MET`.
- Worker khóa ticket trước chu kỳ SLA, kiểm tra lại trạng thái hiện tại rồi cập nhật có điều kiện `ACTIVE → BREACHED` và ghi một event `SLA_BREACHED` có visibility `STAFF_ONLY` trong cùng transaction. `actor_user_id` để trống vì đây là tác vụ hệ thống. Không tạo thông báo cho Customer.
- `breached_at` là thời điểm hệ thống lần đầu phát hiện và ghi nhận vi phạm; event có thời điểm ghi thực tế. Nếu backend ngừng hoạt động, lần quét đầu sau khi khởi động sẽ bù các chu kỳ đủ điều kiện. Nhiều instance có thể quét đồng thời: khóa hàng, cập nhật có điều kiện và transaction bảo đảm chỉ một instance ghi trạng thái cùng event.
- GET chỉ tính trạng thái SLA hiệu lực và không ghi dữ liệu. Báo cáo đọc trạng thái đã lưu nên có thể trễ tối đa khoảng một chu kỳ quét khi backend đang hoạt động.
- Resolution có khoảng pause hợp lệ đang mở không phát sinh vi phạm chỉ vì đã qua `due_at` cũ. Nếu đã vi phạm trước khi pause, giữ `BREACHED` và bằng chứng vi phạm.
- Resume đóng khoảng pause, gia hạn `due_at` theo thời lượng đã chờ và giữ `breached_at` đã có.

Phép tính SLA sử dụng một chuẩn thời gian nhất quán, chẳng hạn lưu thời điểm theo UTC và hiển thị theo múi giờ của người dùng.

Hệ thống tránh sai lệch do đồng hồ frontend, sự kiện trùng hoặc cập nhật đồng thời.

### 8.9. Quản lý chính sách SLA

Admin quản lý hai mốc mặc định cho từng Priority được hỗ trợ. Các lựa chọn đề xuất trong MVP theo mục 8.2. Chính sách hỗ trợ của dự án quy định phạm vi hỗ trợ và điều kiện loại trừ.

Với Priority chưa có cấu hình hoạt động, Admin dùng Set default. Với Priority đã cấu hình, Admin dùng Update. Khi thay đổi cặp mốc, giữ lịch sử cấu hình và các tham chiếu từ ticket đã lưu.

Hệ thống kiểm tra đề xuất của Customer và giá trị cuối cùng Admin chọn theo cấu hình.

Lịch giờ làm việc, ngày lễ, lịch theo khu vực và các quy tắc tính giờ làm việc phức tạp được dành cho giai đoạn sau MVP.

## 9. Lịch sử hoạt động và thông báo

Hệ thống lưu lịch sử có thể đối chiếu cho các thao tác quan trọng:

- Tạo ticket và thời điểm gửi.
- Priority và hai mốc SLA Customer đề xuất.
- Quyết định xét duyệt.
- Điều chỉnh Priority hoặc SLA của Admin và lý do.
- Thời điểm chấp nhận hoặc từ chối và người ra quyết định.
- Thông báo cho Customer về quyết định và điều chỉnh.
- Yêu cầu đăng ký nhận và quyết định liên quan.
- Phân công ban đầu.
- Thay đổi trạng thái xử lý.
- Bình luận công khai và ghi chú nội bộ theo quyền truy cập.
- Thời điểm phản hồi hợp lệ đầu tiên.
- Thời điểm xử lý xong và đóng ticket.
- Sự kiện tạm dừng hoặc tiếp tục Resolution SLA.
- Thời hạn và thông tin vi phạm SLA.

Bản ghi hoạt động gồm người thực hiện, thao tác, thời điểm và các giá trị thay đổi nếu có.

Thông báo cho Customer và lịch sử hoạt động nội bộ được quản lý riêng. Ghi chú nội bộ và dữ liệu quản trị hạn chế chỉ hiển thị cho người có quyền.

MVP thông báo trong ứng dụng cho Customer khi Admin chấp nhận hoặc từ chối, khi Agent yêu cầu bổ sung thông tin và khi Admin đóng ticket. Điều chỉnh Priority/SLA được giải thích trong thông báo chấp nhận. Thông báo hoàn tất gửi ở `CLOSED`, kèm đường dẫn tới kết quả công khai trên ticket. Email dành cho giai đoạn sau.

Khi Admin từ chối claim, Agent gửi yêu cầu nhận thông báo. Claim bị `CANCELLED` do phân công không tạo thông báo, Agent xem kết quả qua danh sách yêu cầu của mình. Phân công trực tiếp hoặc duyệt claim tạo đúng một thông báo `TICKET_ASSIGNED` cho Agent được giao, không có thông báo duyệt claim riêng. Các thông báo bắt buộc này được ghi trong cùng giao dịch với quyết định.

Hệ thống lưu cập nhật nghiệp vụ, lịch sử và thông báo bắt buộc trong cùng giao dịch. Chỉ báo thành công sau khi lưu xong.

## 10. Toàn vẹn dữ liệu và xử lý lỗi

Backend thực thi quy trình và quy tắc SLA cả khi nhận yêu cầu không hợp lệ hoặc không đủ quyền.

Các quy tắc toàn vẹn gồm:

- Mã nhập phải xác định được dự án thuộc Customer đã xác thực và đủ điều kiện hỗ trợ.
- Chỉ Admin được chấp nhận hoặc từ chối ticket đã gửi.
- Từ chối ticket cần có lý do.
- Chỉ Admin được phân công ban đầu cho ticket `ACCEPTED/OPEN` chưa có người phụ trách.
- Yêu cầu đăng ký đang chờ chưa cấp quyền xử lý.
- Mỗi ticket chỉ có tối đa một Agent đang phụ trách.
- Chỉ Agent đang phụ trách thực hiện các chuyển trạng thái làm việc. Chỉ Admin đóng ticket đã `RESOLVED`.
- Đề xuất Customer gửi và giá trị Admin xác nhận phải lưu riêng.
- Admin phải ghi lý do điều chỉnh và thông báo cho Customer.
- SLA xử lý chỉ bắt đầu khi ticket được chấp nhận.
- Ticket bị từ chối không có thời hạn SLA xử lý.
- Phép tính SLA sử dụng các mốc cuối cùng đã xác nhận.
- Mọi chuyển trạng thái phải tuân theo quy trình.
- Quyết định và thay đổi quan trọng phải có thể đối chiếu.

Việc phân công và duyệt đăng ký nhận phải an toàn khi có yêu cầu đồng thời. Giao dịch cơ sở dữ liệu hoặc cơ chế bảo đảm nhất quán tương đương phải ngăn hai thao tác cạnh tranh tạo nhiều người phụ trách hiện tại.

Nếu thao tác thất bại, hệ thống trả lỗi phù hợp và giữ dữ liệu nhất quán. Quyết định xét duyệt, phân công và thay đổi SLA phải được áp dụng trọn vẹn.

## 11. Ca kiểm thử quan trọng

### 11.1. Tiếp nhận ticket

- Customer nhập mã của dự án mình sở hữu và đủ điều kiện hỗ trợ. Hệ thống tạo ticket ở `PENDING_REVIEW` và lưu đúng `project_id`.
- Mã thiếu hoặc sai định dạng bị từ chối. Mã không tồn tại và mã thuộc Customer khác nhận cùng thông báo lỗi, không tạo ticket.
- Mã của đúng Customer nhưng dự án chưa bàn giao, chính sách không hoạt động hoặc đã hết hạn bảo hành theo chính sách có quy định thời hạn đều bị chặn trước khi tạo ticket.
- Chọn Priority hiển thị cặp mốc mặc định và 41 mức phần trăm cho mỗi mốc. Backend chấp nhận mức cũ và các mức mới hợp lệ, từ chối số phút ngoài tập lựa chọn.
- Ticket được gửi có trạng thái xét duyệt `PENDING_REVIEW`.
- Các đồng hồ SLA xử lý chưa chạy trước khi chấp nhận.
- Admin chấp nhận ticket và giữ các giá trị đề xuất.
- Khi Admin đổi Priority hoặc đề xuất hết hợp lệ do đổi cấu hình, hệ thống dùng cặp mặc định hiện hành của Priority cuối cùng.
- Khi Priority cuối thiếu cấu hình, Accept thất bại và không tạo SLA. Sau khi thiết lập cấu hình, Admin có thể duyệt lại ticket đang chờ.
- Admin chấp nhận ticket thuộc phạm vi hỗ trợ với cặp mốc mặc định sau khi không duyệt thời gian đề xuất. Đề xuất gốc vẫn xem được.
- Admin từ chối yêu cầu về thiết bị vật lý và ghi lý do.
- Mỗi điều chỉnh ghi giá trị gốc, giá trị cuối cùng, lý do, người thực hiện và thời điểm.
- Customer nhận thông báo ngay về từng điều chỉnh.
- Hệ thống từ chối thao tác từ chối ticket nếu Admin không nhập lý do.
- Khi Admin từ chối kèm lý do, Customer nhận thông báo.
- Ticket bị từ chối không thể được phân công hoặc xử lý.
- Ticket bị từ chối không bắt đầu tính SLA.
- Người thiếu quyền không thể chấp nhận hoặc từ chối ticket.

### 11.2. Phân công

- Agent đang hoạt động đăng ký nhận ticket `ACCEPTED/OPEN` chưa có người phụ trách.
- Agent chưa thể xử lý ticket khi yêu cầu đăng ký đang chờ.
- Admin duyệt yêu cầu và ticket được giao cho Agent đã đăng ký.
- Admin từ chối yêu cầu. Ticket vẫn chưa có người phụ trách nếu chưa có phân công hợp lệ khác.
- Admin phân công trực tiếp ticket `ACCEPTED/OPEN` chưa có người phụ trách. Backend từ chối nếu ticket đã được giao hoặc Agent không còn hoạt động.
- Hai Agent đăng ký nhận cùng một ticket.
- Phân công trực tiếp xảy ra cùng lúc với yêu cầu đăng ký đang chờ.
- Các thao tác đồng thời không thể tạo nhiều người phụ trách hiện tại.
- Yêu cầu đăng ký hết điều kiện không thể được dùng để phân công.
- Agent B đăng ký nhận ticket đã giao Agent A, đang chờ duyệt, đã bị từ chối hoặc ID không tồn tại: nhận `404`, không sinh claim hay sự kiện.
- Cạnh tranh: giao dịch kiểm thử giữ khóa ticket, gửi claim của Agent B, rồi giao ticket cho Agent A và commit. Agent B nhận `409 ALREADY_ASSIGNED`. Claim gửi sau đó nhận `404`.
- Claim lặp, tuần tự và đồng thời: đúng một yêu cầu `PENDING`, yêu cầu còn lại nhận `409 CLAIM_ALREADY_PENDING`.
- Từ chối claim tạo đúng một thông báo. Nếu ghi thông báo thất bại, claim vẫn `PENDING`. Sau khi ticket được giao cho Agent khác, thông báo trả `ticketId = null`.
- Duyệt claim hoặc giao trực tiếp tạo đúng một thông báo cho Agent được giao, không tạo thông báo cho claim bị hủy hoặc cho Customer.
- Timeline của Customer không có `TICKET_ASSIGNED` và `SLA_BREACHED`, kể cả trong `total`. Kết quả SLA vẫn có trong `sla` của chi tiết ticket.

### 11.3. Trạng thái xử lý

- Agent được giao chuyển ticket từ `OPEN` sang `IN_PROGRESS`.
- Chuyển sang `WAITING_FOR_CUSTOMER` yêu cầu lời nhắn công khai. Nếu thiếu lời nhắn hoặc ghi thông báo thất bại, trạng thái và SLA giữ nguyên.
- Agent tiếp tục xử lý và đưa ticket về `IN_PROGRESS`.
- Agent ghi tóm tắt công khai và chuyển `RESOLVED`. Customer xem được kết quả. Thông báo hoàn tất chưa được gửi ở bước này.
- Chỉ Admin chuyển từ `RESOLVED` sang `CLOSED`. Hệ thống ghi thời điểm đóng và gửi thông báo hoàn tất.
- Backend từ chối chuyển trạng thái không hợp lệ.
- Agent thiếu quyền hoặc chưa được giao không thể thực hiện thao tác xử lý hạn chế.

### 11.4. SLA

- First Response SLA bắt đầu tại thời điểm chấp nhận ticket.
- Resolution SLA bắt đầu tại thời điểm chấp nhận ticket.
- Phép tính dùng các mốc cuối cùng đã được Admin xác nhận.
- Ghi chú nội bộ không hoàn tất mốc phản hồi công khai đầu tiên.
- Chuyển trạng thái không kèm phản hồi hợp lệ không hoàn tất mốc phản hồi đầu tiên.
- Lời nhắn công khai hợp lệ đầu tiên của Agent đang phụ trách ghi nhận First Response, kể cả lời nhắn khi chuyển sang chờ. Phản hồi gửi sau hạn giữ `BREACHED` và ghi thời điểm thực tế. Các phản hồi sau giữ nguyên thời điểm đầu tiên.
- Hệ thống ghi đúng thời điểm xử lý xong.
- Với mỗi SLA, kiểm tra hoàn tất trước, đúng và sau hạn. Hoàn tất đúng hạn là `MET`. Vi phạm tiếp tục là `BREACHED` kể cả khi hoàn tất trễ.
- Chỉ Resolution SLA dừng khi chờ và tiếp tục khi trở lại `IN_PROGRESS`. Thời hạn được cộng thêm thời gian đã chờ.
- Ticket bị từ chối không có thời hạn SLA xử lý đang chạy.
- Phép tính SLA nhất quán khi có cập nhật đồng thời.

### 11.5. Phân quyền và khả năng đối chiếu

- Customer chỉ xem được ticket của mình và các thông tin được phép.
- Customer không xem được ghi chú nội bộ hoặc dữ liệu quản trị hạn chế.
- Customer xem được Priority/SLA chính thức và lý do điều chỉnh trên ticket của mình.
- Agent không thể duyệt hoặc từ chối yêu cầu đăng ký nhận.
- Agent không thể chấp nhận hoặc từ chối ticket khi xét duyệt.
- Các mốc SLA đã xác nhận được giữ nguyên. Agent không thể đóng ticket và Admin không thể thực hiện chuyển trạng thái dành cho Agent đang phụ trách.
- Quyết định và thay đổi quan trọng ghi lại người thực hiện và thời điểm.
- Thao tác thất bại không để lại quyết định dở dang hoặc bản ghi SLA không nhất quán.

## 12. Tài liệu liên quan

- `docs/01-project-scope.md`
- `docs/02-roles-and-permissions.md`
- `docs/04-data-model.md`
- [Thiết kế REST API](05-api-design.md)
