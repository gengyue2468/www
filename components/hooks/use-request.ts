export interface TaskHost {
  controller: AbortController | null;
}

export interface TaskContext {
  isCurrent(): boolean;
}

export interface TaskOptions<T> {
  request(signal: AbortSignal): Promise<T>;
  onStart?(): void;
  onSuccess?(data: T, context: TaskContext): void | Promise<void>;
  onError?(error: unknown, context: TaskContext): void;
  onFinally?(): void;
  canStart?(): boolean;
}

export interface Task {
  readonly active: boolean;
  run<T>(options: TaskOptions<T>): Promise<T | undefined>;
  cancel(): void;
}

/**
 * Global abortable request task hook.
 * Ties per-request AbortControllers to the host lifecycle, prevents duplicate
 * concurrent runs, and ignores stale success/error/finally callbacks.
 */
export function useRequest(host: TaskHost): Task {
  let version = 0;
  let current: AbortController | null = null;

  const cancel = () => {
    version += 1;
    current?.abort();
    current = null;
  };

  const run = async <T>(options: TaskOptions<T>): Promise<T | undefined> => {
    const controller = host.controller;
    if (current || !controller || controller.signal.aborted) return undefined;
    if (options.canStart && !options.canStart()) return undefined;
    const request = new AbortController();
    const token = ++version;
    const abort = () => request.abort();
    controller.signal.addEventListener("abort", abort, { once: true });
    current = request;
    const isCurrent = () =>
      !request.signal.aborted &&
      host.controller === controller &&
      version === token;
    const context: TaskContext = { isCurrent };
    try {
      options.onStart?.();
      const data = await options.request(request.signal);
      if (!isCurrent()) return undefined;
      await options.onSuccess?.(data, context);
      return data;
    } catch (error) {
      if (!isCurrent()) return undefined;
      options.onError?.(error, context);
      return undefined;
    } finally {
      controller.signal.removeEventListener("abort", abort);
      if (current === request) {
        current = null;
        if (isCurrent()) options.onFinally?.();
      }
    }
  };

  return {
    get active() {
      return current !== null;
    },
    run,
    cancel,
  };
}
