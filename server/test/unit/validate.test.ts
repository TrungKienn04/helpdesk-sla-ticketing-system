import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { emailSchema } from "../../src/shared/email.js";
import { errorHandler } from "../../src/shared/error-handler.js";
import { existingPasswordSchema, newPasswordSchema } from "../../src/shared/password-policy.js";
import { assignRequestId } from "../../src/shared/request-id.js";
import { validateBody } from "../../src/shared/validate.js";

const schema = z.strictObject({ currentPassword: existingPasswordSchema, newPassword: newPasswordSchema });
const loginSchema = z.strictObject({ email: emailSchema, password: existingPasswordSchema });

function app() {
  const instance = express();
  instance.use(assignRequestId);
  instance.use(express.json());
  instance.post("/change", validateBody(schema), (req, res) => {
    res.json({ data: req.body });
  });
  instance.post("/login", validateBody(loginSchema), (req, res) => {
    res.json({ data: { email: req.body.email } });
  });
  instance.use(errorHandler);
  return instance;
}

const valid = { currentPassword: "mat-khau-hien-tai", newPassword: "mat-khau-moi-du-dai" };

describe("validateBody", () => {
  it("cho body hợp lệ đi tiếp và thay bằng dữ liệu đã chuẩn hóa", async () => {
    const response = await request(app()).post("/login").send({ email: "  Customer@Example.TEST ", password: "x" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { email: "customer@example.test" } });
  });

  it("trả 422 VALIDATION_ERROR khi thiếu trường, có details theo trường", async () => {
    const response = await request(app()).post("/change").send({ currentPassword: "mat-khau-hien-tai" });
    expect(response.status).toBe(422);
    expect(response.body.error).toMatchObject({ code: "VALIDATION_ERROR", requestId: expect.any(String) });
    expect(response.body.error.details).toEqual([{ field: "newPassword", message: expect.any(String) }]);
  });

  it("từ chối trường ngoài hợp đồng như email, role, status, id", async () => {
    const response = await request(app())
      .post("/change")
      .send({ ...valid, email: "khac@example.test", role: "ADMIN", status: "ACTIVE", id: "1" });
    expect(response.status).toBe(422);
    const fields = response.body.error.details.map((detail: { field: string }) => detail.field).sort();
    expect(fields).toEqual(["email", "id", "role", "status"]);
  });

  it("từ chối body là mảng", async () => {
    const response = await request(app()).post("/change").set("Content-Type", "application/json").send("[1,2]");
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("coi như body rỗng khi không gửi body", async () => {
    const response = await request(app()).post("/change");
    expect(response.status).toBe(422);
    expect(response.body.error.details.length).toBe(2);
  });

  it("response không lặp lại mật khẩu đã gửi, dù mật khẩu mới vi phạm chính sách", async () => {
    const sentCurrent = "MatKhauHienTai!Qx7";
    const sentNew = "Zq7#Zq7#Zq7";
    const response = await request(app()).post("/change").send({ currentPassword: sentCurrent, newPassword: sentNew });
    expect(response.status).toBe(422);
    expect(response.body.error.details).toEqual([
      { field: "newPassword", message: "Mật khẩu mới phải dài từ 12 đến 128 ký tự." },
    ]);
    expect(response.text).not.toContain(sentNew);
    expect(response.text).not.toContain(sentCurrent);
  });

  it("response không lặp lại giá trị của trường sai kiểu, sai định dạng hay quá dài", async () => {
    const bad = "Gia-Tri-Rieng-Tu-Khong-Duoc-Lap-Lai";
    const responses = await Promise.all([
      request(app()).post("/login").send({ email: bad, password: bad }),
      request(app()).post("/login").send({ email: "a@example.test", password: bad.repeat(10) }),
      request(app()).post("/login").send({ email: 123, password: ["x", bad] }),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(422);
      expect(response.text).not.toContain(bad);
    }
  });

  it("đặt tên trường lạ an toàn, không lặp lại khóa dài hoặc chứa ký tự lạ", async () => {
    const weird = "khoa lạ có khoảng trắng".repeat(10);
    const response = await request(app())
      .post("/change")
      .send({ ...valid, [weird]: 1 });
    expect(response.status).toBe(422);
    expect(response.body.error.details).toEqual([{ field: "(không xác định)", message: expect.any(String) }]);
    expect(response.text).not.toContain("khoa lạ");
  });
});
