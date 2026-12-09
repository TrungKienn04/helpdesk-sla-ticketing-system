import { describe, expect, it } from "vitest";

import { EMAIL_MAX_LENGTH, emailSchema } from "../../src/shared/email.js";

describe("emailSchema", () => {
  it("chuẩn hóa bằng trim và lowercase", () => {
    expect(emailSchema.parse("  Customer@Example.TEST \t")).toBe("customer@example.test");
  });

  it("nhận email dài đúng 254 ký tự", () => {
    const email = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`;
    expect(email.length).toBe(EMAIL_MAX_LENGTH);
    expect(emailSchema.safeParse(email).success).toBe(true);
  });

  it("từ chối email dài hơn 254 ký tự", () => {
    expect(emailSchema.safeParse(`${"a".repeat(250)}@example.test`).success).toBe(false);
  });

  it.each(["", "   ", "khong-co-a-cong", "a@", "@example.test", "a b@example.test", "a@@example.test"])(
    "từ chối %j",
    (value) => {
      expect(emailSchema.safeParse(value).success).toBe(false);
    },
  );

  it("từ chối giá trị không phải chuỗi", () => {
    expect(emailSchema.safeParse(null).success).toBe(false);
    expect(emailSchema.safeParse(123).success).toBe(false);
  });
});
