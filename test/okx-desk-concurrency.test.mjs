import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deskStoreDocument, syncOkxDeskStore } from "../src/okx-desk-ledger.mjs";

test("overlapping desk saves publish one complete document and leave no temporary files", async t => {
  const stateDir = await mkdtemp(join(tmpdir(), "desk-concurrent-"));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const ledgers = Array.from({ length: 12 }, (_, i) => ({
    source: { kind: "copy", readAt: String(i) }, shifts: [{ id: String(i), text: "x".repeat(1024 * i) }]
  }));
  const results = await Promise.all(ledgers.map(ledger => syncOkxDeskStore(ledger, { stateDir })));
  assert.ok(results.every(result => result.source.store === "current"));
  const saved = await readFile(join(stateDir, "okx-desk/shifts.json"), "utf8");
  assert.ok(ledgers.some(ledger => saved === JSON.stringify(deskStoreDocument(ledger)) + "\n"));
  assert.deepEqual(await readdir(join(stateDir, "okx-desk")), ["shifts.json"]);
});
