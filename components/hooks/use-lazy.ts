/** Global retryable lazy-module loader used by placeholder-injected chunks. */
export function createLazy<T>(loader: () => Promise<T>): () => Promise<T> {
  let modulePromise: Promise<T> | null = null;
  return () => {
    if (!modulePromise) {
      modulePromise = loader().catch((error) => {
        modulePromise = null;
        throw error;
      });
    }
    return modulePromise;
  };
}
