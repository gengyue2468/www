import { build } from "../build.js";
import { AppError, ErrorCode, errorReporter } from "./errors.js";
import {
  DEV_BUILD_RESULT_PREFIX,
  type DevBuildResultMessage,
} from "./dev-build-protocol.js";

// Persistent development build worker. The preview parent starts this process
// once, reuses it across content/public/layout edits, and restarts it when
// src/ changes so module-level state is fresh.

let building = false;
let exitAfterBuild = false;
let buffer = "";
let queue: Promise<void> = Promise.resolve();

function exitIfRequested(): void {
  if (exitAfterBuild && !building) process.exit(0);
}

process.on("SIGINT", () => {
  exitAfterBuild = true;
  exitIfRequested();
});
process.on("SIGTERM", () => {
  exitAfterBuild = true;
  exitIfRequested();
});

function sendResult(message: DevBuildResultMessage): void {
  process.stdout.write(
    `${DEV_BUILD_RESULT_PREFIX}${JSON.stringify(message)}\n`,
  );
}

async function runBuild(id: string): Promise<void> {
  building = true;
  try {
    await build({ development: true });
    sendResult({ id, ok: true });
  } catch (err) {
    const error = AppError.isAppError(err)
      ? err
      : AppError.fromError(err, ErrorCode.BUILD_ERROR);
    errorReporter.report(error);
    sendResult({ id, ok: false, error: error.message });
  } finally {
    building = false;
    exitIfRequested();
  }
}

function handleLine(line: string): void {
  if (!line) return;
  let command: unknown;
  try {
    command = JSON.parse(line);
  } catch {
    return;
  }
  if (typeof command !== "object" || command === null) return;
  const record = command as Record<string, unknown>;
  if (record.type === "shutdown") {
    exitAfterBuild = true;
    exitIfRequested();
    return;
  }
  if (record.type !== "build") return;
  const id = String(record.id ?? "");
  queue = queue.then(() => runBuild(id));
}

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string | Buffer) => {
  buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
  let newlineIndex: number;
  while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
    const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
    buffer = buffer.slice(newlineIndex + 1);
    handleLine(line);
  }
});
process.stdin.on("end", () => {
  if (buffer.trim()) handleLine(buffer.trim());
  exitAfterBuild = true;
  exitIfRequested();
});
