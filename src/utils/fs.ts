import { mkdir, readdir } from "fs/promises";
import { dirname, join } from "path";
import type { DirsConfig } from "../types.js";
import { AppError, ErrorCode, isENOENT } from "./errors.js";
import { mapLimit } from "./parallel.js";

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

export async function copyDirectory(src: string, dest: string): Promise<void> {
  await ensureDir(dest);

  let entries;
  try {
    entries = await readdir(src, { withFileTypes: true });
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.FILE_READ_ERROR, { src });
  }

  const dirs: Array<{ src: string; dest: string }> = [];
  const files: Array<{ src: string; dest: string }> = [];

  for (const entry of entries) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);

    if (entry.isDirectory()) {
      dirs.push({ src: srcPath, dest: destPath });
    } else if (entry.isFile()) {
      files.push({ src: srcPath, dest: destPath });
    } else {
      throw new AppError(
        `Unsupported filesystem entry: ${srcPath}`,
        ErrorCode.FILE_READ_ERROR,
        { src: srcPath },
      );
    }
  }

  await mapLimit(files, 16, async ({ src: srcPath, dest: destPath }) => {
    try {
      await Bun.write(destPath, Bun.file(srcPath));
    } catch (err) {
      throw AppError.fromError(err, ErrorCode.FILE_WRITE_ERROR, {
        src: srcPath,
        dest: destPath,
      });
    }
  });

  await mapLimit(dirs, 8, ({ src: s, dest: d }) => copyDirectory(s, d));
}

export interface CopyPublicOptions {
  /** Receives normalized POSIX paths relative to the public directory. */
  exclude?: (relativePath: string) => boolean;
  concurrency?: number;
}

export async function copyPublicFiles(
  dirs: DirsConfig,
  options: CopyPublicOptions = {},
): Promise<void> {
  const { public: publicDir, dist } = dirs;

  try {
    await readdir(publicDir);
  } catch (err) {
    if (isENOENT(err)) {
      throw new AppError(
        `Public directory not found: ${publicDir}`,
        ErrorCode.FILE_NOT_FOUND,
        { dir: publicDir },
      );
    }
    throw AppError.fromError(err, ErrorCode.FILE_READ_ERROR, {
      dir: publicDir,
    });
  }

  const excluded = options.exclude;
  const files: Array<{ src: string; dest: string }> = [];
  const directories = new Set<string>([dist]);

  const visit = async (
    sourceDir: string,
    destinationDir: string,
    prefix: string,
  ): Promise<void> => {
    let entries;
    try {
      entries = await readdir(sourceDir, { withFileTypes: true });
    } catch (err) {
      throw AppError.fromError(err, ErrorCode.FILE_READ_ERROR, {
        dir: sourceDir,
      });
    }
    await mapLimit(entries, 16, async (entry) => {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (excluded?.(relativePath)) return;
      const srcPath = join(sourceDir, entry.name);
      const destPath = join(destinationDir, entry.name);
      if (entry.isDirectory()) {
        directories.add(destPath);
        await visit(srcPath, destPath, relativePath);
      } else if (entry.isFile()) {
        files.push({ src: srcPath, dest: destPath });
      } else {
        throw new AppError(
          `Unsupported filesystem entry: ${srcPath}`,
          ErrorCode.FILE_READ_ERROR,
          { src: srcPath },
        );
      }
    });
  };

  await visit(publicDir, dist, "");
  await Promise.all([...directories].map((directory) => ensureDir(directory)));
  await mapLimit(
    files,
    options.concurrency ?? 16,
    async ({ src: srcPath, dest: destPath }) => {
      try {
        await ensureDir(dirname(destPath));
        await Bun.write(destPath, Bun.file(srcPath));
      } catch (err) {
        throw AppError.fromError(err, ErrorCode.FILE_WRITE_ERROR, {
          src: srcPath,
          dest: destPath,
        });
      }
    },
  );
}

/** Recursively list files with normalized POSIX relative paths in stable order. */
export async function collectFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (directory: string, prefix: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    await mapLimit(entries, 8, async (entry) => {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await visit(join(directory, entry.name), relativePath);
      } else if (entry.isFile()) {
        files.push(relativePath);
      }
    });
  };
  await visit(root, "");
  return files.sort();
}

export async function loadLayout(
  layoutName: string,
  layoutsDir: string,
): Promise<string> {
  const layoutPath = join(layoutsDir, `${layoutName}.html`);
  try {
    const file = Bun.file(layoutPath);
    return await file.text();
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.FILE_READ_ERROR, {
      layout: layoutName,
      path: layoutPath,
    });
  }
}

export async function readFileContent(filePath: string): Promise<string> {
  try {
    const file = Bun.file(filePath);
    return await file.text();
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.FILE_READ_ERROR, {
      path: filePath,
    });
  }
}

export async function writeFileContent(
  filePath: string,
  content: string,
): Promise<void> {
  try {
    await Bun.write(filePath, content);
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.FILE_WRITE_ERROR, {
      path: filePath,
    });
  }
}

export async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const file = Bun.file(filePath);
    if (!(await file.exists())) return null;
    return (await file.json()) as T;
  } catch (err) {
    if (isENOENT(err)) return null;
    throw AppError.fromError(err, ErrorCode.PARSE_ERROR, { path: filePath });
  }
}
