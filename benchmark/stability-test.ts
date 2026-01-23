#!/usr/bin/env bun
import { rq } from "../src/rq";
import { mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const TEST_DIR = "/tmp/rq-stability";

async function test(name: string, count: number, iterations: number = 15) {
  const rmTimes: number[] = [];
  const rqTimes: number[] = [];
  
  for (let i = 0; i < iterations; i++) {
    const rmPath = join(TEST_DIR, `rm_${i}`);
    const rqPath = join(TEST_DIR, `rq_${i}`);
    
    if (existsSync(rmPath)) rmSync(rmPath, { recursive: true, force: true });
    if (existsSync(rqPath)) rmSync(rqPath, { recursive: true, force: true });
    mkdirSync(rmPath, { recursive: true });
    mkdirSync(rqPath, { recursive: true });
    
    for (let j = 0; j < count; j++) {
      writeFileSync(join(rmPath, `f${j}`), "x");
      writeFileSync(join(rqPath, `f${j}`), "x");
    }
    
    const rmStart = Bun.nanoseconds();
    const proc = Bun.spawn(["rm", "-rf", rmPath], { stdout: "ignore", stderr: "ignore" });
    await proc.exited;
    rmTimes.push((Bun.nanoseconds() - rmStart) / 1_000_000);
    
    const rqStart = Bun.nanoseconds();
    await rq([rqPath], { recursive: true, force: true });
    rqTimes.push((Bun.nanoseconds() - rqStart) / 1_000_000);
  }
  
  rmTimes.sort((a,b) => a-b);
  rqTimes.sort((a,b) => a-b);
  
  const trimmed = Math.floor(iterations * 0.2);
  const trimmedRm = rmTimes.slice(trimmed, -trimmed || undefined);
  const trimmedRq = rqTimes.slice(trimmed, -trimmed || undefined);
  const rmAvg = trimmedRm.reduce((a,b) => a+b, 0) / trimmedRm.length;
  const rqAvg = trimmedRq.reduce((a,b) => a+b, 0) / trimmedRq.length;
  
  const speedup = rmAvg / rqAvg;
  const status = speedup >= 1.0 ? `${speedup.toFixed(2)}x FASTER` : `${(1/speedup).toFixed(2)}x SLOWER !!`;
  console.log(`${name.padEnd(15)}: rm=${rmAvg.toFixed(1).padStart(6)}ms  rq=${rqAvg.toFixed(1).padStart(6)}ms  -> ${status}`);
}

async function main() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true });
  mkdirSync(TEST_DIR, { recursive: true });
  
  console.log("Stability test with 15 iterations (trimmed mean, removing top/bottom 20%):\n");
  console.log("Flat files (no subdirectories):");
  await test("flat-100", 100);
  await test("flat-500", 500);
  await test("flat-1000", 1000);
  await test("flat-2000", 2000);
  await test("flat-3000", 3000);
  await test("flat-5000", 5000);
  await test("flat-7500", 7500);
  await test("flat-10000", 10000);
  
  rmSync(TEST_DIR, { recursive: true, force: true });
}

main();
