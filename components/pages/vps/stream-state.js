const nestedRoots = new Set(["network", "diskIo", "cpuBreakdown"]);
const unsafeKeys = new Set(["__proto__", "prototype", "constructor"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

function applyNested(node, operations) {
  if (!Array.isArray(operations)) throw new Error("Invalid nested operations");
  for (const operation of operations) {
    if (!Array.isArray(operation) || (operation.length !== 1 && operation.length !== 2)) throw new Error("Invalid nested operation");
    const path = operation[0];
    if (!Array.isArray(path) || path.length < 2 || !nestedRoots.has(path[0]) ||
        path.some(key => typeof key !== "string" || unsafeKeys.has(key))) throw new Error("Invalid nested path");
    let parent = node;
    for (const key of path.slice(0, -1)) {
      if (!Object.hasOwn(parent, key) || !isRecord(parent[key])) throw new Error("Invalid nested parent");
      parent[key] = { ...parent[key] };
      parent = parent[key];
    }
    const key = path[path.length - 1];
    if (operation.length === 1) delete parent[key];
    else parent[key] = operation[1];
  }
}

// Top-level fields replace values; nested operations update individual properties.
export function applyPatch(state, patch) {
  if (!state || !Number.isSafeInteger(state.version) || !patch || patch.baseVersion !== state.version ||
      patch.version !== state.version + 1 || !Array.isArray(patch.removed) || !Array.isArray(patch.upsert)) {
    throw new Error("Invalid patch version or shape");
  }
  const nodes = new Map(state.nodes.map(node => [node.id, node]));
  const changed = new Set();
  for (const id of patch.removed) {
    if (typeof id !== "string" || !nodes.has(id)) throw new Error("Invalid removed node");
    nodes.delete(id);
  }
  for (const entry of patch.upsert) {
    if (!entry || typeof entry.id !== "string" || !entry.fields || typeof entry.fields !== "object" ||
        Array.isArray(entry.fields) || !Array.isArray(entry.unset) || entry.unset.some(key => typeof key !== "string" || key === "id") ||
        Object.hasOwn(entry.fields, "id")) throw new Error("Invalid node patch");
    const node = { ...(nodes.get(entry.id) || { id: entry.id }), ...entry.fields };
    for (const key of entry.unset) delete node[key];
    if (entry.nested !== undefined) applyNested(node, entry.nested);
    nodes.set(entry.id, node);
    changed.add(entry.id);
  }
  let ordered = [...nodes.values()];
  if (patch.order !== undefined) {
    if (!Array.isArray(patch.order) || patch.order.length !== nodes.size ||
        new Set(patch.order).size !== nodes.size || patch.order.some(id => !nodes.has(id))) throw new Error("Invalid node order");
    ordered = patch.order.map(id => nodes.get(id));
  }
  return { state: { version: patch.version, generatedAt: patch.generatedAt, nodes: ordered }, changed };
}
