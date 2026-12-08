// Mức kiểm: vòng đời worker và cô lập lỗi theo ứng viên bằng fake Prisma. Không chạm DB.
// Rollback thật của MySQL chưa được chứng minh ở đây; xem test/db/sla-breach-worker.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { createSlaBreachRepository } from "../../src/modules/sla/sla-breach.repository.js";
import { createSlaBreachWorker } from "../../src/modules/sla/sla-breach-worker.js";

const EMPTY = { scanned: 0, marked: 0, failed: 0 };

describe("vòng đời createSlaBreachWorker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("start quét ngay, rồi quét mỗi chu kỳ; gọi start lần hai không tạo timer thứ hai", async () => {
    const markDueCycles = vi.fn().mockResolvedValue(EMPTY);
    const worker = createSlaBreachWorker({ markDueCycles }, { intervalMs: 1_000 });

    worker.start();
    worker.start();
    expect(markDueCycles).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(3_000);
    expect(markDueCycles).toHaveBeenCalledTimes(4);
    await worker.stop();
  });

  it("stop dừng timer: không quét thêm và start lại được", async () => {
    const markDueCycles = vi.fn().mockResolvedValue(EMPTY);
    const worker = createSlaBreachWorker({ markDueCycles }, { intervalMs: 1_000 });

    worker.start();
    await worker.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(markDueCycles).toHaveBeenCalledTimes(1);

    worker.start();
    expect(markDueCycles).toHaveBeenCalledTimes(2);
    await worker.stop();
  });

  it("stop chờ lượt đang chạy xong trước khi trả về", async () => {
    let finish!: (result: typeof EMPTY) => void;
    const markDueCycles = vi.fn(() => new Promise<typeof EMPTY>((resolve) => (finish = resolve)));
    const worker = createSlaBreachWorker({ markDueCycles }, { intervalMs: 1_000 });

    worker.start();
    let stopped = false;
    const stopping = worker.stop().then(() => (stopped = true));
    await Promise.resolve();
    expect(stopped).toBe(false);

    finish(EMPTY);
    await stopping;
    expect(stopped).toBe(true);
  });

  it("stop khi chưa start không lỗi", async () => {
    const worker = createSlaBreachWorker({ markDueCycles: vi.fn() });
    await expect(worker.stop()).resolves.toBeUndefined();
  });

  it("lỗi của một lượt không dừng timer", async () => {
    const onError = vi.fn();
    const markDueCycles = vi.fn().mockRejectedValueOnce(new Error("db")).mockResolvedValue(EMPTY);
    const worker = createSlaBreachWorker({ markDueCycles }, { intervalMs: 1_000, onError });

    worker.start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onError).toHaveBeenCalledOnce();
    expect(markDueCycles).toHaveBeenCalledTimes(2);
    await worker.stop();
  });
});

describe("repository khi ghi SLA_BREACHED thất bại", () => {
  it("rollback ứng viên lỗi và tiếp tục xử lý các ứng viên còn lại trong batch", async () => {
    const at = new Date("2026-12-08T12:00:00.000Z");
    const order: string[] = [];
    const failure = new Error("không ghi được event");
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ intakeStatus: "ACCEPTED", processingStatus: "OPEN" }])
        .mockResolvedValueOnce([{ id: "5" }])
        .mockResolvedValueOnce([{ intakeStatus: "ACCEPTED", processingStatus: "OPEN" }])
        .mockResolvedValueOnce([{ id: "6" }]),
      ticketSlaCycle: {
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValueOnce({
            id: 5n,
            slaType: "FIRST_RESPONSE",
            status: "ACTIVE",
            dueAt: new Date(at.getTime() - 60_000),
            completedAt: null,
            breachedAt: null,
          })
          .mockResolvedValueOnce({
            id: 6n,
            slaType: "FIRST_RESPONSE",
            status: "ACTIVE",
            dueAt: new Date(at.getTime() - 60_000),
            completedAt: null,
            breachedAt: null,
          }),
        updateMany: vi.fn(async () => (order.push("update"), { count: 1 })),
      },
      ticketEvent: {
        create: vi.fn(async ({ data }: { data: { ticketId: bigint } }) => {
          if (data.ticketId === 9n) {
            order.push("event");
            throw failure;
          }
          order.push("event-success");
          return {};
        }),
      },
    };
    const prisma = {
      ticketSlaCycle: {
        findMany: vi.fn().mockResolvedValue([
          { id: 5n, ticketId: 9n },
          { id: 6n, ticketId: 10n },
        ]),
      },
      $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<boolean>) => {
        try {
          return await callback(tx);
        } catch (error) {
          throw error;
        }
      }),
    } as unknown as Pick<PrismaClient, "$transaction" | "ticketSlaCycle">;

    const result = await createSlaBreachRepository(prisma).markDueCycles(at, 10);
    expect(result).toEqual({ scanned: 2, marked: 1, failed: 1 });
    expect(order).toEqual(["update", "event", "update", "event-success"]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it("worker ghi nhận lỗi batch-level an toàn và vẫn trả số thành công", async () => {
    const onError = vi.fn();
    const worker = createSlaBreachWorker(
      { markDueCycles: vi.fn().mockResolvedValue({ scanned: 2, marked: 1, failed: 1 }) },
      { onError },
    );
    await expect(worker.runOnce()).resolves.toBe(1);
    expect(onError).toHaveBeenCalledWith();
  });
});
