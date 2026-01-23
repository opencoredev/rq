#!/usr/bin/env bun
import { rq } from "../src/rq";
import { mkdirSync, writeFileSync, existsSync, rmSync, symlinkSync, cpSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";

const TEST_DIR = "/tmp/rq-edge-test";

interface TestResult {
  name: string;
  rmTime: number;
  rqTime: number;
  speedup: number;
  files: number;
  dirs: number;
}

function clearCaches(): void {
  try {
    execSync("sync && echo 3 | sudo tee /proc/sys/vm/drop_caches > /dev/null 2>&1", { stdio: "ignore" });
  } catch {}
}

function createTestDir(name: string): string {
  const path = join(TEST_DIR, name);
  if (existsSync(path)) rmSync(path, { recursive: true, force: true });
  mkdirSync(path, { recursive: true });
  return path;
}

async function benchmarkRm(path: string): Promise<number> {
  const start = Bun.nanoseconds();
  const proc = Bun.spawn(["rm", "-rf", path], { stdout: "ignore", stderr: "ignore" });
  await proc.exited;
  return (Bun.nanoseconds() - start) / 1_000_000;
}

async function benchmarkRq(path: string): Promise<number> {
  const start = Bun.nanoseconds();
  await rq([path], { recursive: true, force: true });
  return (Bun.nanoseconds() - start) / 1_000_000;
}

function countContents(path: string): { files: number; dirs: number } {
  let files = 0, dirs = 0;
  const stack = [path];
  while (stack.length > 0) {
    const current = stack.pop()!;
    try {
      const entries = readdirSync(current, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          dirs++;
          stack.push(join(current, entry.name));
        } else {
          files++;
        }
      }
    } catch {}
  }
  return { files, dirs };
}

async function runTest(name: string, setup: (path: string) => void, iterations: number = 5): Promise<TestResult> {
  console.log(`\nTesting: ${name}`);
  
  const rmTimes: number[] = [];
  const rqTimes: number[] = [];
  let fileCount = 0, dirCount = 0;
  
  for (let i = 0; i < iterations; i++) {
    const rmPath = createTestDir(`rm_${name}_${i}`);
    const rqPath = createTestDir(`rq_${name}_${i}`);
    
    setup(rmPath);
    setup(rqPath);
    
    if (i === 0) {
      const counts = countContents(rmPath);
      fileCount = counts.files;
      dirCount = counts.dirs;
    }
    
    const rmTime = await benchmarkRm(rmPath);
    rmTimes.push(rmTime);
    
    const rqTime = await benchmarkRq(rqPath);
    rqTimes.push(rqTime);
    
    process.stdout.write(`  [${i + 1}/${iterations}] rm=${rmTime.toFixed(1)}ms rq=${rqTime.toFixed(1)}ms\n`);
  }
  
  const avgRm = rmTimes.reduce((a, b) => a + b, 0) / rmTimes.length;
  const avgRq = rqTimes.reduce((a, b) => a + b, 0) / rqTimes.length;
  const speedup = avgRm / avgRq;
  
  const status = speedup >= 1.0 ? `${speedup.toFixed(2)}x FASTER` : `${(1/speedup).toFixed(2)}x SLOWER !!`;
  console.log(`  Result: ${status} (rm=${avgRm.toFixed(1)}ms, rq=${avgRq.toFixed(1)}ms)`);
  
  return { name, rmTime: avgRm, rqTime: avgRq, speedup, files: fileCount, dirs: dirCount };
}

