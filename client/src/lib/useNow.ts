import { useEffect, useState } from "react";

// Đồng hồ hiển thị, cập nhật mỗi `intervalMs` (mặc định 30 giây) và dừng khi unmount.
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
