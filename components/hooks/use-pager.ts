export interface PagerOptions {
  selector: string;
  rootMargin?: string;
  getController(): AbortController | null;
  query(selector: string): Element | null;
  canLoad(): boolean;
  load(): void;
}

export interface Pager {
  setup(controller?: AbortController | null): void;
  observe(): void;
  unobserve(): void;
  disconnect(): void;
}

/**
 * Global infinite-scroll sentinel observer with a scroll/resize fallback when
 * IntersectionObserver is unavailable.
 */
export function usePager(options: PagerOptions): Pager {
  let observer: IntersectionObserver | null = null;
  let controller: AbortController | null = null;
  let listenerController: AbortController | null = null;
  let checkScroll: (() => void) | null = null;
  let frame: number | null = null;

  const unobserve = () => {
    observer?.disconnect();
  };

  const clearFrame = () => {
    if (frame != null) cancelAnimationFrame(frame);
    frame = null;
  };

  const disconnect = () => {
    unobserve();
    observer = null;
    clearFrame();
    checkScroll = null;
    listenerController?.abort();
    listenerController = null;
    controller = null;
  };

  const setup = (active = options.getController()) => {
    disconnect();
    controller = active;
    listenerController = new AbortController();
    if (typeof IntersectionObserver === "function") {
      observer = new IntersectionObserver(
        (entries) => {
          if (options.getController() !== controller) return;
          if (
            options.canLoad() &&
            entries.some((entry) => entry.isIntersecting)
          )
            options.load();
        },
        { rootMargin: options.rootMargin || "600px 0px" },
      );
    } else if (active) {
      checkScroll = () => {
        if (frame != null) return;
        frame = requestAnimationFrame(() => {
          frame = null;
          const sentinel = options.query(
            options.selector,
          ) as HTMLElement | null;
          if (
            options.getController() !== controller ||
            !sentinel ||
            sentinel.hidden ||
            !options.canLoad()
          )
            return;
          if (sentinel.getBoundingClientRect().top <= window.innerHeight + 600)
            options.load();
        });
      };
      window.addEventListener("scroll", checkScroll, {
        passive: true,
        signal: listenerController.signal,
      });
      window.addEventListener("resize", checkScroll, {
        signal: listenerController.signal,
      });
    }
  };

  const observe = () => {
    unobserve();
    if (!options.getController()) return;
    const sentinel = options.query(options.selector) as HTMLElement | null;
    if (!sentinel || sentinel.hidden) return;
    if (observer) observer.observe(sentinel);
    else if (checkScroll) checkScroll();
  };

  return { setup, observe, unobserve, disconnect };
}
