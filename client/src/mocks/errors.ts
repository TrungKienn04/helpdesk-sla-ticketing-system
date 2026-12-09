// Dạng body lỗi của API cho mock test.
export const errorBody = (code: string, message: string, details?: { field: string; message: string }[]) => ({
  error: { code, message, requestId: "req-test", ...(details ? { details } : {}) },
});
