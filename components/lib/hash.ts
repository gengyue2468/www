// Shared FNV-1a hash for stable client-side ordering and pseudo-random seeds.
export function fnv1a(value: unknown): number {
  const input = String(value);
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash = Math.imul(hash ^ input.charCodeAt(index), 16777619);
  }
  return hash >>> 0;
}
