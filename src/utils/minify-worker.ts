import { parentPort } from "node:worker_threads";
import {
  minifyCss,
  minifyHtml,
  minifyJavaScript,
  minifySvg,
  serializeMinifyError,
  type MinifyWorkerTask,
} from "./minify.js";

const port = parentPort;
if (!port) throw new Error("Minify worker requires a parent port");

async function runTask(task: MinifyWorkerTask): Promise<string> {
  switch (task.kind) {
    case "html":
      return minifyHtml(task.source, task.filename);
    case "js":
      return minifyJavaScript(task.source, task.options);
    case "css":
      return minifyCss(task.source, task.filename, task.inline);
    case "svg":
      return minifySvg(task.source, task.filename);
  }
}

port.on("message", async (message: { id: number; task: MinifyWorkerTask }) => {
  try {
    const value = await runTask(message.task);
    port.postMessage({ id: message.id, ok: true, value });
  } catch (err) {
    port.postMessage({
      id: message.id,
      ok: false,
      error: serializeMinifyError(err),
    });
  }
});
