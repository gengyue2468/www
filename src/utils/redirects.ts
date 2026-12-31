import { join } from "path";
import { ensureDir, writeFileContent } from "./fs.js";
import { escapeHtmlAttr, escapeHtmlText } from "./seo.js";

/** Static-host rules plus a navigable fallback for hosts without redirect support. */
export async function emitRedirects(
  distDir: string,
  redirects: Record<string, string>,
  routes: Record<string, string>,
): Promise<void> {
  const rules: string[] = [];
  const apacheRules: string[] = [];
  const pathPattern = /^\/[a-z0-9][a-z0-9/-]*[a-z0-9]$|^\/[a-z0-9]$/i;
  const queryPattern =
    /^[a-z0-9_-]+=[a-z0-9._~%-]+(?:&[a-z0-9_-]+=[a-z0-9._~%-]+)*$/i;
  for (const [from, to] of Object.entries(redirects)) {
    const [toPath, toQuery, ...extra] = to.split("?");
    if (
      !pathPattern.test(from) ||
      !pathPattern.test(toPath) ||
      extra.length > 0 ||
      (toQuery !== undefined && !queryPattern.test(toQuery))
    ) {
      throw new Error(`Invalid redirect: ${from} -> ${to}`);
    }
    if (
      from === to ||
      Object.hasOwn(routes, from) ||
      !Object.hasOwn(routes, toPath)
    ) {
      throw new Error(`Conflicting redirect: ${from} -> ${to}`);
    }
    const safeTarget = escapeHtmlAttr(to);
    const directory = join(distDir, from.slice(1));
    await ensureDir(directory);
    await writeFileContent(
      join(directory, "index.html"),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Redirecting</title>` +
        `<meta http-equiv="refresh" content="0;url=${safeTarget}"><link rel="canonical" href="${safeTarget}">` +
        `</head><body><p>Moved to <a href="${safeTarget}">${escapeHtmlText(to)}</a>.</p></body></html>`,
    );
    rules.push(`${from} ${to} 302`);
    apacheRules.push(`  RewriteRule ^${from.slice(1)}/?$ ${to} [R=302,L,NE]`);
  }
  if (!rules.length) return;
  const redirectsPath = join(distDir, "_redirects");
  const existingRules = Bun.file(redirectsPath);
  const previous = (await existingRules.exists())
    ? await existingRules.text()
    : "";
  await writeFileContent(
    redirectsPath,
    `${previous ? `${previous.trimEnd()}\n` : ""}${rules.join("\n")}\n`,
  );
  const htaccess = Bun.file(join(distDir, ".htaccess"));
  if (await htaccess.exists()) {
    const source = await htaccess.text();
    if (!source.includes("  RewriteEngine On"))
      throw new Error("Cannot add redirect rules: RewriteEngine On is missing");
    await writeFileContent(
      join(distDir, ".htaccess"),
      source.replace(
        "  RewriteEngine On",
        `  RewriteEngine On\n${apacheRules.join("\n")}`,
      ),
    );
  }
}
