import { rq } from "../src/rq";
import { mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const BENCHMARK_DIR = "/tmp/rq-benchmark";

interface BenchmarkConfig {
  name: string;
  fileCount: number;
  dirDepth: number;
  filesPerDir: number;
  fileSizeBytes: number;
}

const configs: BenchmarkConfig[] = [
  { name: "small", fileCount: 100, dirDepth: 3, filesPerDir: 10, fileSizeBytes: 100 },
  { name: "medium", fileCount: 1000, dirDepth: 5, filesPerDir: 20, fileSizeBytes: 1024 },
  { name: "large", fileCount: 10000, dirDepth: 8, filesPerDir: 50, fileSizeBytes: 1024 },
  { name: "flat-10k", fileCount: 10000, dirDepth: 1, filesPerDir: 10000, fileSizeBytes: 100 },
  { name: "flat-50k", fileCount: 50000, dirDepth: 1, filesPerDir: 50000, fileSizeBytes: 100 },
  { name: "deep", fileCount: 5000, dirDepth: 20, filesPerDir: 10, fileSizeBytes: 512 },
  { name: "wide", fileCount: 20000, dirDepth: 3, filesPerDir: 500, fileSizeBytes: 256 },
];

function createTestStructure(basePath: string, config: BenchmarkConfig): number {
  let totalFiles = 0;
  const fileContent = Buffer.alloc(config.fileSizeBytes, "x");
  
  function createLevel(path: string, depth: number) {
    if (depth >= config.dirDepth) return;
    
    mkdirSync(path, { recursive: true });
    
    for (let i = 0; i < config.filesPerDir && totalFiles < config.fileCount; i++) {
      const filePath = join(path, `file_${i}.txt`);
      writeFileSync(filePath, fileContent);
      totalFiles++;
    }
    
    if (depth + 1 < config.dirDepth) {
      const subDirs = Math.min(5, Math.ceil(config.filesPerDir / 10));
      for (let i = 0; i < subDirs; i++) {
        createLevel(join(path, `dir_${i}`), depth + 1);
      }
    }
  }
  
  createLevel(basePath, 0);
  return totalFiles;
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

async function runBenchmark(config: BenchmarkConfig, iterations: number = 3) {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`Benchmark: ${config.name.toUpperCase()}`);
  console.log(`Files: ${config.fileCount}, Depth: ${config.dirDepth}, Files/Dir: ${config.filesPerDir}`);
  console.log("=".repeat(60));
  
  const rmTimes: number[] = [];
  const rqTimes: number[] = [];
  
  for (let i = 0; i < iterations; i++) {
    const rmPath = join(BENCHMARK_DIR, `rm_${config.name}_${i}`);
    const rqPath = join(BENCHMARK_DIR, `rq_${config.name}_${i}`);
    
    if (existsSync(rmPath)) rmSync(rmPath, { recursive: true, force: true });
    if (existsSync(rqPath)) rmSync(rqPath, { recursive: true, force: true });
    
    const filesCreated = createTestStructure(rmPath, config);
    createTestStructure(rqPath, config);
    
    console.log(`  Iteration ${i + 1}/${iterations}: Created ${filesCreated} files`);
    
    const rmTime = await benchmarkRm(rmPath);
    rmTimes.push(rmTime);
    
    const rqTime = await benchmarkRq(rqPath);
    rqTimes.push(rqTime);
    
    console.log(`    rm:  ${rmTime.toFixed(2)}ms`);
    console.log(`    rq:  ${rqTime.toFixed(2)}ms`);
  }
  
  const avgRm = rmTimes.reduce((a, b) => a + b, 0) / rmTimes.length;
  const avgRq = rqTimes.reduce((a, b) => a + b, 0) / rqTimes.length;
  const speedup = avgRm / avgRq;
  
  console.log(`\n  RESULTS:`);
  console.log(`    rm average:  ${avgRm.toFixed(2)}ms`);
  console.log(`    rq average:  ${avgRq.toFixed(2)}ms`);
  console.log(`    Speedup:     ${speedup.toFixed(2)}x ${speedup >= 1 ? "FASTER" : "SLOWER"}`);
  
  return { config: config.name, rmAvg: avgRm, rqAvg: avgRq, speedup };
}

async function main() {
  console.log("RQ vs RM Benchmark Suite");
  console.log("========================\n");
  
  if (existsSync(BENCHMARK_DIR)) {
    rmSync(BENCHMARK_DIR, { recursive: true, force: true });
  }
  mkdirSync(BENCHMARK_DIR, { recursive: true });
  
  const results: Array<{ config: string; rmAvg: number; rqAvg: number; speedup: number }> = [];
  
  for (const config of configs) {
    const result = await runBenchmark(config);
    results.push(result);
  }
  
  console.log("\n" + "=".repeat(60));
  console.log("SUMMARY");
  console.log("=".repeat(60));
  console.log("\n| Test      | rm (ms)   | rq (ms)   | Speedup |");
  console.log("|-----------|-----------|-----------|---------|");
  
  for (const r of results) {
    const speedupStr = r.speedup >= 1 
      ? `${r.speedup.toFixed(2)}x` 
      : `${(1/r.speedup).toFixed(2)}x slower`;
    console.log(`| ${r.config.padEnd(9)} | ${r.rmAvg.toFixed(2).padStart(9)} | ${r.rqAvg.toFixed(2).padStart(9)} | ${speedupStr.padEnd(7)} |`);
  }
  
  const avgSpeedup = results.reduce((a, b) => a + b.speedup, 0) / results.length;
  console.log(`\nOverall Average Speedup: ${avgSpeedup.toFixed(2)}x`);
  
  if (existsSync(BENCHMARK_DIR)) {
    rmSync(BENCHMARK_DIR, { recursive: true, force: true });
  }
  
  console.log("\nBenchmark complete. Cleanup done.");
}

main();
