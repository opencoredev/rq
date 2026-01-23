#!/usr/bin/env bun
import { rq } from "../src/rq";
import { mkdirSync, existsSync, rmSync, cpSync, readdirSync } from "node:fs";
import { join } from "node:path";

const TEST_DIR = "/tmp/rq-node-modules-test";
const REPOS_DIR = "/tmp/rq-node-modules-repos";

interface Project {
  name: string;
  url: string;
}

const PROJECTS: Project[] = [
  { name: "create-react-app", url: "https://github.com/facebook/create-react-app.git" },
  { name: "vite", url: "https://github.com/vitejs/vite.git" },
  { name: "express", url: "https://github.com/expressjs/express.git" },
  { name: "lodash", url: "https://github.com/lodash/lodash.git" },
  { name: "axios", url: "https://github.com/axios/axios.git" },
];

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

async function cloneAndInstall(project: Project): Promise<string | null> {
  const repoPath = join(REPOS_DIR, project.name);
  const nodeModulesPath = join(repoPath, "node_modules");
  
  if (existsSync(nodeModulesPath)) {
    console.log(`  [cached] ${project.name}/node_modules`);
    return nodeModulesPath;
  }
  
  if (!existsSync(repoPath)) {
    console.log(`  [cloning] ${project.name}...`);
    const cloneProc = Bun.spawn(["git", "clone", "--depth", "1", project.url, repoPath], { stdout: "ignore", stderr: "ignore" });
    if (await cloneProc.exited !== 0) {
      console.log(`  [FAILED clone] ${project.name}`);
      return null;
    }
  }
  
  console.log(`  [npm install] ${project.name}...`);
  const installProc = Bun.spawn(["npm", "install", "--legacy-peer-deps"], { cwd: repoPath, stdout: "ignore", stderr: "ignore" });
  if (await installProc.exited !== 0) {
    const bunProc = Bun.spawn(["bun", "install"], { cwd: repoPath, stdout: "ignore", stderr: "ignore" });
    await bunProc.exited;
  }
  
  if (!existsSync(nodeModulesPath)) {
    console.log(`  [FAILED install] ${project.name}`);
    return null;
  }
  
  return nodeModulesPath;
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

async function runBenchmark(project: Project, nodeModulesPath: string, iterations: number = 3) {
  console.log(`\nBenchmarking: ${project.name}/node_modules`);
  
  const { files, dirs } = countContents(nodeModulesPath);
  console.log(`  Files: ${files}, Dirs: ${dirs}`);
  
  const rmTimes: number[] = [];
  const rqTimes: number[] = [];
  
  for (let i = 0; i < iterations; i++) {
    const rmPath = join(TEST_DIR, `rm_${project.name}_${i}`);
    const rqPath = join(TEST_DIR, `rq_${project.name}_${i}`);
    
    cpSync(nodeModulesPath, rmPath, { recursive: true });
    cpSync(nodeModulesPath, rqPath, { recursive: true });
    
    const rmTime = await benchmarkRm(rmPath);
    rmTimes.push(rmTime);
    
    const rqTime = await benchmarkRq(rqPath);
    rqTimes.push(rqTime);
    
    console.log(`  Iter ${i+1}: rm=${rmTime.toFixed(0)}ms, rq=${rqTime.toFixed(0)}ms`);
  }
  
  const avgRm = rmTimes.reduce((a, b) => a + b, 0) / rmTimes.length;
  const avgRq = rqTimes.reduce((a, b) => a + b, 0) / rqTimes.length;
  const speedup = avgRm / avgRq;
  
  return { name: project.name, files, dirs, rmTime: avgRm, rqTime: avgRq, speedup };
}

async function main() {
  console.log("=".repeat(70));
  console.log("RQ vs RM - Real node_modules Benchmark");
  console.log("=".repeat(70));
  
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true });
  mkdirSync(TEST_DIR, { recursive: true });
  mkdirSync(REPOS_DIR, { recursive: true });
  
  console.log("\nPreparing projects...");
  const validProjects: Array<{ project: Project; path: string }> = [];
  
  for (const project of PROJECTS) {
    const path = await cloneAndInstall(project);
    if (path) validProjects.push({ project, path });
  }
  
  console.log("\n" + "=".repeat(70));
  console.log("Running Benchmarks");
  console.log("=".repeat(70));
  
  const results: Array<{ name: string; files: number; dirs: number; rmTime: number; rqTime: number; speedup: number }> = [];
  
  for (const { project, path } of validProjects) {
    const result = await runBenchmark(project, path);
    results.push(result);
  }
  
  console.log("\n" + "=".repeat(70));
  console.log("SUMMARY - node_modules deletion");
  console.log("=".repeat(70));
  
  console.log("\n| Project           | Files   | Dirs   | rm (ms) | rq (ms) | Speedup |");
  console.log("|-------------------|---------|--------|---------|---------|---------|");
  
  for (const r of results) {
    const speedupStr = r.speedup >= 1.0 ? `${r.speedup.toFixed(2)}x` : `${(1/r.speedup).toFixed(2)}x SLOW`;
    console.log(`| ${r.name.padEnd(17)} | ${String(r.files).padStart(7)} | ${String(r.dirs).padStart(6)} | ${r.rmTime.toFixed(0).padStart(7)} | ${r.rqTime.toFixed(0).padStart(7)} | ${speedupStr.padEnd(7)} |`);
  }
  
  const avgSpeedup = results.reduce((a, b) => a + b.speedup, 0) / results.length;
  console.log(`\nnode_modules Average Speedup: ${avgSpeedup.toFixed(2)}x`);
  
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true });
}

main();
