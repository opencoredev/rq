#!/usr/bin/env bun
import { rq } from "../src/rq";
import { mkdirSync, existsSync, rmSync, cpSync, readdirSync } from "node:fs";
import { join } from "node:path";

const BENCHMARK_DIR = "/tmp/rq-real-benchmark";
const REPOS_DIR = "/tmp/rq-repos";

interface RepoConfig {
  name: string;
  url: string;
  shallow?: boolean;
}

const REPOS: RepoConfig[] = [
  { name: "react", url: "https://github.com/facebook/react.git", shallow: true },
  { name: "next.js", url: "https://github.com/vercel/next.js.git", shallow: true },
  { name: "posthog", url: "https://github.com/PostHog/posthog.git", shallow: true },
  { name: "typescript", url: "https://github.com/microsoft/TypeScript.git", shallow: true },
  { name: "svelte", url: "https://github.com/sveltejs/svelte.git", shallow: true },
  { name: "vue", url: "https://github.com/vuejs/core.git", shallow: true },
  { name: "prisma", url: "https://github.com/prisma/prisma.git", shallow: true },
  { name: "tailwindcss", url: "https://github.com/tailwindlabs/tailwindcss.git", shallow: true },
  { name: "vscode", url: "https://github.com/microsoft/vscode.git", shallow: true },
  { name: "kubernetes", url: "https://github.com/kubernetes/kubernetes.git", shallow: true },
  { name: "tensorflow", url: "https://github.com/tensorflow/tensorflow.git", shallow: true },
  { name: "pytorch", url: "https://github.com/pytorch/pytorch.git", shallow: true },
];

interface BenchResult {
  repo: string;
  files: number;
  dirs: number;
  rmTime: number;
  rqTime: number;
  speedup: number;
}

function countFilesAndDirs(path: string): { files: number; dirs: number } {
  let files = 0;
  let dirs = 0;
  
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

async function cloneRepo(config: RepoConfig): Promise<boolean> {
  const repoPath = join(REPOS_DIR, config.name);
  
  if (existsSync(repoPath)) {
    console.log(`  [cached] ${config.name}`);
    return true;
  }
  
  console.log(`  [cloning] ${config.name}...`);
  const args = config.shallow 
    ? ["git", "clone", "--depth", "1", config.url, repoPath]
    : ["git", "clone", config.url, repoPath];
    
  const proc = Bun.spawn(args, { stdout: "ignore", stderr: "ignore" });
  const exitCode = await proc.exited;
  
  if (exitCode !== 0) {
    console.log(`  [FAILED] ${config.name}`);
    return false;
  }
  
  return true;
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

async function runRepoBenchmark(config: RepoConfig, iterations: number = 3): Promise<BenchResult | null> {
  const sourcePath = join(REPOS_DIR, config.name);
  
  if (!existsSync(sourcePath)) {
    return null;
  }
  
  console.log(`\nBenchmarking: ${config.name}`);
  
  const { files, dirs } = countFilesAndDirs(sourcePath);
  console.log(`  Files: ${files}, Directories: ${dirs}`);
  
  const rmTimes: number[] = [];
  const rqTimes: number[] = [];
  
  for (let i = 0; i < iterations; i++) {
    const rmPath = join(BENCHMARK_DIR, `rm_${config.name}_${i}`);
    const rqPath = join(BENCHMARK_DIR, `rq_${config.name}_${i}`);
    
    cpSync(sourcePath, rmPath, { recursive: true });
    cpSync(sourcePath, rqPath, { recursive: true });
    
    const rmTime = await benchmarkRm(rmPath);
    rmTimes.push(rmTime);
    
    const rqTime = await benchmarkRq(rqPath);
    rqTimes.push(rqTime);
    
    console.log(`  Iter ${i + 1}: rm=${rmTime.toFixed(1)}ms, rq=${rqTime.toFixed(1)}ms`);
  }
  
  const avgRm = rmTimes.reduce((a, b) => a + b, 0) / rmTimes.length;
  const avgRq = rqTimes.reduce((a, b) => a + b, 0) / rqTimes.length;
  const speedup = avgRm / avgRq;
  
  console.log(`  AVG: rm=${avgRm.toFixed(1)}ms, rq=${avgRq.toFixed(1)}ms, speedup=${speedup.toFixed(2)}x`);
  
  return { repo: config.name, files, dirs, rmTime: avgRm, rqTime: avgRq, speedup };
}

async function main() {
  console.log("=" .repeat(70));
  console.log("RQ vs RM - Real World Benchmark (Popular Open Source Repos)");
  console.log("=".repeat(70));
  
  if (existsSync(BENCHMARK_DIR)) {
    rmSync(BENCHMARK_DIR, { recursive: true, force: true });
  }
  mkdirSync(BENCHMARK_DIR, { recursive: true });
  mkdirSync(REPOS_DIR, { recursive: true });
  
  console.log("\nCloning repositories...");
  for (const repo of REPOS) {
    await cloneRepo(repo);
  }
  
  console.log("\n" + "=".repeat(70));
  console.log("Running Benchmarks");
  console.log("=".repeat(70));
  
  const results: BenchResult[] = [];
  
  for (const repo of REPOS) {
    const result = await runRepoBenchmark(repo);
    if (result) results.push(result);
  }
  
  console.log("\n" + "=".repeat(70));
  console.log("SUMMARY");
  console.log("=".repeat(70));
  
  console.log("\n| Repository    | Files   | Dirs   | rm (ms)  | rq (ms)  | Speedup |");
  console.log("|---------------|---------|--------|----------|----------|---------|");
  
  let slowCases = 0;
  for (const r of results) {
    const speedupStr = r.speedup >= 1.0
      ? `${r.speedup.toFixed(2)}x`
      : `${(1/r.speedup).toFixed(2)}x SLOWER`;
    const marker = r.speedup < 1.0 ? " !!" : "";
    console.log(`| ${r.repo.padEnd(13)} | ${String(r.files).padStart(7)} | ${String(r.dirs).padStart(6)} | ${r.rmTime.toFixed(1).padStart(8)} | ${r.rqTime.toFixed(1).padStart(8)} | ${speedupStr.padEnd(7)}${marker} |`);
    if (r.speedup < 1.0) slowCases++;
  }
  
  const avgSpeedup = results.reduce((a, b) => a + b.speedup, 0) / results.length;
  console.log(`\nOverall Average Speedup: ${avgSpeedup.toFixed(2)}x`);
  
  if (slowCases > 0) {
    console.log(`\n!! WARNING: rq was SLOWER than rm in ${slowCases} case(s) !!`);
  }
  
  if (existsSync(BENCHMARK_DIR)) {
    rmSync(BENCHMARK_DIR, { recursive: true, force: true });
  }
  
  console.log("\nBenchmark complete.");
}

main();
