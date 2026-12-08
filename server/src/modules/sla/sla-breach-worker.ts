import type { SlaBreachBatchResult, SlaBreachRepository } from "./sla-breach.repository.js";

export const SLA_BREACH_POLL_INTERVAL_MS = 30_000;
const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCHES_PER_POLL = 5;

export interface SlaBreachWorkerOptions {
  now?: () => Date;
  intervalMs?: number;
  batchSize?: number;
  maxBatchesPerPoll?: number;
  onMarked?: (count: number) => void;
  onError?: () => void;
}

export function createSlaBreachWorker(
  repository: SlaBreachRepository,
  options: SlaBreachWorkerOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const intervalMs = options.intervalMs ?? SLA_BREACH_POLL_INTERVAL_MS;
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const maxBatchesPerPoll = options.maxBatchesPerPoll ?? MAX_BATCHES_PER_POLL;
  const onMarked = options.onMarked ?? ((count) => console.info(`Đã ghi nhận ${count} chu kỳ SLA quá hạn.`));
  const onError = options.onError ?? (() => console.error("Không quét được SLA quá hạn; sẽ thử lại ở chu kỳ kế tiếp."));

  let timer: ReturnType<typeof setInterval> | undefined;
  let inFlight: Promise<number> | undefined;

  const runOnce = (): Promise<number> => {
    if (inFlight) return inFlight;

    inFlight = (async () => {
      const at = now();
      let marked = 0;
      let failed = 0;
      for (let batch = 0; batch < maxBatchesPerPoll; batch += 1) {
        const result: SlaBreachBatchResult = await repository.markDueCycles(at, batchSize);
        marked += result.marked;
        failed += result.failed;
        // Candidate lỗi đã rollback; để lượt poll kế tiếp thử lại thay vì chọn lại nó trong catch-up batch này.
        if (result.failed > 0) break;
        if (result.scanned < batchSize) break;
      }
      if (failed > 0) onError();
      if (marked > 0) onMarked(marked);
      return marked;
    })()
      .catch(() => {
        onError();
        return 0;
      })
      .finally(() => {
        inFlight = undefined;
      });

    return inFlight;
  };

  return {
    runOnce,
    start() {
      if (timer) return;
      void runOnce();
      timer = setInterval(() => void runOnce(), intervalMs);
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      await inFlight;
    },
  };
}
