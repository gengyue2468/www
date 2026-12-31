export interface MediaHandle {
  readonly matches: boolean;
  disconnect(): void;
}

/** Global matchMedia subscription helper with legacy listener fallback. */
export function useMedia(
  query: string,
  onChange?: (matches: boolean) => void,
  signal?: AbortSignal,
): MediaHandle | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return null;
  const media = window.matchMedia(query);
  let disposed = false;
  const listener = (event: MediaQueryListEvent) => {
    if (!disposed) onChange?.(event.matches);
  };
  if (typeof media.addEventListener === "function")
    media.addEventListener("change", listener);
  else media.addListener?.(listener);

  const disconnect = () => {
    if (disposed) return;
    disposed = true;
    if (typeof media.removeEventListener === "function")
      media.removeEventListener("change", listener);
    else media.removeListener?.(listener);
  };

  if (signal) {
    if (signal.aborted) disconnect();
    else signal.addEventListener("abort", disconnect, { once: true });
  }

  return {
    get matches() {
      return media.matches;
    },
    disconnect,
  };
}
