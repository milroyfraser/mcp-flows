// Tests a flow in the sandbox and, when it passes, publishes that version for live use:
//
//   npm run go-live -- flows/publish-post
//
// Add --accept-limits when it may do something that can't be undone without asking anyone.
// It says first what that is.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIVE } from "../connections/live.js";
import { sandboxConnections } from "../connections/sandbox.js";
import { publish } from "./publish.js";
import { Refusal } from "./refusal.js";
import { openStore } from "./store.js";

const words = process.argv.slice(2);
const [folder, ...more] = words.filter((word) => !word.startsWith("--"));
const odd = words.filter((word) => word.startsWith("--") && word !== "--accept-limits");
if (!folder || more.length || odd.length) {
  console.error("Say which flow: npm run go-live -- flows/publish-post");
  process.exit(1);
}
const data = process.env.FLOWS_DATA ?? join(import.meta.dirname, "../data/live");
mkdirSync(data, { recursive: true, mode: 0o700 });
const fakes = mkdtempSync(join(tmpdir(), "flows-"));
const store = openStore({ path: join(data, "flows.sqlite"), environment: "live" });
try {
  const { flow, version, already } = await publish({ folder, home: join(data, "published"), store, connections: sandboxConnections(fakes), user: { id: "operator" }, acceptLimits: words.includes("--accept-limits"), ollama: process.env.FLOWS_OLLAMA, live: LIVE });
  console.log(already ? `${flow} ${version} is published already. Nothing changed.` : `Published ${flow} ${version}.`);
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  console.error(`Nothing was published.\n${error.message}`);
  process.exitCode = 1;
} finally {
  store.close();
  rmSync(fakes, { recursive: true, force: true });
}
