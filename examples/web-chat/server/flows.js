// The engine in the sandbox, with the example flows and made-up connections, behind its own
// MCP tools. Nothing is kept: the database is in memory, and the made-up services write to a
// temporary folder.

import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxConnections } from "../../../connections/sandbox.js";
import { readCard } from "../../../src/card.js";
import { createEngine, createMcp, loadFlow, openStore, startClock } from "../../../src/index.js";

const root = join(import.meta.dirname, "../../..");
// One made-up person, with the permissions of the example flows, so they can ask for a refund and approve it too.
const USER = { id: "you", permissions: ["posts:write", "posts:publish", "accounts:sign_up", "accounts:support", "payments:support", "refunds:request", "refunds:approve", "refunds:support"] };

export async function createFlows({ ollama, onProblem = console.error } = {}) {
  const folders = readdirSync(join(root, "flows"), { withFileTypes: true }).filter((one) => one.isDirectory());
  const flows = await Promise.all(folders.map((one) => loadFlow(join(root, "flows", one.name))));
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows, environment: { name: "sandbox", connections: sandboxConnections(mkdtempSync(join(tmpdir(), "flows-web-chat-"))), ollama } });
  const stopClock = startClock(engine, { onProblem });
  const page = readCard();
  const mcp = createMcp({ engine, page, userOf: () => USER, onProblem });

  // Asks the MCP address without a network, the way a client would.
  let last = 0;
  async function ask(method, params) {
    const response = await mcp.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++last, method, params }) }));
    const text = await response.text();
    const { result, error } = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text);
    if (error) throw new Error(error.message);
    return result;
  }

  return {
    page,
    tools: async () => (await ask("tools/list", {})).tools,
    // A call the server can't read, such as one with a wrong shape, is an answer too: the model reads why.
    call: (name, input) => ask("tools/call", { name, arguments: input }).catch((error) => ({ isError: true, content: [{ type: "text", text: error.message }] })),
    close: () => stopClock?.(),
  };
}
