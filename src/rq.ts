import { unlink, rmdir } from "node:fs/promises";
import { readdirSync, lstatSync, unlinkSync, rmdirSync, existsSync } from "node:fs";
import { join } from "node:path";

export interface RqOptions {
  recursive?: boolean;
  force?: boolean;
  interactive?: boolean;
  interactiveOnce?: boolean;
  directory?: boolean;
  verbose?: boolean;
  oneFileSystem?: boolean;
  preserveRoot?: boolean;
  noPreserveRoot?: boolean;
}

export interface RqResult {
  deleted: number;
  errors: string[];
  skipped: number;
}

let rootDev: number | null = null;

export async function rq(paths: string[], options: RqOptions = {}): Promise<RqResult> {
  const result: RqResult = { deleted: 0, errors: [], skipped: 0 };
  const preserveRoot = options.noPreserveRoot !== true;
  
  if (options.interactiveOnce && (paths.length > 3 || options.recursive)) {
    const action = options.recursive ? "recursively remove" : "remove";
    if (!(await promptUser(`rq: ${action} ${paths.length} operand(s)?`))) {
      result.skipped = paths.length;
      return result;
    }
  }

  if (options.recursive && options.force && !options.interactive && !options.verbose && !options.oneFileSystem) {
    await turboDelete(paths, result, preserveRoot);
    return result;
  }
  
  for (const path of paths) {
    await deletePath(path, options, result, preserveRoot);
  }
  
  return result;
}

async function turboDelete(paths: string[], result: RqResult, preserveRoot: boolean): Promise<void> {
  const allFiles: string[] = [];
  const allDirs: string[] = [];
  const rootDirs: string[] = [];
  
  for (const rootPath of paths) {
    if (preserveRoot && (rootPath === "/" || rootPath === "/.")) {
      result.errors.push(`rq: refusing to remove '${rootPath}'`);
      continue;
    }
    
    const basename = rootPath.split("/").pop();
    if (basename === "." || basename === "..") {
      result.errors.push(`rq: refusing to remove '${rootPath}'`);
      continue;
    }
    
    if (!existsSync(rootPath)) continue;
    
    try {
      const stats = lstatSync(rootPath);
      if (stats.isDirectory()) {
        collectAllPaths(rootPath, allFiles, allDirs);
        rootDirs.push(rootPath);
      } else {
        allFiles.push(rootPath);
      }
    } catch {}
  }

  await deleteFilesConcurrent(allFiles, result);

  const useParallelDirs = allDirs.length > 1000 && allFiles.length > allDirs.length * 2;
  
  if (useParallelDirs) {
    const dirsByDepth = groupDirsByDepth(allDirs);
    const depths = Array.from(dirsByDepth.keys()).sort((a, b) => b - a);
    for (const depth of depths) {
      const dirs = dirsByDepth.get(depth);
      if (!dirs) continue;
      await deleteDirsConcurrent(dirs, result);
    }
  } else {
    for (let i = allDirs.length - 1; i >= 0; i--) {
      removeDir(allDirs[i]!, result);
    }
  }
  
  for (const rootDir of rootDirs) {
    removeDir(rootDir, result);
  }
}

function recordForceError(path: string, error: unknown, result: RqResult): void {
  if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
  const message = error instanceof Error ? error.message : String(error);
  result.errors.push(`rq: cannot remove '${path}': ${message}`);
}

function removeDir(path: string, result: RqResult): void {
  try {
    rmdirSync(path);
    result.deleted++;
  } catch (error) {
    recordForceError(path, error, result);
  }
}

async function deleteFilesConcurrent(files: string[], result: RqResult): Promise<void> {
  const batchSize = files.length <= 3000 ? 3000 : files.length > 20000 ? 2000 : 1500;
  for (let i = 0; i < files.length; i += batchSize) {
    const batch = files.slice(i, i + batchSize);
    await Promise.all(batch.map(async (file) => {
      try {
        await unlink(file);
        result.deleted++;
      } catch (error) {
        recordForceError(file, error, result);
      }
    }));
  }
}

function collectAllPaths(rootPath: string, files: string[], dirs: string[]): void {
  const stack: string[] = [rootPath];
  
  while (stack.length > 0) {
    const dir = stack.pop()!;
    
    try {
      const entries = readdirSync(dir, { withFileTypes: true });
      
      for (const entry of entries) {
        const fullPath = dir + "/" + entry.name;
        
        if (entry.isDirectory()) {
          dirs.push(fullPath);
          stack.push(fullPath);
        } else {
          files.push(fullPath);
        }
      }
    } catch {}
  }
}

function groupDirsByDepth(dirs: string[]): Map<number, string[]> {
  const result = new Map<number, string[]>();
  for (const dir of dirs) {
    const depth = dir.split("/").length;
    let dirsAtDepth = result.get(depth);
    if (!dirsAtDepth) {
      dirsAtDepth = [];
      result.set(depth, dirsAtDepth);
    }
    dirsAtDepth.push(dir);
  }
  return result;
}

