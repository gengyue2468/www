import { join } from "path";
import {
  DEV_BUILD_RESULT_PREFIX,
  type DevBuildResultMessage,
} from "./dev-build-protocol.js";

export interface DevBuildResult {
  ok: boolean;
  error?: string;
}

export interface DevBuildRunOptions {
  /** Restart the worker before this build so src/ module state is fresh. */
  fresh?: boolean;
}

export interface DevBuildRunnerOptions {
  rootDir: string;
  workerPath?: string;
}

export interface DevBuildRunner {
  run(options?: DevBuildRunOptions): Promise<DevBuildResult>;
  close(): Promise<void>;
}

export function createDevBuildRunner(
  options: DevBuildRunnerOptions,
): DevBuildRunner {
  const workerPath =
    options.workerPath ??
    join(options.rootDir, "src", "utils", "dev-build-worker.ts");

  function spawnWorker() {
    return Bun.spawn([process.execPath, workerPath], {
      cwd: options.rootDir,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
  }

  type WorkerProcess = ReturnType<typeof spawnWorker>;

  let worker: WorkerProcess | null = null;
  let readerTask: Promise<void> | null = null;
  let pending: {
    id: string;
    resolve: (result: DevBuildResult) => void;
  } | null = null;
  let sequence = 0;
  let closing = false;
  let tail: Promise<unknown> = Promise.resolve();

  function settlePending(result: DevBuildResult): void {
    const current = pending;
    pending = null;
    if (current) current.resolve(result);
  }

  function onWorkerLine(line: string): void {
    if (line.startsWith(DEV_BUILD_RESULT_PREFIX)) {
      const payload = line.slice(DEV_BUILD_RESULT_PREFIX.length);
      let message: DevBuildResultMessage;
      try {
        message = JSON.parse(payload) as DevBuildResultMessage;
      } catch {
        return;
      }
      if (pending && message.id === pending.id) {
        settlePending({
          ok: message.ok === true,
          ...(message.error ? { error: message.error } : {}),
        });
      }
      return;
    }
    process.stdout.write(`${line}\n`);
  }

  function ensureWorker(): WorkerProcess {
    if (worker) return worker;
    const proc = spawnWorker();
    worker = proc;

    const decoder = new TextDecoder();
    let buffer = "";
    readerTask = (async () => {
      const reader = proc.stdout.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIndex: number;
          while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
            buffer = buffer.slice(newlineIndex + 1);
            onWorkerLine(line);
          }
        }
        buffer += decoder.decode();
        if (buffer) onWorkerLine(buffer.replace(/\r$/, ""));
      } catch (err) {
        if (!closing) console.error("Dev build worker output error:", err);
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // Stream was already released/cancelled.
        }
      }
    })();

    void proc.exited
      .then((code) => {
        if (worker === proc) {
          worker = null;
          readerTask = null;
        }
        if (pending) {
          settlePending({
            ok: false,
            error: `Build worker exited (code ${code})`,
          });
        }
      })
      .catch(() => {
        if (worker === proc) {
          worker = null;
          readerTask = null;
        }
        if (pending)
          settlePending({
            ok: false,
            error: "Build worker exited unexpectedly",
          });
      });

    return proc;
  }

  async function writeCommand(
    proc: WorkerProcess,
    command: unknown,
  ): Promise<void> {
    const line = `${JSON.stringify(command)}\n`;
    await proc.stdin.write(line);
    await proc.stdin.flush();
  }

  async function stopWorker(): Promise<void> {
    const proc = worker;
    if (!proc) return;
    worker = null;
    const reader = readerTask;
    readerTask = null;
    settlePending({ ok: false, error: "Build worker stopped" });

    try {
      await writeCommand(proc, { type: "shutdown" });
      await proc.stdin.end();
    } catch {
      // Worker stdin may already be closed.
    }

    let timeout: ReturnType<typeof setTimeout> | null = null;
    const exited = await Promise.race([
      proc.exited.then(() => true),
      new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), 2000);
      }),
    ]);
    if (timeout) clearTimeout(timeout);

    if (!exited) {
      try {
        proc.kill("SIGKILL");
      } catch {
        try {
          proc.kill();
        } catch {
          // Process already exited.
        }
      }
      try {
        await proc.exited;
      } catch {
        // Already gone.
      }
    }
    if (reader) {
      try {
        await reader;
      } catch {
        // Output stream already closed.
      }
    }
  }

  async function runOnce(fresh: boolean): Promise<DevBuildResult> {
    if (closing) return { ok: false, error: "Dev server is shutting down" };
    if (fresh) await stopWorker();
    const proc = ensureWorker();
    const id = String(++sequence);
    const resultPromise = new Promise<DevBuildResult>((resolve) => {
      pending = { id, resolve };
    });
    try {
      await writeCommand(proc, { type: "build", id });
    } catch (err) {
      if (pending?.id === id) {
        settlePending({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return resultPromise;
  }

  function run(runOptions: DevBuildRunOptions = {}): Promise<DevBuildResult> {
    const result = tail.then(() => runOnce(runOptions.fresh === true));
    tail = result.catch(() => undefined);
    return result;
  }

  async function close(): Promise<void> {
    closing = true;
    try {
      await tail;
    } catch {
      // Individual build errors are returned as results, not thrown.
    }
    await stopWorker();
  }

  return { run, close };
}
