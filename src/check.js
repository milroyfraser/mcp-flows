// Walks every flow through the sandbox:  npm run check
// Or only some:  npm run check -- flows/sign-up

import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxConnections } from "../connections/sandbox.js";
import { loadFlow } from "./manifest.js";
import { readWalks, walkFlow } from "./walk.js";

const home = join(import.meta.dirname, "../flows");
const asked = process.argv.slice(2);
const folders = asked.length ? asked : readdirSync(home, { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => join(home, one.name));

for (const folder of folders) {
  const data = mkdtempSync(join(tmpdir(), "flows-"));
  try {
    const definition = await loadFlow(folder);
    const { flow, version } = definition.manifest;
    const { passed, walks, problems } = await walkFlow({ definition, walks: readWalks(folder), connections: sandboxConnections(data) });
    console.log(`${passed ? "Passed" : "Failed"}: ${flow} ${version}`);
    for (const { name, problem } of walks) console.log(`  ${problem ? "✖" : "✔"} ${name}`);
    for (const problem of problems) console.log(`  ${problem}`);
    if (!passed) process.exitCode = 1;
  } catch (error) {
    console.log(`Failed: ${folder}\n  ${error.message}`);
    process.exitCode = 1;
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
}
