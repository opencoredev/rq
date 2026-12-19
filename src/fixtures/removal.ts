// Run in a separate Bun process so filesystem mocks cannot affect other tests.
import { mock } from "bun:test";
import fs from "node:fs";
import promises from "node:fs/promises";

function remove(path: string) {
  if (path.endsWith("denied")) throw Object.assign(new Error("denied"), { code: "EACCES" });
  if (path.endsWith("missing")) throw Object.assign(new Error("missing"), { code: "ENOENT" });
}

function entries(path: string) {
  if (!path.endsWith("/tree")) return [];
  const dirs = Array.from({ length: 999 }, (_, i) => "dir" + i);
  return [
    ...[...dirs, "denied", "missing"].map(name => ({ name, isDirectory: () => true })),
    ...Array.from({ length: 2003 }, (_, i) => ({ name: "file" + i, isDirectory: () => false })),
  ];
}

mock.module("node:fs", () => ({
  ...fs,
  existsSync: () => true,
  lstatSync: (path: string) => ({ isDirectory: () => /\/(dir|tree)/.test(path) }),
  readdirSync: entries,
  unlinkSync: (path: string) => console.log("unlink", path),
  rmdirSync: (path: string) => {
    if (process.argv[2] === "counts") return remove(path);
    console.log("rmdir", path);
  },
}));
mock.module("node:fs/promises", () => ({
  ...promises,
  unlink: async (path: string) => remove(path),
  rmdir: async (path: string) => remove(path),
}));

if (process.argv[2] === "counts") {
  const { rq } = await import("../rq");
  const result = await rq(process.argv.slice(3), { recursive: true, force: true });
  console.log(JSON.stringify(result));
} else {
  await import("../cli");
}
