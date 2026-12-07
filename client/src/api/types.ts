// Kiểu theo docs/05 mục 10. ID luôn là chuỗi. Thời điểm là chuỗi ISO 8601 UTC, chỉ định dạng ở lớp hiển thị.
export type Role = "CUSTOMER" | "AGENT" | "ADMIN";

export interface User {
  id: string;
  fullName: string;
  email: string;
  role: Role;
}

export interface LoginResult {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  user: User;
}

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
}

export interface ApiSuccess<T> {
  data: T;
  pagination?: Pagination;
}

export interface FieldIssue {
  field: string;
  message: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: FieldIssue[];
  };
}
