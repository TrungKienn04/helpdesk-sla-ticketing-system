// Nơi duy nhất giữ công thức lựa chọn SLA (docs/04 mục 4.2, docs/05 mục 4).
export const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export type Priority = (typeof PRIORITIES)[number];

// 41 mức nguyên từ −20 đến +20, bước 1, tăng dần, gồm cả 0 (docs/03 mục 8.2, docs/05 mục 4).
export const MIN_ADJUSTMENT_PERCENT = -20;
export const MAX_ADJUSTMENT_PERCENT = 20;
export const ADJUSTMENT_PERCENTS: readonly number[] = Array.from(
  { length: MAX_ADJUSTMENT_PERCENT - MIN_ADJUSTMENT_PERCENT + 1 },
  (_, index) => MIN_ADJUSTMENT_PERCENT + index,
);

export interface SlaOption {
  adjustmentPercent: number;
  targetMinutes: number;
}

export interface SlaTargets {
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
}

export interface SlaOptions {
  priority: Priority;
  defaults: SlaTargets;
  options: {
    firstResponseMinutes: SlaOption[];
    resolutionMinutes: SlaOption[];
  };
}

// Làm tròn nửa lên đến phút nguyên, tối thiểu 1: max(1, floor((base × (100 + p) + 50) / 100)).
export function targetMinutesFor(baseMinutes: number, percent: number): number {
  return Math.max(1, Math.floor((baseMinutes * (100 + percent) + 50) / 100));
}

// Giữ đủ 41 mục, kể cả khi nhiều mức cho cùng targetMinutes sau làm tròn.
export function buildOptions(baseMinutes: number): SlaOption[] {
  return ADJUSTMENT_PERCENTS.map((adjustmentPercent) => ({
    adjustmentPercent,
    targetMinutes: targetMinutesFor(baseMinutes, adjustmentPercent),
  }));
}

export function isAllowedTarget(baseMinutes: number, minutes: number): boolean {
  return buildOptions(baseMinutes).some((option) => option.targetMinutes === minutes);
}
