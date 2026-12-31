import { availableParallelism } from "node:os";

/**
 * Run async work with a bounded number of in-flight tasks while preserving
 * input order. If one task fails, remaining workers finish their current item
 * before the first error is rethrown, so callers can safely clean up staging.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<R> | R,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  const concurrency = Math.max(
    1,
    Math.min(items.length, Math.floor(limit) || 1),
  );
  if (concurrency === 1) {
    for (let index = 0; index < items.length; index++) {
      results[index] = await run(items[index], index);
    }
    return results;
  }

  let nextIndex = 0;
  let firstError: unknown;
  const workers = Array.from({ length: concurrency }, async () => {
    while (firstError === undefined) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = await run(items[index], index);
      } catch (err) {
        firstError ??= err;
        return;
      }
    }
  });
  await Promise.all(workers);
  if (firstError !== undefined) throw firstError;
  return results;
}

export function defaultConcurrency(maximum = 16): number {
  return Math.max(1, Math.min(maximum, availableParallelism() * 2));
}

export function cpuConcurrency(maximum = 8): number {
  const configured = Number(process.env.BUILD_WORKERS);
  if (Number.isInteger(configured) && configured > 0)
    return Math.min(configured, maximum);
  return Math.max(1, Math.min(maximum, availableParallelism()));
}