async function deleteDirsConcurrent(dirs: string[], result: RqResult): Promise<void> {
  if (dirs.length === 0) return;
  
  const concurrencyLimit = Math.min(dirs.length, 200);
  
  let active = 0;
  let idx = 0;
  
  return new Promise((resolve) => {
    function next(): void {
      while (active < concurrencyLimit && idx < dirs.length) {
        active++;
        const dir = dirs[idx++];
        if (!dir) { active--; continue; }
        rmdir(dir).then(
          () => { result.deleted++; },
          (error: unknown) => recordForceError(dir, error, result),
        ).finally(() => {
          active--;
          if (idx >= dirs.length && active === 0) {
            resolve();
          } else {
            next();
          }
        });
      }
      if (dirs.length === 0 || (idx >= dirs.length && active === 0)) {
        resolve();
      }
    }
    next();
  });
}

async function deletePath(
  path: string,
  options: RqOptions,
  result: RqResult,
  preserveRoot: boolean
): Promise<void> {
  if (preserveRoot && (path === "/" || path === "/.")) {
    result.errors.push(`rq: refusing to remove '${path}': --preserve-root is enabled`);
    return;
  }
  
  const basename = path.split("/").pop();
  if (basename === "." || basename === "..") {
    result.errors.push(`rq: refusing to remove '.' or '..' directory`);
    return;
  }
  
  try {
    const stats = lstatSync(path);
    
    if (options.oneFileSystem) {
      if (rootDev === null) {
        rootDev = stats.dev;
      } else if (stats.dev !== rootDev) {
        if (options.verbose) console.log(`rq: skipping '${path}' (different filesystem)`);
        result.skipped++;
        return;
      }
    }
    
    if (stats.isDirectory()) {
      if (options.recursive) {
        await deleteDirectoryRecursive(path, options, result);
      } else if (options.directory) {
        if (options.interactive && !(await promptUser(`rq: remove directory '${path}'?`))) {
          result.skipped++;
          return;
        }
        if (options.verbose) console.log(`removed directory '${path}'`);
        rmdirSync(path);
        result.deleted++;
      } else {
        result.errors.push(`rq: cannot remove '${path}': Is a directory`);
      }
    } else {
      if (options.interactive && !(await promptUser(`rq: remove regular file '${path}'?`))) {
        result.skipped++;
        return;
      }
      if (options.verbose) console.log(`removed '${path}'`);
      unlinkSync(path);
      result.deleted++;
    }
  } catch (error: any) {
    if (error.code === "ENOENT") {
      if (!options.force) result.errors.push(`rq: cannot remove '${path}': No such file or directory`);
    } else if (error.code === "EACCES" || error.code === "EPERM") {
      result.errors.push(`rq: cannot remove '${path}': Permission denied`);
    } else {
      result.errors.push(`rq: cannot remove '${path}': ${error.message}`);
    }
  }
}

async function deleteDirectoryRecursive(path: string, options: RqOptions, result: RqResult): Promise<void> {
  if (options.interactive) {
    const proceed = await promptUser(`rq: descend into directory '${path}'?`);
    if (!proceed) { result.skipped++; return; }
  }
  
  try {
    const entries = readdirSync(path, { withFileTypes: true });
    
    for (const entry of entries) {
      const fullPath = join(path, entry.name);
      
      if (options.oneFileSystem) {
        try {
          const entryStats = lstatSync(fullPath);
          if (rootDev !== null && entryStats.dev !== rootDev) {
            if (options.verbose) console.log(`rq: skipping '${fullPath}' (different filesystem)`);
            result.skipped++;
            continue;
          }
        } catch {}
      }
      
      if (entry.isDirectory()) {
        await deleteDirectoryRecursive(fullPath, options, result);
      } else {
        if (options.interactive) {
          const proceed = await promptUser(`rq: remove regular file '${fullPath}'?`);
          if (!proceed) { result.skipped++; continue; }
        }
        if (options.verbose) console.log(`removed '${fullPath}'`);
        unlinkSync(fullPath);
        result.deleted++;
      }
    }
    
    if (options.interactive) {
      const proceed = await promptUser(`rq: remove directory '${path}'?`);
      if (!proceed) { result.skipped++; return; }
    }
    
    if (options.verbose) console.log(`removed directory '${path}'`);
    rmdirSync(path);
    result.deleted++;
  } catch (error: any) {
    if (error.code !== "ENOENT" || !options.force) {
      result.errors.push(`rq: failed to remove '${path}': ${error.message}`);
    }
  }
}

async function promptUser(message: string): Promise<boolean> {
  process.stdout.write(`${message} `);
  for await (const line of console) {
    return line.toLowerCase().trim() === "y" || line.toLowerCase().trim() === "yes";
  }
  return false;
}
