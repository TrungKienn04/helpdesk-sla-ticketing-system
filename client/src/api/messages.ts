// Backend hiện trả message validation bằng tiếng Việt. UI cố định hiển thị tiếng Anh, nên FE ánh xạ các message đã biết sang
// câu tiếng Anh. Mã lỗi và tên field vẫn điều khiển xử lý; message lạ dùng một câu chung thay vì hiện tiếng Việt như UI copy.
// Không áp dụng cho nội dung người dùng tạo (subject, description, lý do…): chúng không đi qua đây.
export const GENERIC_FIELD_MESSAGE = "Check this value and try again.";
export const GENERIC_DECISION_MESSAGE = "The decision couldn't be saved. Check the values and try again.";

const KNOWN: Record<string, string> = {
  // server/src/shared/validate.ts
  "Trường không được chấp nhận.": "This field isn't accepted.",
  "Trường bắt buộc hoặc sai kiểu dữ liệu.": "This field is required or has the wrong type.",
  "Độ dài hoặc giá trị ngoài giới hạn.": "The length or value is outside the allowed range.",
  "Định dạng không hợp lệ.": "The format isn't valid.",
  "Giá trị không hợp lệ.": "The value isn't valid.",
  // server/src/modules/auth/auth.controller.ts
  "Mật khẩu hiện tại không đúng.": "Current password is incorrect.",
  // server/src/modules/sla/sla-decision.ts
  "Cần ghi lý do khi Priority hoặc mốc SLA chính thức khác đề xuất.": "Enter a reason when the Priority or SLA differs from the proposal.",
  "Không có điều chỉnh nào để giải thích.": "There's no adjustment to explain.",
  // server/src/modules/tickets/ticket.service.ts
  "Priority chưa có cấu hình SLA đang hoạt động.": "No active SLA is configured for this priority.",
  "Giá trị không thuộc các lựa chọn hiện hành.": "This value isn't one of the current SLA choices.",
  "Cấu hình SLA của Priority cho thời hạn vượt giới hạn lưu trữ.": "The SLA configured for this priority exceeds the allowed limit.",
  "Agent không hợp lệ.": "This agent isn't valid.",
  "Phải là số nguyên từ 1.": "Must be a whole number from 1.",
  "Số trang vượt phạm vi cho phép.": "This page is outside the available range.",
  "ID không hợp lệ.": "This ID isn't valid.",
};

// Message có giới hạn động (server/src/modules/tickets/ticket.routes.ts: boundedText(max), và phân trang).
const PATTERNS: { test: RegExp; render: (match: RegExpMatchArray) => string }[] = [
  { test: /^Không được để trống và tối đa (\d+) ký tự\.$/, render: (m) => `Required, up to ${Number(m[1]).toLocaleString("en-US")} characters.` },
  { test: /^Phải là số nguyên từ 1 đến (\d+)\.$/, render: (m) => `Must be a whole number from 1 to ${m[1]}.` },
];

export function localizeFieldMessage(message: string): string {
  const text = message.normalize("NFC").trim();
  const known = KNOWN[text];
  if (known) return known;
  for (const pattern of PATTERNS) {
    const match = text.match(pattern.test);
    if (match) return pattern.render(match);
  }
  return GENERIC_FIELD_MESSAGE;
}
