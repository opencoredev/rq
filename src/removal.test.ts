import { expect, test } from "bun:test";
import { join } from "node:path";

function run(flags: string[], names: string[], input = "") {
  const operands = names.map(name => "/.rq-fixture/" + name);
  const result = Bun.spawnSync([
    process.execPath, join(import.meta.dir, "fixtures/removal.ts"), ...flags, ...operands,
  ], { stdin: Buffer.from(input) });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
  return result.stdout.toString();
}

test("the last force or interactive option controls prompting", () => {
  for (const flags of [["-i", "-f"], ["-if"], ["-i", "--force"]]) {
    const output = run([...flags, "-d"], ["file", "dir"]);
    expect(output).toBe("unlink /.rq-fixture/file\nrmdir /.rq-fixture/dir\n");
  }
  const prompt = run(["-fi"], ["file"], "no\n");
  expect(prompt).toContain("remove regular file");
  expect(prompt).not.toContain("unlink");
});

test("-I asks once for a batch or recursive removal and honors refusal", () => {
  const batch = ["a", "b", "c", "d"];
  const yes = run(["-iI"], batch, "yes\n");
  expect(yes.match(/\?/g)).toHaveLength(1);
  expect(yes.match(/unlink/g)).toHaveLength(4);
  expect(run(["-I"], batch, "no\n")).not.toContain("unlink");
  expect(run(["-Ir"], ["dir"])).not.toContain("rmdir");
  expect(run(["-I"], batch.slice(1)).match(/unlink/g)).toHaveLength(3);
  expect(run(["-If"], batch).match(/unlink/g)).toHaveLength(4);
});

test("force counts only successful file and serial directory removals", () => {
  const output = run(["counts"], ["ok", "denied", "missing", "dir", "dir-denied", "dir-missing"]);
  expect(JSON.parse(output)).toEqual({
    deleted: 2, skipped: 0,
    errors: [
      "rq: cannot remove '/.rq-fixture/denied': denied",
      "rq: cannot remove '/.rq-fixture/dir-denied': denied",
    ],
  });
});

test("force counts only successful concurrent directory removals", () => {
  // 1001 directories and 2003 files select the parallel removal branch.
  const output = run(["counts"], ["tree"]);
  expect(JSON.parse(output)).toEqual({
    deleted: 2003 + 999 + 1, skipped: 0,
    errors: ["rq: cannot remove '/.rq-fixture/tree/denied': denied"],
  });
});
