// Shows the view in a browser without Claude, with made-up data:  npm run preview
// Add ?example=sign-up, ?example=refund-request or ?example=refund for another flow.
// A view has no boxes: add &say=<action>:<JSON> to play the assistant passing on what the
// person said, such as &say=reject:{"reason":"Too late."}
// It's a client that shows views, in as few lines as possible. Nothing is kept.

import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakePayments } from "../../connections/fake-payments.js";
import { sandboxConnections } from "../../connections/sandbox.js";
import { readView } from "../../src/view.js";
import { createEngine, createMcp, loadFlow, openStore } from "../../src/index.js";
import { pretendOllama } from "./pretend-ollama.js";

const folder = join(import.meta.dirname, "../..");
const data = mkdtempSync(join(tmpdir(), "flows-"));
// The first look finds no payment yet, to see that view too.
let looks = 0;
const connections = {
  ...sandboxConnections(data),
  database: { find: () => ({ known: true }) },
  payments: fakePayments({ file: join(data, "payments.jsonl"), answer: () => (looks++ % 2 ? "paid" : "open") }),
};
// It only knows one word, so the preview needs no Ollama.
const { address } = await pretendOllama({ answer: ({ reason }) => ({ kind: /broken/i.test(reason) ? "damaged" : "other" }) });
const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: await Promise.all(["flows/publish-post", "flows/sign-up", "flows/refund-request", "test/fixtures/refund"].map((path) => loadFlow(join(folder, path)))), environment: { name: "sandbox", connections, ollama: address } });
const user = { id: "operator", permissions: ["posts:write", "posts:publish", "accounts:sign_up", "accounts:support", "refunds:request", "refunds:approve", "refunds:support"] };
const mcp = createMcp({ engine, page: readView(), userOf: () => user, onProblem: console.error });

async function ask(body) {
  const response = await mcp.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", ...body }) }));
  const text = await response.text();
  return JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text);
}
const draft = (query) => ({
  title: query.get("title") ?? "The engine runs its first flow",
  text: query.get("text") ?? "Flows can now run a flow from start to end.\n\n## What works\n\n- A map that's checked before it runs\n- Views that a person has to press",
  summary: "What works in Flows, and what comes next.",
  link: query.get("link") ?? "https://example.com/flows",
});

createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const give = (type, text) => (response.writeHead(200, { "Content-Type": type }), response.end(text));
  if (url.pathname === "/") return give("text/html", readFileSync(join(import.meta.dirname, "host.html"), "utf8"));
  if (url.pathname === "/view") return give("text/plain", readView());
  if (url.pathname === "/start") {
    const examples = {
      "publish-post": { name: "start_post_publish", arguments: draft(url.searchParams) },
      "sign-up": { name: "start_customer_sign_up", arguments: { name: "Ana Example", email: url.searchParams.get("email") ?? "ana@example.com", country: "Finland" } },
      "refund-request": { name: "start_refund_request", arguments: {} },
      refund: { name: "start_test_refund", arguments: { order_id: "o-1", amount: { cents: 9005, currency: "EUR" } } },
    };
    const params = examples[url.searchParams.get("example")] ?? examples["publish-post"];
    return give("application/json", JSON.stringify((await ask({ id: 1, method: "tools/call", params })).result));
  }
  if (url.pathname !== "/mcp") return response.writeHead(404).end();
  let body = "";
  for await (const part of request) body += part;
  const { result, error } = await ask(JSON.parse(body));
  give("application/json", JSON.stringify(error ? { error } : { result }));
}).listen(8164, "127.0.0.1", () => console.log("http://localhost:8164"));
