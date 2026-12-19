import { test, expect, beforeEach, afterEach } from "bun:test";
import { rq } from "./rq";
import { mkdirSync, writeFileSync, existsSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const TEST_DIR = "/tmp/rq-test";

function cleanup() {
  if (existsSync(TEST_DIR)) {
    const rmAll = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) {
          rmAll(p);
          rmdirSync(p);
        } else {
          unlinkSync(p);
        }
      }
    };
    rmAll(TEST_DIR);
    rmdirSync(TEST_DIR);
  }
}

beforeEach(() => {
  cleanup();
  mkdirSync(TEST_DIR, { recursive: true });
});

afterEach(() => {
  cleanup();
});

test("deletes a single file", async () => {
  const file = join(TEST_DIR, "test.txt");
  writeFileSync(file, "hello");
  
  const result = await rq([file], { force: true });
  
  expect(result.deleted).toBe(1);
  expect(result.errors).toHaveLength(0);
  expect(existsSync(file)).toBe(false);
});

test("interactive mode leaves a top-level file in place on refusal", () => {
  const file = join(TEST_DIR, "keep.txt");
  writeFileSync(file, "hello");

  const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "-i", file], {
    stdin: Buffer.from("no\n"),
  });

  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain(file);
  expect(existsSync(file)).toBe(true);
});

test("deletes multiple files", async () => {
  const files = [
    join(TEST_DIR, "a.txt"),
    join(TEST_DIR, "b.txt"),
    join(TEST_DIR, "c.txt"),
  ];
  
  for (const f of files) writeFileSync(f, "content");
  
  const result = await rq(files, { force: true });
  
  expect(result.deleted).toBe(3);
  for (const f of files) expect(existsSync(f)).toBe(false);
});

test("fails to delete directory without -r flag", async () => {
  const dir = join(TEST_DIR, "subdir");
  mkdirSync(dir);
  
  const result = await rq([dir]);
  
  expect(result.errors.length).toBeGreaterThan(0);
  expect(result.errors[0]).toContain("Is a directory");
  expect(existsSync(dir)).toBe(true);
});

test("deletes directory with -r flag", async () => {
  const dir = join(TEST_DIR, "subdir");
  mkdirSync(dir);
  writeFileSync(join(dir, "file.txt"), "content");
  
  const result = await rq([dir], { recursive: true, force: true });
  
  expect(result.deleted).toBeGreaterThan(0);
  expect(existsSync(dir)).toBe(false);
});

test("deletes nested directories recursively", async () => {
  const base = join(TEST_DIR, "nested");
  mkdirSync(join(base, "a", "b", "c"), { recursive: true });
  writeFileSync(join(base, "root.txt"), "root");
  writeFileSync(join(base, "a", "a.txt"), "a");
  writeFileSync(join(base, "a", "b", "b.txt"), "b");
  writeFileSync(join(base, "a", "b", "c", "c.txt"), "c");
  
  const result = await rq([base], { recursive: true, force: true });
  
  expect(result.deleted).toBeGreaterThan(0);
  expect(existsSync(base)).toBe(false);
});

test("handles nonexistent files with -f flag", async () => {
  const file = join(TEST_DIR, "nonexistent.txt");
  
  const result = await rq([file], { force: true });
  
  expect(result.errors).toHaveLength(0);
});

test("reports error for nonexistent files without -f flag", async () => {
  const file = join(TEST_DIR, "nonexistent.txt");
  
  const result = await rq([file]);
  
  expect(result.errors.length).toBeGreaterThan(0);
  expect(result.errors[0]).toContain("No such file or directory");
});

test("refuses to delete root directory", async () => {
  const result = await rq(["/"]);
  
  expect(result.errors.length).toBeGreaterThan(0);
  expect(result.errors[0]).toContain("preserve-root");
});

test("refuses to delete . directory", async () => {
  const result = await rq(["."]);
  
  expect(result.errors.length).toBeGreaterThan(0);
});

test("refuses to delete .. directory", async () => {
  const result = await rq([".."], { recursive: true, force: true });
  
  expect(result.errors.length).toBeGreaterThan(0);
});

test("deletes empty directory with -d flag", async () => {
  const dir = join(TEST_DIR, "empty");
  mkdirSync(dir);
  
  const result = await rq([dir], { directory: true });
  
  expect(result.deleted).toBe(1);
  expect(existsSync(dir)).toBe(false);
});

test("handles mixed files and directories", async () => {
  const file = join(TEST_DIR, "file.txt");
  const dir = join(TEST_DIR, "dir");
  writeFileSync(file, "content");
  mkdirSync(dir);
  writeFileSync(join(dir, "inner.txt"), "inner");
  
  const result = await rq([file, dir], { recursive: true, force: true });
  
  expect(result.deleted).toBeGreaterThan(0);
  expect(existsSync(file)).toBe(false);
  expect(existsSync(dir)).toBe(false);
});

test("handles many files efficiently", async () => {
  const dir = join(TEST_DIR, "many");
  mkdirSync(dir);
  
  for (let i = 0; i < 1000; i++) {
    writeFileSync(join(dir, `file${i}.txt`), `content${i}`);
  }
  
  const start = performance.now();
  const result = await rq([dir], { recursive: true, force: true });
  const elapsed = performance.now() - start;
  
  expect(result.deleted).toBeGreaterThan(1000);
  expect(existsSync(dir)).toBe(false);
  expect(elapsed).toBeLessThan(5000);
});
