import { unlink } from "node:fs/promises";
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

  await Promise.all(allFiles.map(f => unlink(f).catch(() => {})));
  result.deleted += allFiles.length;

  for (let i = allDirs.length - 1; i >= 0; i--) {
    try { rmdirSync(allDirs[i]!); result.deleted++; } catch {}
  }
  
  for (const rootDir of rootDirs) {
    try { rmdirSync(rootDir); result.deleted++; } catch {}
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
        if (options.verbose) console.log(`removed directory '${path}'`);
        rmdirSync(path);
        result.deleted++;
      } else {
        result.errors.push(`rq: cannot remove '${path}': Is a directory`);
      }
    } else {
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
