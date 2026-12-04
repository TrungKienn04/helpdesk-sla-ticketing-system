import { describe, expect, it } from "vitest";

import { ConfigError, loadEnv } from "../../src/config/env.js";

describe("loadEnv", () => {
  it("dùng cổng 3000 khi không có PORT", () => {
    expect(loadEnv({})).toEqual({ PORT: 3000 });
  });

  it("đọc PORT hợp lệ", () => {
    expect(loadEnv({ PORT: "8080" })).toEqual({ PORT: 8080 });
  });

  it.each(["abc", "0", "70000", ""])("từ chối PORT=%j và không in giá trị", (value) => {
    let caught: unknown;
    try {
      loadEnv({ PORT: value });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConfigError);
    const { message } = caught as ConfigError;
    expect(message).toContain("PORT");
    if (value !== "") expect(message).not.toContain(value);
  });
});
