import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadFlow, readWalks, walkFlow } from "../src/index.js";

test("the quickstart's flow works as it's written there", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const page = readFileSync(join(import.meta.dirname, "../docs/quickstart.md"), "utf8");
  const files = [...page.matchAll(/^```\w+ (\S+)\n(.*?)^```$/gms)].map(([, name, text]) => (writeFileSync(join(folder, name), text), name));
  assert.deepEqual(files, ["flow.json", "index.js", "walks.json"]);
  const walks = readWalks(folder);
  const definition = await loadFlow(folder);
  assert.deepEqual((await walkFlow({ definition, walks, connections: {} })).problems, []);
  assert.deepEqual((await walkFlow({ definition, walks: walks.slice(0, 2), connections: {} })).problems, ["No walk takes the line from review to refused (days_off:approve, refuse)."]);
});
