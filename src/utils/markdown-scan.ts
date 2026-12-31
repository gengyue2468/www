// Shared Markdown scanning helpers used by note parsing and syntax transforms.
// Keeping fence detection in one place prevents transforms from misreading
// fenced examples differently from the main parser.

export interface MarkdownFence {
  char: string;
  length: number;
  prefix: string;
}

/** Parse a line that opens a backtick/tilde code fence (optionally in a blockquote). */
export function parseFenceOpening(line: string): MarkdownFence | null {
  const prefixMatch = line.match(/^(?: {0,3}>[ \t]?)+/);
  const prefix = prefixMatch?.[0] || "";
  const opening = line.slice(prefix.length).match(/^ {0,3}(`{3,}|~{3,})/);
  if (!opening) return null;
  return { char: opening[1][0], length: opening[1].length, prefix };
}

/** Whether a line closes the fence opened by `parseFenceOpening`. */
export function isFenceClosing(line: string, fence: MarkdownFence): boolean {
  const comparableLine = line.startsWith(fence.prefix)
    ? line.slice(fence.prefix.length)
    : line;
  const closing = new RegExp(`^ {0,3}${fence.char}{${fence.length},}\\s*$`);
  return closing.test(comparableLine);
}

export function skipFencedCode(text: string, index: number): number | null {
  if (index > 0 && text[index - 1] !== "\n") return null;

  const lineEnd = text.indexOf("\n", index);
  const line = text.slice(index, lineEnd === -1 ? text.length : lineEnd);
  const fence = parseFenceOpening(line);
  if (!fence) return null;

  let cursor = lineEnd === -1 ? text.length : lineEnd + 1;
  while (cursor < text.length) {
    const nextLineEnd = text.indexOf("\n", cursor);
    const nextLine = text.slice(
      cursor,
      nextLineEnd === -1 ? text.length : nextLineEnd,
    );
    if (isFenceClosing(nextLine, fence)) {
      return nextLineEnd === -1 ? text.length : nextLineEnd + 1;
    }
    cursor = nextLineEnd === -1 ? text.length : nextLineEnd + 1;
  }

  return text.length;
}

export function skipIndentedCode(text: string, index: number): number | null {
  if (index > 0 && text[index - 1] !== "\n") return null;

  const lineEnd = text.indexOf("\n", index);
  const line = text.slice(index, lineEnd === -1 ? text.length : lineEnd);
  if (!/^(?: {4}|\t)/.test(line)) return null;

  let cursor = lineEnd === -1 ? text.length : lineEnd + 1;
  while (cursor < text.length) {
    const nextLineEnd = text.indexOf("\n", cursor);
    const nextLine = text.slice(
      cursor,
      nextLineEnd === -1 ? text.length : nextLineEnd,
    );
    if (nextLine.trim() && !/^(?: {4}|\t)/.test(nextLine)) break;
    cursor = nextLineEnd === -1 ? text.length : nextLineEnd + 1;
  }
  return cursor;
}
