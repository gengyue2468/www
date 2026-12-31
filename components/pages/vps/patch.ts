import type { VpsNode, VpsSnapshot } from "../../types/api.ts";

const nestedRoots = new Set(["network", "diskIo", "cpuBreakdown"]);
const unsafeKeys = new Set(["__proto__", "prototype", "constructor"]);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function applyNested(node: Record<string, unknown>, operations: unknown): void {
  if (!Array.isArray(operations)) throw new Error("Invalid nested operations");
  for (const operation of operations) {
    if (
      !Array.isArray(operation) ||
      (operation.length !== 1 && operation.length !== 2)
    )
      throw new Error("Invalid nested operation");
    const path = operation[0];
    if (
      !Array.isArray(path) ||
      path.length < 2 ||
      typeof path[0] !== "string" ||
      !nestedRoots.has(path[0]) ||
      path.some((key) => typeof key !== "string" || unsafeKeys.has(key))
    )
      throw new Error("Invalid nested path");
    const keys = path as string[];
    let parent: Record<string, unknown> = node;
    for (const key of keys.slice(0, -1)) {
      const child = parent[key];
      if (!Object.hasOwn(parent, key) || !isRecord(child))
        throw new Error("Invalid nested parent");
      const clone: Record<string, unknown> = { ...child };
      parent[key] = clone;
      parent = clone;
    }
    const key = keys[keys.length - 1]!;
    if (operation.length === 1) delete parent[key];
    else parent[key] = operation[1];
  }
}

// Top-level fields replace values; nested operations update individual properties.
export function applyPatch(
  state: VpsSnapshot | null | undefined,
  patch: unknown,
): { state: VpsSnapshot; changed: Set<string> } {
  if (
    !state ||
    !Number.isSafeInteger(state.version) ||
    !isRecord(patch) ||
    patch.baseVersion !== state.version ||
    patch.version !== state.version + 1 ||
    !Array.isArray(patch.removed) ||
    !Array.isArray(patch.upsert)
  ) {
    throw new Error("Invalid patch version or shape");
  }
  const nodes = new Map<string, VpsNode>(
    state.nodes.map((node) => [node.id, node]),
  );
  const changed = new Set<string>();
  for (const id of patch.removed) {
    if (typeof id !== "string" || !nodes.has(id))
      throw new Error("Invalid removed node");
    nodes.delete(id);
  }
  for (const entry of patch.upsert) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      !isRecord(entry.fields) ||
      !Array.isArray(entry.unset) ||
      entry.unset.some((key) => typeof key !== "string" || key === "id") ||
      Object.hasOwn(entry.fields, "id")
    )
      throw new Error("Invalid node patch");
    const node: Record<string, unknown> = {
      ...(nodes.get(entry.id) || { id: entry.id }),
      ...entry.fields,
    };
    for (const key of entry.unset) delete node[key as string];
    if (entry.nested !== undefined) applyNested(node, entry.nested);
    nodes.set(entry.id, node as unknown as VpsNode);
    changed.add(entry.id);
  }
  let ordered = [...nodes.values()];
  if (patch.order !== undefined) {
    const order = patch.order;
    if (
      !Array.isArray(order) ||
      order.length !== nodes.size ||
      new Set(order).size !== nodes.size ||
      order.some((id) => typeof id !== "string" || !nodes.has(id))
    ) {
      throw new Error("Invalid node order");
    }
    ordered = (order as string[]).map((id) => nodes.get(id)!);
  }
  const generatedAt =
    typeof patch.generatedAt === "string"
      ? patch.generatedAt
      : state.generatedAt;
  return {
    state: { version: patch.version as number, generatedAt, nodes: ordered },
    changed,
  };
}
