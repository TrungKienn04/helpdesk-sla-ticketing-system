import { describe, expect, it, vi } from "vitest";

import { createSlaBreachWorker } from "../../src/modules/sla/sla-breach-worker.js";

describe("createSlaBreachWorker", () => {
  const at = new Date("2026-12-08T12:00:00.000Z");
  const cursor = (id: bigint) => ({ dueAt: new Date(at.getTime() - 60_000), id });

  it("quét tiếp các batch đầy đủ trong cùng một lượt và dùng cùng mốc thời gian", async () => {
    const markDueCycles = vi
      .fn()
      .mockResolvedValueOnce({ scanned: 2, marked: 2, failed: 0, nextCursor: cursor(2n) })
      .mockResolvedValueOnce({ scanned: 2, marked: 1, failed: 0, nextCursor: cursor(4n) })
      .mockResolvedValueOnce({ scanned: 1, marked: 1, failed: 0, nextCursor: cursor(5n) });
    const onMarked = vi.fn();
    const worker = createSlaBreachWorker(
      { markDueCycles },
      { now: () => at, batchSize: 2, maxBatchesPerPoll: 5, onMarked },
    );

    await expect(worker.runOnce()).resolves.toBe(4);

    expect(markDueCycles).toHaveBeenCalledTimes(3);
    for (const call of markDueCycles.mock.calls) expect(call[0]).toBe(at);
    expect(markDueCycles.mock.calls.map((call) => call[2])).toEqual([null, cursor(2n), cursor(4n)]);
    expect(onMarked).toHaveBeenCalledWith(4);
  });

  it("giới hạn catch-up theo số batch để một lần poll không chạy vô hạn", async () => {
    const markDueCycles = vi.fn().mockResolvedValue({ scanned: 10, marked: 10, failed: 0, nextCursor: cursor(10n) });
    const worker = createSlaBreachWorker({ markDueCycles }, { now: () => at, batchSize: 10, maxBatchesPerPoll: 3 });

    await expect(worker.runOnce()).resolves.toBe(30);
    expect(markDueCycles).toHaveBeenCalledTimes(3);
  });

  it("không chạy chồng hai lượt poll", async () => {
    let finish!: (result: { scanned: number; marked: number; failed: number; nextCursor: null }) => void;
    const markDueCycles = vi.fn(
      () => new Promise<{ scanned: number; marked: number; failed: number; nextCursor: null }>((resolve) => (finish = resolve)),
    );
    const worker = createSlaBreachWorker({ markDueCycles }, { now: () => at });

    const first = worker.runOnce();
    const second = worker.runOnce();
    expect(second).toBe(first);
    expect(markDueCycles).toHaveBeenCalledTimes(1);

    finish({ scanned: 0, marked: 0, failed: 0, nextCursor: null });
    await expect(first).resolves.toBe(0);
  });

  it("báo lỗi an toàn và cho phép lượt sau thử lại", async () => {
    const onError = vi.fn();
    const markDueCycles = vi.fn().mockRejectedValueOnce(new Error("private database detail"));
    const worker = createSlaBreachWorker({ markDueCycles }, { now: () => at, onError });

    await expect(worker.runOnce()).resolves.toBe(0);
    expect(onError).toHaveBeenCalledOnce();

    markDueCycles.mockResolvedValueOnce({ scanned: 0, marked: 0, failed: 0, nextCursor: null });
    await expect(worker.runOnce()).resolves.toBe(0);
    expect(markDueCycles).toHaveBeenCalledTimes(2);
  });

  it("tiếp tục sang batch sau lỗi một phần thay vì để ứng viên cũ làm nghẽn catch-up", async () => {
    const onError = vi.fn();
    const onMarked = vi.fn();
    const markDueCycles = vi
      .fn()
      .mockResolvedValueOnce({ scanned: 2, marked: 1, failed: 1, nextCursor: cursor(2n) })
      .mockResolvedValueOnce({ scanned: 1, marked: 1, failed: 0, nextCursor: cursor(3n) });
    const worker = createSlaBreachWorker(
      { markDueCycles },
      { now: () => at, batchSize: 2, onError, onMarked },
    );

    await expect(worker.runOnce()).resolves.toBe(2);
    expect(onError).toHaveBeenCalledOnce();
    expect(onMarked).toHaveBeenCalledWith(2);
    expect(markDueCycles).toHaveBeenCalledTimes(2);
    expect(markDueCycles.mock.calls.map((call) => call[2])).toEqual([null, cursor(2n)]);
  });

  it("quay cursor về đầu khi hết ứng viên để retry lỗi ở poll kế tiếp", async () => {
    const markDueCycles = vi
      .fn()
      .mockResolvedValueOnce({ scanned: 2, marked: 0, failed: 2, nextCursor: cursor(2n) })
      .mockResolvedValueOnce({ scanned: 0, marked: 0, failed: 0, nextCursor: null })
      .mockResolvedValueOnce({ scanned: 2, marked: 1, failed: 1, nextCursor: cursor(2n) })
      .mockResolvedValueOnce({ scanned: 0, marked: 0, failed: 0, nextCursor: null });
    const worker = createSlaBreachWorker(
      { markDueCycles },
      { now: () => at, batchSize: 2, maxBatchesPerPoll: 5, onError: vi.fn() },
    );

    await expect(worker.runOnce()).resolves.toBe(0);
    await expect(worker.runOnce()).resolves.toBe(1);
    expect(markDueCycles).toHaveBeenCalledTimes(4);
    expect(markDueCycles.mock.calls.map((call) => call[2])).toEqual([null, cursor(2n), null, cursor(2n)]);
  });

  it("giữ cursor sang poll sau khi chạm giới hạn batch, nên ứng viên lỗi phía trước không chặn ứng viên phía sau", async () => {
    const onError = vi.fn();
    const markDueCycles = vi
      .fn()
      .mockResolvedValueOnce({ scanned: 2, marked: 0, failed: 2, nextCursor: cursor(2n) })
      .mockResolvedValueOnce({ scanned: 2, marked: 0, failed: 2, nextCursor: cursor(4n) })
      .mockResolvedValueOnce({ scanned: 1, marked: 1, failed: 0, nextCursor: cursor(5n) })
      .mockResolvedValueOnce({ scanned: 0, marked: 0, failed: 0, nextCursor: null });
    const worker = createSlaBreachWorker(
      { markDueCycles },
      { now: () => at, batchSize: 2, maxBatchesPerPoll: 2, onError },
    );

    // Poll 1 dùng hết giới hạn batch trên toàn ứng viên lỗi: không được quay lại đầu ở poll 2.
    await expect(worker.runOnce()).resolves.toBe(0);
    expect(onError).toHaveBeenCalledOnce();
    // Poll 2 bắt đầu sau ứng viên cuối của poll 1 và xử lý được ứng viên phía sau.
    await expect(worker.runOnce()).resolves.toBe(1);
    // Hết ứng viên: poll 3 quay về đầu để retry các lỗi cũ.
    await expect(worker.runOnce()).resolves.toBe(0);

    expect(markDueCycles.mock.calls.map((call) => call[2])).toEqual([null, cursor(2n), cursor(4n), null]);
  });

  it("lỗi repository giữa poll giữ cursor đã tiến, poll sau tiếp tục từ đó", async () => {
    const onError = vi.fn();
    const markDueCycles = vi
      .fn()
      .mockResolvedValueOnce({ scanned: 2, marked: 2, failed: 0, nextCursor: cursor(2n) })
      .mockRejectedValueOnce(new Error("mất kết nối"))
      .mockResolvedValueOnce({ scanned: 0, marked: 0, failed: 0, nextCursor: null });
    const worker = createSlaBreachWorker(
      { markDueCycles },
      { now: () => at, batchSize: 2, maxBatchesPerPoll: 3, onError },
    );

    await expect(worker.runOnce()).resolves.toBe(0);
    expect(onError).toHaveBeenCalledOnce();
    await expect(worker.runOnce()).resolves.toBe(0);

    expect(markDueCycles.mock.calls.map((call) => call[2])).toEqual([null, cursor(2n), cursor(2n)]);
  });
});
