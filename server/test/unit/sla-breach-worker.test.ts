import { describe, expect, it, vi } from "vitest";

import { createSlaBreachWorker } from "../../src/modules/sla/sla-breach-worker.js";

describe("createSlaBreachWorker", () => {
  const at = new Date("2026-12-08T12:00:00.000Z");

  it("quét tiếp các batch đầy đủ trong cùng một lượt và dùng cùng mốc thời gian", async () => {
    const markDueCycles = vi
      .fn()
      .mockResolvedValueOnce({ scanned: 2, marked: 2, failed: 0 })
      .mockResolvedValueOnce({ scanned: 2, marked: 1, failed: 0 })
      .mockResolvedValueOnce({ scanned: 1, marked: 1, failed: 0 });
    const onMarked = vi.fn();
    const worker = createSlaBreachWorker(
      { markDueCycles },
      { now: () => at, batchSize: 2, maxBatchesPerPoll: 5, onMarked },
    );

    await expect(worker.runOnce()).resolves.toBe(4);

    expect(markDueCycles).toHaveBeenCalledTimes(3);
    for (const call of markDueCycles.mock.calls) expect(call[0]).toBe(at);
    expect(onMarked).toHaveBeenCalledWith(4);
  });

  it("giới hạn catch-up theo số batch để một lần poll không chạy vô hạn", async () => {
    const markDueCycles = vi.fn().mockResolvedValue({ scanned: 10, marked: 10, failed: 0 });
    const worker = createSlaBreachWorker({ markDueCycles }, { now: () => at, batchSize: 10, maxBatchesPerPoll: 3 });

    await expect(worker.runOnce()).resolves.toBe(30);
    expect(markDueCycles).toHaveBeenCalledTimes(3);
  });

  it("không chạy chồng hai lượt poll", async () => {
    let finish!: (result: { scanned: number; marked: number; failed: number }) => void;
    const markDueCycles = vi.fn(
      () => new Promise<{ scanned: number; marked: number; failed: number }>((resolve) => (finish = resolve)),
    );
    const worker = createSlaBreachWorker({ markDueCycles }, { now: () => at });

    const first = worker.runOnce();
    const second = worker.runOnce();
    expect(second).toBe(first);
    expect(markDueCycles).toHaveBeenCalledTimes(1);

    finish({ scanned: 0, marked: 0, failed: 0 });
    await expect(first).resolves.toBe(0);
  });

  it("báo lỗi an toàn và cho phép lượt sau thử lại", async () => {
    const onError = vi.fn();
    const markDueCycles = vi.fn().mockRejectedValueOnce(new Error("private database detail"));
    const worker = createSlaBreachWorker({ markDueCycles }, { now: () => at, onError });

    await expect(worker.runOnce()).resolves.toBe(0);
    expect(onError).toHaveBeenCalledOnce();

    markDueCycles.mockResolvedValueOnce({ scanned: 0, marked: 0, failed: 0 });
    await expect(worker.runOnce()).resolves.toBe(0);
    expect(markDueCycles).toHaveBeenCalledTimes(2);
  });

  it("báo lỗi một phần nhưng vẫn hoàn tất batch và giữ số chu kỳ đã đánh dấu", async () => {
    const onError = vi.fn();
    const onMarked = vi.fn();
    const worker = createSlaBreachWorker(
      { markDueCycles: vi.fn().mockResolvedValue({ scanned: 3, marked: 2, failed: 1 }) },
      { now: () => at, onError, onMarked },
    );

    await expect(worker.runOnce()).resolves.toBe(2);
    expect(onError).toHaveBeenCalledOnce();
    expect(onMarked).toHaveBeenCalledWith(2);
  });

  it("dừng catch-up khi batch lỗi hoàn toàn để không thử lặp cùng ứng viên trong một lượt", async () => {
    const markDueCycles = vi.fn().mockResolvedValue({ scanned: 10, marked: 0, failed: 10 });
    const worker = createSlaBreachWorker(
      { markDueCycles },
      { now: () => at, batchSize: 10, maxBatchesPerPoll: 5 },
    );

    await expect(worker.runOnce()).resolves.toBe(0);
    expect(markDueCycles).toHaveBeenCalledOnce();
  });

  it("sau batch lỗi một phần, chỉ thử lại chu kỳ lỗi ở lượt poll kế tiếp", async () => {
    const markDueCycles = vi
      .fn()
      .mockResolvedValueOnce({ scanned: 2, marked: 1, failed: 1 })
      .mockResolvedValueOnce({ scanned: 1, marked: 1, failed: 0 });
    const worker = createSlaBreachWorker(
      { markDueCycles },
      { now: () => at, batchSize: 2, maxBatchesPerPoll: 5, onError: vi.fn() },
    );

    await expect(worker.runOnce()).resolves.toBe(1);
    expect(markDueCycles).toHaveBeenCalledOnce();

    await expect(worker.runOnce()).resolves.toBe(1);
    expect(markDueCycles).toHaveBeenCalledTimes(2);
  });
});
