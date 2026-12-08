import { describe, expect, it } from "vitest";

import { ApiError } from "./errors";
import { GENERIC_FIELD_MESSAGE, localizeFieldMessage } from "./messages";

// Message thật của backend: boundedText(max) trong server/src/modules/tickets/ticket.routes.ts.
const bounded = (max: number) => `Không được để trống và tối đa ${max} ký tự.`;

describe("localizeFieldMessage: giới hạn động của boundedText(max)", () => {
  it.each([
    ["projectCode", 64, "Required, up to 64 characters."],
    ["subject", 200, "Required, up to 200 characters."],
    ["description", 4000, "Required, up to 4,000 characters."],
    ["rejectionReason", 1000, "Required, up to 1,000 characters."],
    ["adjustmentReason", 4000, "Required, up to 4,000 characters."],
  ])("%s (%i) → tiếng Anh, nêu giới hạn", (_field, max, expected) => {
    expect(localizeFieldMessage(bounded(max))).toBe(expected);
  });

  it("đi qua ApiError.fieldMessage đúng field, field khác không bị lẫn", () => {
    const error = new ApiError(422, "VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [
      { field: "projectCode", message: bounded(64) },
      { field: "subject", message: bounded(200) },
      { field: "description", message: bounded(4000) },
      { field: "rejectionReason", message: bounded(1000) },
    ]);
    expect(error.fieldMessage("projectCode")).toBe("Required, up to 64 characters.");
    expect(error.fieldMessage("subject")).toBe("Required, up to 200 characters.");
    expect(error.fieldMessage("description")).toBe("Required, up to 4,000 characters.");
    expect(error.fieldMessage("rejectionReason")).toBe("Required, up to 1,000 characters.");
    expect(error.fieldMessage("priority")).toBeUndefined();
  });

  it("phân trang và message lạ", () => {
    expect(localizeFieldMessage("Phải là số nguyên từ 1 đến 100.")).toBe("Must be a whole number from 1 to 100.");
    expect(localizeFieldMessage("Phải là số nguyên từ 1.")).toBe("Must be a whole number from 1.");
    expect(localizeFieldMessage("ID không hợp lệ.")).toBe("This ID isn't valid.");
    expect(localizeFieldMessage("Không được để trống và tối đa abc ký tự.")).toBe(GENERIC_FIELD_MESSAGE);
    expect(localizeFieldMessage("Tối đa 5 ký tự")).toBe(GENERIC_FIELD_MESSAGE);
  });
});
