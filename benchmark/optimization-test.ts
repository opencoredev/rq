#!/usr/bin/env bun
import { unlink, rm } from "node:fs/promises";
import { unlinkSync, readdirSync, rmdirSync, existsSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TEST_DIR = "/tmp/rq-opt-test";
const FILE_COUNTS = [1000, 5000, 10000, 25000, 50000];

function createFlatDir(path: string, count: number): void {
  mkdirSync(path, { recursive: true });
  const content = Buffer.alloc(100, "x");
  for (let i = 0; i < count; i++) {
    writeFileSync(join(path, `file_${i}.txt`), content);
  }
}

function collectFiles(rootPath: string): string[] {
  const files: string[] = [];
  const stack = [rootPath];
  
  while (stack.length > 0) {
    const dir = stack.pop()!;
    try {
      const entries = readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = dir + "/" + entry.name;
        if (entry.isDirectory()) {
          stack.push(fullPath);
        } else {
          files.push(fullPath);
        }
      }
    } catch {}
  }
  return files;
}

async function approach1_promiseAll(files: string[]): Promise<void> {
  await Promise.all(files.map(f => unlink(f).catch(() => {})));
}

async function approach2_batched(files: string[], batchSize: number = 1000): Promise<void> {
  for (let i = 0; i < files.length; i += batchSize) {
    const batch = files.slice(i, i + batchSize);
    await Promise.all(batch.map(f => unlink(f).catch(() => {})));
  }
}

async function approach3_sync(files: string[]): Promise<void> {
  for (const f of files) {
    try { unlinkSync(f); } catch {}
  }
}

async function approach4_native_rm(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

async function approach5_shell_rm(path: string): Promise<void> {
  const proc = Bun.spawn(["rm", "-rf", path], { stdout: "ignore", stderr: "ignore" });
  await proc.exited;
}

async function approach6_concurrent_limited(files: string[], limit: number = 500): Promise<void> {
  let active = 0;
  let idx = 0;
  
  return new Promise((resolve) => {
    function next() {
      while (active < limit && idx < files.length) {
        active++;
        const file = files[idx];
        idx++;
        if (!file) continue;
        unlink(file).catch(() => {}).finally(() => {
          active--;
          if (idx >= files.length && active === 0) {
            resolve();
          } else {
            next();
          }
        });
      }
    }
    next();
  });
}

interface TestResult {
  name: string;
  time: number;
}

async function runTest(count: number): Promise<void> {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`Testing with ${count} files`);
  console.log("=".repeat(60));
  
  const results: TestResult[] = [];
  
  const testApproach = async (name: string, fn: (path: string, files: string[]) => Promise<void>) => {
    const testPath = join(TEST_DIR, `test_${Date.now()}`);
    if (existsSync(testPath)) rmSync(testPath, { recursive: true, force: true });
    createFlatDir(testPath, count);
    
    const files = collectFiles(testPath);
    
    const start = Bun.nanoseconds();
    await fn(testPath, files);
    const elapsed = (Bun.nanoseconds() - start) / 1_000_000;
    
    if (existsSync(testPath)) rmSync(testPath, { recursive: true, force: true });
    
    results.push({ name, time: elapsed });
    console.log(`  ${name.padEnd(25)}: ${elapsed.toFixed(2)}ms`);
  };
  
  await testApproach("1. Promise.all", async (path, files) => {
    await approach1_promiseAll(files);
    try { rmdirSync(path); } catch {}
  });
  
  await testApproach("2. Batched (1000)", async (path, files) => {
    await approach2_batched(files, 1000);
    try { rmdirSync(path); } catch {}
  });
  
  await testApproach("2b. Batched (500)", async (path, files) => {
    await approach2_batched(files, 500);
    try { rmdirSync(path); } catch {}
  });
  
  await testApproach("2c. Batched (2000)", async (path, files) => {
    await approach2_batched(files, 2000);
    try { rmdirSync(path); } catch {}
  });
  
  await testApproach("3. Sync loop", async (path, files) => {
    await approach3_sync(files);
    try { rmdirSync(path); } catch {}
  });
  
  await testApproach("4. Native fs.rm", async (path) => {
    await approach4_native_rm(path);
  });
  
  await testApproach("5. Shell rm -rf", async (path) => {
    await approach5_shell_rm(path);
  });
  
  await testApproach("6. Concurrent (500)", async (path, files) => {
    await approach6_concurrent_limited(files, 500);
    try { rmdirSync(path); } catch {}
  });
  
  await testApproach("6b. Concurrent (1000)", async (path, files) => {
    await approach6_concurrent_limited(files, 1000);
    try { rmdirSync(path); } catch {}
  });
  
  console.log("\n  RANKING:");
  results.sort((a, b) => a.time - b.time);
  const slowest = results[results.length - 1];
  if (!slowest) return;
  results.forEach((r, i) => {
    const speedup = (slowest.time / r.time).toFixed(2);
    console.log(`    ${i + 1}. ${r.name.padEnd(25)} ${r.time.toFixed(2).padStart(10)}ms (${speedup}x faster than slowest)`);
  });
}

async function main() {
  console.log("RQ Optimization Testing");
  console.log("Finding the fastest approach for file deletion\n");
  
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true });
  mkdirSync(TEST_DIR, { recursive: true });
  
  for (const count of FILE_COUNTS) {
    await runTest(count);
  }
  
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true });
  console.log("\nOptimization testing complete.");
}

main();
