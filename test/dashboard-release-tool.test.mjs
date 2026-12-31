import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

test("the installed guard loads its trusted release list outside the checkout", async t => {
  const directory = await mkdtemp(join(tmpdir(), "dashboard-tool-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const target = join(directory, "version");
  const prepare = () => spawnSync(process.execPath, ["scripts/prepare-dashboard-release-tool.mjs", target], { encoding: "utf8" });
  const result = prepare();
  assert.equal(result.status, 0, result.stderr);
  await symlink("version", join(directory, "current"));
  const entry = join(directory, "current/stage.mjs");
  const tool = await import(pathToFileURL(entry));
  assert.equal(typeof tool.stageDashboardRelease, "function");
  assert.deepEqual(await readFile(entry), await readFile("ops/dashboard-release/stage.mjs"));
  assert.deepEqual(await readFile(join(target, "personal-assets/dashboard-release-files.mjs")),
    await readFile("ops/personal-assets/dashboard-release-files.mjs"));
  const cli = spawnSync(process.execPath, [entry], { encoding: "utf8" });
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr, /Use as root/);
  assert.notEqual(prepare().status, 0, "existing tool releases are immutable");
});