async function main() {
  console.log("=".repeat(70));
  console.log("RQ Edge Case Testing - Finding ALL slow cases");
  console.log("=".repeat(70));
  
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true });
  mkdirSync(TEST_DIR, { recursive: true });
  
  const results: TestResult[] = [];
  
  results.push(await runTest("tiny-files-100", (path) => {
    for (let i = 0; i < 100; i++) writeFileSync(join(path, `f${i}`), "x");
  }));
  
  results.push(await runTest("tiny-files-500", (path) => {
    for (let i = 0; i < 500; i++) writeFileSync(join(path, `f${i}`), "x");
  }));
  
  results.push(await runTest("tiny-files-1000", (path) => {
    for (let i = 0; i < 1000; i++) writeFileSync(join(path, `f${i}`), "x");
  }));
  
  results.push(await runTest("tiny-files-5000", (path) => {
    for (let i = 0; i < 5000; i++) writeFileSync(join(path, `f${i}`), "x");
  }));
  
  results.push(await runTest("tiny-files-10000", (path) => {
    for (let i = 0; i < 10000; i++) writeFileSync(join(path, `f${i}`), "x");
  }));
  
  results.push(await runTest("medium-files-1000", (path) => {
    const content = Buffer.alloc(1024, "x");
    for (let i = 0; i < 1000; i++) writeFileSync(join(path, `f${i}`), content);
  }));
  
  results.push(await runTest("large-files-100", (path) => {
    const content = Buffer.alloc(1024 * 100, "x");
    for (let i = 0; i < 100; i++) writeFileSync(join(path, `f${i}`), content);
  }));
  
  results.push(await runTest("empty-dirs-100", (path) => {
    for (let i = 0; i < 100; i++) mkdirSync(join(path, `d${i}`));
  }));
  
  results.push(await runTest("empty-dirs-500", (path) => {
    for (let i = 0; i < 500; i++) mkdirSync(join(path, `d${i}`));
  }));
  
  results.push(await runTest("empty-dirs-1000", (path) => {
    for (let i = 0; i < 1000; i++) mkdirSync(join(path, `d${i}`));
  }));
  
  results.push(await runTest("nested-10-levels", (path) => {
    let current = path;
    for (let i = 0; i < 10; i++) {
      current = join(current, `level${i}`);
      mkdirSync(current);
      for (let j = 0; j < 10; j++) writeFileSync(join(current, `f${j}`), "x");
    }
  }));
  
  results.push(await runTest("nested-20-levels", (path) => {
    let current = path;
    for (let i = 0; i < 20; i++) {
      current = join(current, `level${i}`);
      mkdirSync(current);
      for (let j = 0; j < 10; j++) writeFileSync(join(current, `f${j}`), "x");
    }
  }));
  
  results.push(await runTest("wide-100-dirs-10-files", (path) => {
    for (let i = 0; i < 100; i++) {
      const dir = join(path, `d${i}`);
      mkdirSync(dir);
      for (let j = 0; j < 10; j++) writeFileSync(join(dir, `f${j}`), "x");
    }
  }));
  
  results.push(await runTest("wide-500-dirs-10-files", (path) => {
    for (let i = 0; i < 500; i++) {
      const dir = join(path, `d${i}`);
      mkdirSync(dir);
      for (let j = 0; j < 10; j++) writeFileSync(join(dir, `f${j}`), "x");
    }
  }));
  
  results.push(await runTest("wide-1000-dirs-10-files", (path) => {
    for (let i = 0; i < 1000; i++) {
      const dir = join(path, `d${i}`);
      mkdirSync(dir);
      for (let j = 0; j < 10; j++) writeFileSync(join(dir, `f${j}`), "x");
    }
  }));
  
  results.push(await runTest("mixed-structure", (path) => {
    for (let i = 0; i < 50; i++) {
      const dir = join(path, `d${i}`);
      mkdirSync(dir);
      for (let j = 0; j < 20; j++) writeFileSync(join(dir, `f${j}`), Buffer.alloc(512, "x"));
      for (let k = 0; k < 5; k++) {
        const subdir = join(dir, `sub${k}`);
        mkdirSync(subdir);
        for (let l = 0; l < 10; l++) writeFileSync(join(subdir, `f${l}`), "x");
      }
    }
  }));
  
  results.push(await runTest("symlinks-100", (path) => {
    const target = join(path, "target");
    writeFileSync(target, "target content");
    for (let i = 0; i < 100; i++) {
      try { symlinkSync(target, join(path, `link${i}`)); } catch {}
    }
  }));
  
  results.push(await runTest("long-filenames", (path) => {
    for (let i = 0; i < 500; i++) {
      const name = `file_with_a_very_long_name_that_might_cause_issues_${i}_${"x".repeat(100)}`;
      writeFileSync(join(path, name.slice(0, 200)), "x");
    }
  }));
  
  results.push(await runTest("special-chars", (path) => {
    const chars = ["space file", "tab\tfile", "file-with-dash", "file_underscore", "file.multiple.dots"];
    for (let i = 0; i < 100; i++) {
      for (const name of chars) {
        try { writeFileSync(join(path, `${name}_${i}`), "x"); } catch {}
      }
    }
  }));

  console.log("\n" + "=".repeat(70));
  console.log("SUMMARY");
  console.log("=".repeat(70));
  
  console.log("\n| Test                      | Files  | Dirs  | rm(ms)  | rq(ms)  | Speedup |");
  console.log("|---------------------------|--------|-------|---------|---------|---------|");
  
  let slowCases = 0;
  for (const r of results) {
    const speedupStr = r.speedup >= 1.0 ? `${r.speedup.toFixed(2)}x` : `${(1/r.speedup).toFixed(2)}x SLOW`;
    const marker = r.speedup < 1.0 ? " !!" : "";
    console.log(`| ${r.name.padEnd(25)} | ${String(r.files).padStart(6)} | ${String(r.dirs).padStart(5)} | ${r.rmTime.toFixed(1).padStart(7)} | ${r.rqTime.toFixed(1).padStart(7)} | ${speedupStr.padEnd(7)}${marker} |`);
    if (r.speedup < 1.0) slowCases++;
  }
  
  const avgSpeedup = results.reduce((a, b) => a + b.speedup, 0) / results.length;
  console.log(`\nOverall Average Speedup: ${avgSpeedup.toFixed(2)}x`);
  
  if (slowCases > 0) {
    console.log(`\n!! FOUND ${slowCases} SLOW CASE(S) - NEEDS FIXING !!`);
  } else {
    console.log(`\n ALL TESTS PASSED - rq is always faster!`);
  }
  
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true });
}

main();
