import { session } from "../session/session";
import { ApiError, NetworkError, StaleSessionError, isAbortError } from "./errors";
import type { ApiErrorBody, ApiSuccess } from "./types";

// Lớp gọi API duy nhất: base URL, JSON, Bearer, envelope data/pagination/error. ID giữ nguyên dạng chuỗi.
// Base URL luôn tương đối (cùng origin). Dev dùng proxy của Vite, môi trường deploy dùng rewrite/proxy cùng origin.
export const API_BASE = "/api/v1";

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
  // false cho endpoint công khai (login): không gửi Bearer.
  auth?: boolean;
  // "form": 401 là lỗi của form (sai thông tin đăng nhập), không kết thúc phiên.
  on401?: "expire" | "form";
}

function buildUrl(path: string, query: RequestOptions["query"]): URL {
  // Dùng URL tuyệt đối theo origin hiện tại để chạy được cả trong trình duyệt lẫn jsdom.
  const url = new URL(API_BASE + path, globalThis.location.href);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function toApiError(response: Response, body: unknown): ApiError {
  const retryAfter = Number(response.headers.get("Retry-After"));
  const retryAfterSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined;
  const error = (body as Partial<ApiErrorBody> | undefined)?.error;
  if (error && typeof error.code === "string") {
    return new ApiError(response.status, error.code, error.message ?? "", error.details ?? [], error.requestId, retryAfterSeconds);
  }
  return new ApiError(response.status, "UNKNOWN_ERROR", "", [], undefined, retryAfterSeconds);
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<ApiSuccess<T>> {
  const { method = "GET", body, query, signal, auth = true, on401 = "expire" } = options;
  // Epoch và token được ghi tại lúc gửi.
  const epoch = session.getEpoch();
  const token = auth ? session.getToken() : null;

  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  const signals = [session.getSignal(), ...(signal ? [signal] : [])];
  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.any(signals),
    });
  } catch (error) {
    // Bị hủy vì phiên đã đổi: không phải lỗi của người dùng. Bị hủy bởi bên gọi: để bên gọi tự xử lý.
    if (isAbortError(error) || (error instanceof Error && error.name === "AbortError")) {
      if (epoch !== session.getEpoch()) throw new StaleSessionError();
      throw error;
    }
    throw new NetworkError();
  }

  // Response của phiên cũ bị bỏ hoàn toàn, kể cả khi token của phiên mới có cùng giá trị.
  if (epoch !== session.getEpoch()) throw new StaleSessionError();

  const parsed = await readJson(response);
  if (epoch !== session.getEpoch()) throw new StaleSessionError();

  if (!response.ok) {
    const apiError = toApiError(response, parsed);
    // Backend luôn trả envelope error. 5xx không có envelope là từ proxy hoặc cổng khi backend không chạy: coi là không kết nối được.
    if (apiError.code === "UNKNOWN_ERROR" && response.status >= 500) throw new NetworkError();
    if (response.status === 401 && on401 === "expire" && auth) session.clear("expired");
    throw apiError;
  }
  if (parsed === undefined) throw new NetworkError();
  return parsed as ApiSuccess<T>;
}
