// Keep the next permitted start across pin/resume and visibility changes.
export function playbackSchedule(intervalMs: number) {
  const interval = Math.max(5000, intervalMs);
  let next = 0,
    failures = 0;
  return {
    wait(now: number, cooldown: number) {
      return Math.max(0, next - now, cooldown);
    },
    started(now: number) {
      next = now + interval;
    },
    succeeded() {
      failures = 0;
    },
    failed(now: number) {
      failures++;
      next = now + Math.max(interval, Math.min(120000, 5000 * 2 ** failures));
      return failures;
    },
  };
}
