/**
 * Pure trailing coalescer for remote CRDT/Yjs bursts.
 * Collapses rapid remote notifications into one trailing callback while letting local writes flush immediately.
 */
export interface CoalescedScheduler {
  schedule: () => void;
  flush: () => void;
  cancel: () => void;
  isPending: () => boolean;
}

export const createCoalescedScheduler = (
  delayMs: number,
  run: () => void,
): CoalescedScheduler => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    run();
  };
  const cancel = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const schedule = () => {
    if (timer !== undefined) return;
    timer = setTimeout(flush, delayMs);
  };
  return { schedule, flush, cancel, isPending: () => timer !== undefined };
};
