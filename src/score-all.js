// Runs the examples of every prompt tool in flows/ against its model, and prints the scores:
//
//   npm run score
//   npm run score -- ollama/llama3.2    tries another model, and changes nothing
//
// It needs Ollama on this computer. FLOWS_OLLAMA is its address when it isn't the usual one.

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { loadFlow } from "./manifest.js";
import { liveProblems, scoreTool } from "./score.js";

const folder = join(import.meta.dirname, "../flows");
const other = process.argv[2];

for (const one of readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
  const { manifest, tools } = await loadFlow(join(folder, one.name));
  for (const [name, tool] of Object.entries(tools).filter(([, { deterministic }]) => !deterministic)) {
    try {
      const began = Date.now();
      const { model, right, total, wrong } = await scoreTool(name, other ? { ...tool, model: other } : tool, { address: process.env.FLOWS_OLLAMA });
      console.log(`\n${manifest.flow}, ${name}, with ${model}: ${right} of ${total} right, in ${Math.round((Date.now() - began) / 1000)} seconds.`);
      for (const { example, input, answer, given, problem, hidden } of wrong) console.log(`- Example ${example}${hidden ? " (hidden)" : ""}: ${JSON.stringify(input)}\n  Right: ${JSON.stringify(answer)}. Given: ${given ? JSON.stringify(given) : "nothing"}.${problem ? ` ${problem}` : ""}`);
    } catch (error) {
      console.error(`\n${manifest.flow}, ${name}: no score. ${error.message}`);
      process.exitCode = 1;
    }
    for (const problem of liveProblems(name, tool)) console.log(`Not ready for real use. ${problem}`);
  }
}
