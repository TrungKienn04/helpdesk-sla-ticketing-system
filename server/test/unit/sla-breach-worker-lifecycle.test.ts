// Mức kiểm: vòng đời worker và cô lập lỗi theo ứng viên bằng fake Prisma. Không chạm DB.
// Rollback thật của MySQL chưa được chứng minh ở đây; xem test/db/sla-breach-worker.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { createSlaBreachRepository } from "../../src/modules/sla/sla-breach.repository.js";
import { createSlaBreachWorker } from "../../src/modules/sla/sla-breach-worker.js";

const EMPTY = { scanned: 0, marked: 0, failed: 0, nextCursor: null };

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
    const dueAt = new Date(at.getTime() - 60_000);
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
            dueAt,
            completedAt: null,
            breachedAt: null,
          })
          .mockResolvedValueOnce({
            id: 6n,
            slaType: "FIRST_RESPONSE",
            status: "ACTIVE",
            dueAt,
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
          { id: 5n, ticketId: 9n, dueAt },
          { id: 6n, ticketId: 10n, dueAt },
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
    expect(result).toEqual({ scanned: 2, marked: 1, failed: 1, nextCursor: { dueAt, id: 6n } });
    expect(order).toEqual(["update", "event", "update", "event-success"]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it("repository pages after the last scanned dueAt/id so persistent failures cannot pin the first batch", async () => {
    const at = new Date("2026-12-08T12:00:00.000Z");
    const dueAt = new Date(at.getTime() - 60_000);
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([{ id: 5n, ticketId: 9n, dueAt }, { id: 6n, ticketId: 10n, dueAt }])
      .mockResolvedValueOnce([]);
    const prisma = {
      ticketSlaCycle: { findMany },
      $transaction: vi.fn(),
    } as unknown as Pick<PrismaClient, "$transaction" | "ticketSlaCycle">;
    const repo = createSlaBreachRepository(prisma);

    const first = await repo.markDueCycles(at, 2);
    expect(first.nextCursor).toEqual({ dueAt, id: 6n });
    await repo.markDueCycles(at, 2, first.nextCursor);

    const cursorFilter = findMany.mock.calls[1]?.[0]?.where.AND?.[1];
    expect(cursorFilter).toEqual({
      OR: [{ dueAt: { gt: dueAt } }, { dueAt, id: { gt: 6n } }],
    });
  });

  it("worker ghi nhận lỗi batch-level an toàn và vẫn trả số thành công", async () => {
    const onError = vi.fn();
    const at = new Date("2026-12-08T12:00:00.000Z");
    const worker = createSlaBreachWorker(
      { markDueCycles: vi.fn().mockResolvedValue({ scanned: 2, marked: 1, failed: 1, nextCursor: { dueAt: at, id: 2n } }) },
      { onError },
    );
    await expect(worker.runOnce()).resolves.toBe(1);
    expect(onError).toHaveBeenCalledWith();
  });
});

describe("worker nối với repository qua nhiều poll", () => {
  it("ứng viên lỗi dai dẳng phía trước không chặn ứng viên phía sau và được thử lại sau khi quét hết", async () => {
    const at = new Date("2026-12-08T12:00:00.000Z");
    const early = new Date(at.getTime() - 120_000);
    const late = new Date(at.getTime() - 60_000);
    // Đã sắp theo dueAt rồi id, đúng thứ tự repository yêu cầu.
    const rows = [
      { id: 1n, ticketId: 11n, dueAt: early },
      { id: 2n, ticketId: 12n, dueAt: early },
      { id: 3n, ticketId: 13n, dueAt: early },
      { id: 4n, ticketId: 14n, dueAt: late },
      { id: 5n, ticketId: 15n, dueAt: late },
      { id: 6n, ticketId: 16n, dueAt: late },
    ];
    const failing = new Set([11n, 12n]);
    let current: bigint[] = [];

    type KeysetFilter = { OR: [{ dueAt: { gt: Date } }, { dueAt: Date; id: { gt: bigint } }] };
    const findMany = vi.fn(async (args: { take: number; where: { AND: unknown[] } }) => {
      const after = args.where.AND[1] as KeysetFilter | undefined;
      const rest = after
        ? rows.filter(
            (row) =>
              row.dueAt.getTime() > after.OR[0].dueAt.gt.getTime() ||
              (row.dueAt.getTime() === after.OR[1].dueAt.getTime() && row.id > after.OR[1].id.gt),
          )
        : rows;
      return rest.slice(0, args.take);
    });
    // Lần khóa ticket là truy vấn thô đầu tiên của mỗi ứng viên. Trả rỗng nghĩa là bỏ qua mà không lỗi.
    const tx = {
      $queryRaw: vi.fn(async (_strings: TemplateStringsArray, ticketId: bigint) => {
        current.push(ticketId);
        if (failing.has(ticketId)) throw new Error("lỗi dai dẳng");
        return [];
      }),
    };
    const prisma = {
      ticketSlaCycle: { findMany },
      $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<boolean>) => callback(tx)),
    } as unknown as Pick<PrismaClient, "$transaction" | "ticketSlaCycle">;
    const worker = createSlaBreachWorker(createSlaBreachRepository(prisma), {
      now: () => at,
      batchSize: 2,
      maxBatchesPerPoll: 1,
      onError: vi.fn(),
    });

    const attemptsPerPoll: bigint[][] = [];
    for (let poll = 0; poll < 5; poll += 1) {
      current = [];
      await worker.runOnce();
      attemptsPerPoll.push(current);
    }

    expect(attemptsPerPoll).toEqual([[11n, 12n], [13n, 14n], [15n, 16n], [], [11n, 12n]]);
    expect(findMany.mock.calls.every((call) => call[0].take === 2)).toBe(true);
  });
});
