/** Per-item purchase statistics derived from the event log (#87). */
export interface PurchaseStats {
  timesBought: number;
  lastBoughtAt: string | null;
  /** Median days between consecutive purchases; null below two purchases. */
  medianIntervalDays: number | null;
}

const DAY_MS = 86_400_000;

export function purchaseStats(times: Date[]): PurchaseStats {
  if (times.length === 0) {
    return { timesBought: 0, lastBoughtAt: null, medianIntervalDays: null };
  }
  const sorted = [...times].sort((a, b) => a.getTime() - b.getTime());
  const last = sorted[sorted.length - 1] as Date;
  let median: number | null = null;
  if (sorted.length > 1) {
    const intervals = sorted
      .slice(1)
      .map((date, index) => (date.getTime() - (sorted[index] as Date).getTime()) / DAY_MS)
      .sort((a, b) => a - b);
    const mid = Math.floor(intervals.length / 2);
    const raw =
      intervals.length % 2 === 1
        ? (intervals[mid] as number)
        : ((intervals[mid - 1] as number) + (intervals[mid] as number)) / 2;
    median = Math.round(raw * 10) / 10;
  }
  return {
    timesBought: sorted.length,
    lastBoughtAt: last.toISOString(),
    medianIntervalDays: median,
  };
}
