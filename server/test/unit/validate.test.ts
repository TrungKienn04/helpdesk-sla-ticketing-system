import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { emailSchema } from "../../src/shared/email.js";
import { errorHandler } from "../../src/shared/error-handler.js";
import { existingPasswordSchema, newPasswordSchema } from "../../src/shared/password-policy.js";
import { assignRequestId } from "../../src/shared/request-id.js";
import { validateBody, validateParams, validateQuery } from "../../src/shared/validate.js";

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

const querySchema = z.strictObject({ priority: z.enum(["LOW", "HIGH"]) });
const paramsSchema = z.strictObject({ id: z.string().regex(/^[1-9]\d*$/) });

function inputApp() {
  const instance = express();
  instance.use(assignRequestId);
  // Trả res.locals để chứng minh dữ liệu đã chuẩn hóa nằm ở đó, không ghi đè req.query hay req.params.
  instance.get("/q", validateQuery(querySchema), (req, res) => {
    res.json({ data: res.locals.query, raw: req.query });
  });
  instance.get("/p/:id", validateParams(paramsSchema), (req, res) => {
    res.json({ data: res.locals.params, raw: req.params });
  });
  instance.use(errorHandler);
  return instance;
}

describe("validateQuery và validateParams", () => {
  it("cho query hợp lệ đi tiếp và đặt kết quả vào res.locals.query", async () => {
    const response = await request(inputApp()).get("/q?priority=HIGH");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { priority: "HIGH" }, raw: { priority: "HIGH" } });
  });

  it("trả 400 INVALID_REQUEST khi thiếu, sai giá trị, lặp tham số hoặc có tham số ngoài hợp đồng", async () => {
    for (const path of ["/q", "/q?priority=NONE", "/q?priority=LOW&priority=HIGH", "/q?priority=LOW&sort=x"]) {
      const response = await request(inputApp()).get(path);
      expect(response.status, path).toBe(400);
      expect(response.body.error).toMatchObject({ code: "INVALID_REQUEST", requestId: expect.any(String) });
      expect(response.body.error.details.length).toBeGreaterThan(0);
    }
  });

  it("details của query gọi đúng tên trường và không lặp lại giá trị đã gửi", async () => {
    const bad = "Gia-Tri-Rieng-Tu-Khong-Duoc-Lap-Lai";
    const response = await request(inputApp()).get(`/q?priority=${bad}`);
    expect(response.status).toBe(400);
    expect(response.body.error.details).toEqual([{ field: "priority", message: expect.any(String) }]);
    expect(response.text).not.toContain(bad);
  });

  it("cho params hợp lệ đi tiếp và đặt kết quả vào res.locals.params", async () => {
    const response = await request(inputApp()).get("/p/104");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { id: "104" }, raw: { id: "104" } });
  });

  it("trả 400 INVALID_REQUEST khi params sai định dạng", async () => {
    const response = await request(inputApp()).get("/p/0abc");
    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({ code: "INVALID_REQUEST" });
    expect(response.body.error.details).toEqual([{ field: "id", message: expect.any(String) }]);
  });
});
