export interface PollHandle {
  schedule(delay: number): void;
  cancel(): void;
}

/** Global single-shot polling timer used by page refresh loops. */
export function usePoll(run: () => void | Promise<void>): PollHandle {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return {
    schedule(delay: number) {
      cancel();
      const ms = Math.min(
        Math.max(0, Number.isFinite(delay) ? delay : 0),
        2_147_483_647,
      );
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, ms);
    },
    cancel,
  };
}
