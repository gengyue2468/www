import { apiUrl } from "../lib/api.ts";
import { errorDetail } from "../lib/error.ts";
import { notifyError } from "../lib/toast.ts";

(() => {
  const tagName = "isso-comments";
  if (customElements.get(tagName)) return;

  type CapWidget = HTMLElement & { reset?: () => void };
  interface CapGate extends HTMLDivElement {
    capMessage: HTMLParagraphElement;
    capToken: string | null;
  }
  interface PendingSubmission {
    gate: CapGate;
    widget: CapWidget;
    message: HTMLParagraphElement;
    token: string | null;
  }
  interface CapEventDetail {
    token?: unknown;
    message?: unknown;
    error?: unknown;
  }

  const scripts = new Map<string, Promise<void>>();
  let pendingSubmission: PendingSubmission | null = null;
  let transportInstalled = false;

  // Isso sends JSON with XMLHttpRequest rather than submitting the widget's form field.
  function installCommentTransport(endpoint: string | undefined) {
    if (transportInstalled || !endpoint) return;
    const upstream = new URL(endpoint, document.baseURI);
    const newPath = `${upstream.pathname.replace(/\/+$/, "")}/new`;
    const rawOpen = XMLHttpRequest.prototype.open as (
      ...args: unknown[]
    ) => void;
    const rawSend = XMLHttpRequest.prototype.send as (
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ) => void;
    const requests = new WeakSet<XMLHttpRequest>();
    XMLHttpRequest.prototype.open = function (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      ...args: unknown[]
    ) {
      const target = new URL(String(url), document.baseURI);
      const isComment =
        String(method).toUpperCase() === "POST" &&
        target.origin === upstream.origin &&
        target.pathname === newPath;
      requests.delete(this);
      if (isComment) {
        requests.add(this);
        const path = `/isso/new${target.search}`;
        const rewritten =
          location.origin === "https://www.gengyue.dev" ? path : apiUrl(path);
        return rawOpen.call(this, method, rewritten, ...args);
      }
      return rawOpen.call(this, method, url, ...args);
    } as XMLHttpRequest["open"];
    XMLHttpRequest.prototype.send = function (
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ) {
      if (!requests.has(this)) return rawSend.call(this, body);
      requests.delete(this);
      const submission = pendingSubmission;
      pendingSubmission = null;
      if (submission?.token)
        this.setRequestHeader("X-Cap-Token", submission.token);
      if (submission) {
        submission.token = null;
        submission.gate.dataset.state = "required";
        submission.widget.reset?.();
        this.addEventListener(
          "loadend",
          () => {
            if (this.status >= 200 && this.status < 300) return;
            let payload: unknown = null;
            try {
              payload = JSON.parse(this.responseText);
            } catch {
              /* Isso or a proxy may return non-JSON. */
            }
            const error =
              payload &&
              typeof payload === "object" &&
              "error" in payload &&
              typeof payload.error === "string"
                ? payload.error
                : "";
            const uncertain =
              this.status === 502 ||
              this.status === 0 ||
              (this.status >= 500 && error !== "captcha_unavailable");
            const tooLarge = error === "body_too_large" || this.status === 413;
            const capUnavailable =
              error === "captcha_unavailable" || this.status === 503;
            submission.message.textContent = uncertain
              ? "评论提交结果不确定，请先刷新评论确认是否已发表，再重新验证。"
              : tooLarge
                ? "评论过长，请缩短后重新验证。"
                : capUnavailable
                  ? "验证服务暂时不可用，请稍后重新验证。"
                  : "提交失败，请重新验证后再试。";
            const detail =
              errorDetail(payload) || this.responseText?.trim() || "";
            const rawDetail = `HTTP ${this.status}${detail ? `: ${detail}` : ""}`;
            notifyError(
              uncertain
                ? "Comment status uncertain. Please refresh."
                : tooLarge
                  ? "Comment is too long."
                  : capUnavailable
                    ? "Verification unavailable. Try again later."
                    : "Failed to post comment.",
              rawDetail,
            );
          },
          { once: true },
        );
      }
      return rawSend.call(this, body);
    } as XMLHttpRequest["send"];
    transportInstalled = true;
  }

  function loadScript(
    src: string | undefined,
    attributes: Record<string, string | undefined> = {},
  ): Promise<void> {
    if (!src) return Promise.reject(new Error("Missing script URL"));
    const existing = scripts.get(src);
    if (existing) return existing;

    const promise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      for (const [name, value] of Object.entries(attributes)) {
        if (typeof value === "string") script.setAttribute(name, value);
      }
      script.addEventListener("load", () => resolve(), { once: true });
      script.addEventListener(
        "error",
        () => reject(new Error(`Could not load ${src}`)),
        { once: true },
      );
      document.head.append(script);
    });

    const tracked = promise.catch((error: unknown) => {
      scripts.delete(src);
      throw error;
    });
    scripts.set(src, tracked);
    return tracked;
  }

  class IssoComments extends HTMLElement {
    controller: AbortController | null = null;
    thread: HTMLElement | null = null;
    loaded = false;
    loading: Promise<void | null> | null = null;
    threadObserver: MutationObserver | null = null;
    capLoaded = false;
    capLoading: Promise<void> | null = null;

    connectedCallback() {
      if (this.controller) return;

      this.thread = this.querySelector<HTMLElement>("#isso-thread");
      if (!this.thread) return;

      const controller = new AbortController();
      this.controller = controller;
      if (this.dataset.capEnabled) {
        installCommentTransport(this.dataset.issoEndpoint);
        void this.loadCap();
      }

      if (this.loaded) {
        this.observeThread();
        return;
      }
      if (this.loading) {
        void this.loading.then(() => {
          if (this.controller === controller && this.loaded)
            this.observeThread();
        });
        return;
      }

      void this.loadComments();
    }

    disconnectedCallback() {
      this.controller?.abort();
      this.threadObserver?.disconnect();
      this.controller = null;
      this.threadObserver = null;
    }

    async loadComments(): Promise<void | null> {
      if (this.loaded || this.loading) return this.loading;

      const controller = this.controller;
      this.loading = this.loadIsso()
        .then(() => {
          this.loaded = true;
          if (this.controller !== controller) return;
          this.observeThread();
        })
        .catch((error: unknown) => {
          console.error("Isso comments could not be loaded:", error);
          notifyError("Failed to load comments.", error);
        })
        .finally(() => {
          this.loading = null;
        });

      return this.loading;
    }

    async loadIsso() {
      const attributes: Record<string, string | undefined> = {
        "data-isso": this.dataset.issoEndpoint,
        "data-isso-css": "false",
        "data-isso-lang": "zh_CN",
        "data-isso-sorting": "newest",
        "data-isso-avatar": "false",
        "data-isso-vote": "true",
        "data-isso-page-author-hashes": this.dataset.issoPageAuthorHashes,
        "data-isso-comment-page-author-suffix-text-zh-cn": "Owner",
      };
      await loadScript(this.dataset.issoScript, attributes);
    }

    observeThread() {
      const thread = this.thread;
      if (this.threadObserver || !this.controller || !thread) return;
      const options = { signal: this.controller.signal };
      const refresh = () => {
        this.enhanceVotes();
        this.sortComments();
        this.updateCount();
        this.bindPostboxes();
      };

      this.threadObserver = new MutationObserver(refresh);
      this.threadObserver.observe(thread, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      const triggerCap = () => {
        if (this.dataset.capEnabled && !this.capLoaded) void this.loadCap();
      };
      thread.addEventListener("pointerdown", triggerCap, options);
      thread.addEventListener("focusin", triggerCap, options);
      thread.addEventListener(
        "click",
        (event) => this.handleSubmitClick(event),
        { ...options, capture: true },
      );
      refresh();
    }

    bindPostboxes() {
      const thread = this.thread;
      if (!this.capLoaded || !thread) return;
      thread
        .querySelectorAll<HTMLElement>(".isso-postbox")
        .forEach((postbox) => this.mountCap(postbox));
    }

    async loadCap() {
      if (!this.dataset.capEnabled || this.capLoaded) return;
      if (!this.capLoading) {
        this.capLoading = loadScript(this.dataset.capScript)
          .then(() => {
            this.capLoaded = true;
            this.bindPostboxes();
          })
          .catch((error: unknown) => {
            console.error("CAP could not be loaded:", error);
            notifyError("Failed to load verification.", error);
          })
          .finally(() => {
            this.capLoading = null;
          });
      }
      return this.capLoading;
    }

    mountCap(postbox: HTMLElement) {
      if (postbox.dataset.capMounted === "true") return;
      const textareaWrapper = postbox.querySelector<HTMLElement>(
        ".isso-textarea-wrapper",
      );
      if (!textareaWrapper) return;
      postbox.dataset.capMounted = "true";

      const gate = document.createElement("div") as CapGate;
      gate.className = "isso-cap-gate";
      gate.dataset.state = "required";
      gate.setAttribute("role", "group");
      gate.setAttribute("aria-label", "发布前人机验证");

      const widget = document.createElement("cap-widget") as CapWidget;
      widget.setAttribute("required", "");
      widget.setAttribute(
        "data-cap-api-endpoint",
        this.dataset.capEndpoint || "",
      );
      widget.setAttribute("data-cap-disable-haptics", "");
      const message = document.createElement("p");
      message.className = "isso-cap-message";
      message.setAttribute("role", "status");
      gate.append(widget);
      textareaWrapper.append(gate);
      textareaWrapper.after(message);
      gate.capMessage = message;
      gate.capToken = null;

      widget.addEventListener("solve", (event) => {
        const detail = (event as unknown as CustomEvent<CapEventDetail>).detail;
        gate.capToken = typeof detail?.token === "string" ? detail.token : null;
        gate.dataset.state = gate.capToken ? "solved" : "required";
      });
      widget.addEventListener("reset", () => {
        gate.capToken = null;
        gate.dataset.state = "required";
      });
      widget.addEventListener("error", (event) => {
        const detail = (event as unknown as CustomEvent<CapEventDetail>).detail;
        gate.capToken = null;
        gate.dataset.state = "required";
        notifyError(
          "Verification failed. Please retry.",
          detail?.message || detail?.error || "CAP widget error",
        );
      });
    }

    handleSubmitClick(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || target.type !== "submit")
        return;

      const postbox = target.closest<HTMLElement>(".isso-postbox");
      if (!postbox) return;

      const textarea = postbox.querySelector<HTMLElement>(".isso-textarea");
      if (textarea) {
        const text = (
          textarea instanceof HTMLTextAreaElement
            ? textarea.value
            : textarea.textContent || ""
        ).trim();
        if (text.length < 3) {
          event.preventDefault();
          event.stopPropagation();
          textarea.focus?.();
          notifyError("Comment must be at least 3 characters.");
          return;
        }
      }

      if (!this.dataset.capEnabled) return;
      const gate = postbox.querySelector<CapGate>(".isso-cap-gate");
      if (gate?.dataset.state === "solved" && gate.capToken) {
        const widget = gate.querySelector<CapWidget>("cap-widget");
        if (!widget) return;
        gate.capMessage.textContent = "";
        const submission: PendingSubmission = {
          gate,
          widget,
          message: gate.capMessage,
          token: gate.capToken,
        };
        pendingSubmission = submission;
        setTimeout(() => {
          if (pendingSubmission === submission) pendingSubmission = null;
        }, 0);
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      void this.loadCap().then(() => {
        postbox
          .querySelector(".isso-cap-gate")
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }

    enhanceVotes() {
      const thread = this.thread;
      if (!thread) return;
      thread
        .querySelectorAll<HTMLElement>(".isso-comment-footer")
        .forEach((footer) => {
          const score = footer.querySelector<HTMLElement>(
            ":scope > .isso-votes",
          );
          const upvote = footer.querySelector<HTMLElement>(
            ":scope > .isso-upvote",
          );
          if (!score || !upvote) return;

          footer.querySelector(":scope > .isso-downvote")?.remove();
          if (upvote.dataset.voteIcon !== "true") {
            upvote.dataset.voteIcon = "true";
            upvote.innerHTML =
              '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="size-6"><path stroke-linecap="round" stroke-linejoin="round" d="m4.5 18.75 7.5-7.5 7.5 7.5" /><path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 7.5-7.5 7.5 7.5" /></svg>';
          }

          let count = upvote.querySelector<HTMLElement>(
            ":scope > .isso-vote-count",
          );
          if (!count) {
            count = document.createElement("span");
            count.className = "isso-vote-count";
            upvote.append(count);
          }
          const nextCount = score.textContent?.trim() || "0";
          if (count.textContent !== nextCount) count.textContent = nextCount;
          if (score.getAttribute("aria-hidden") !== "true")
            score.setAttribute("aria-hidden", "true");
        });
    }

    sortComments() {
      const thread = this.thread;
      const root = thread?.querySelector<HTMLElement>("#isso-root");
      if (!root) return;

      const comments = [...root.children].filter((child) =>
        child.classList.contains("isso-comment"),
      );
      const sorted = [...comments].sort((left, right) => {
        const leftTime = Date.parse(
          left
            .querySelector(".isso-comment-header time")
            ?.getAttribute("datetime") || "",
        );
        const rightTime = Date.parse(
          right
            .querySelector(".isso-comment-header time")
            ?.getAttribute("datetime") || "",
        );
        if (!Number.isFinite(leftTime) || !Number.isFinite(rightTime)) return 0;
        return rightTime - leftTime;
      });

      if (sorted.every((comment, index) => comment === comments[index])) return;

      const fragment = document.createDocumentFragment();
      sorted.forEach((comment) => fragment.append(comment));
      const anchor = [...root.children].find(
        (child) => !child.classList.contains("isso-comment"),
      );
      root.insertBefore(fragment, anchor || null);
    }

    updateCount() {
      const thread = this.thread;
      const count = this.querySelector<HTMLElement>(".post-comments-count");
      if (!count || !thread) return;
      const nextCount = `${thread.querySelectorAll("#isso-root .isso-comment").length} 条`;
      if (count.textContent !== nextCount) count.textContent = nextCount;
    }
  }

  customElements.define(tagName, IssoComments);
})();
