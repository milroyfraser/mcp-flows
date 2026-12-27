import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readView } from "../src/view.js";
import { createHttp } from "../src/http.js";
import { createEngine, createMcp, defineFlow, loadFlow, openStore } from "../src/index.js";
import { VIEW, CODE } from "../src/mcp.js";
import { letIn, saidBy, signIn } from "./tools/sign-in.js";

const refund = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
const user = { id: "ana", permissions: ["refunds:request", "refunds:approve", "refunds:support"] };

// Sends one message, and gives the answer whether it comes as JSON or as a stream.
async function send(address, method, params, token = "none") {
  const response = await fetch(address, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const { result, error } = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text);
  if (error) throw new Error(error.message);
  return result;
}

async function setUp(t, { pay = () => ({ refund_id: "r-1" }), flows = [refund], who = user } = {}) {
  const paid = [];
  const problems = [];
  const connections = { database: { find: () => ({ known: true }) }, payments: { refund: (input) => (paid.push(input), pay()) } };
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows, environment: { name: "sandbox", connections } });
  const mcp = createMcp({ engine, page: "<p>view</p>", userOf: () => who, onProblem: (problem) => problems.push(problem) });
  const http = createHttp({ mcp, login: letIn(who) });
  await new Promise((done) => http.listen(0, "127.0.0.1", done));
  t.after(() => (http.close(), http.closeAllConnections()));
  const base = `http://127.0.0.1:${http.address().port}`;
  const call = (name, input) => send(`${base}/mcp`, "tools/call", { name, arguments: input });
  const start = (cents = 9000) => call("start_test_refund", { order_id: "o-1", amount: { cents, currency: "EUR" } });
  return { engine, paid, problems, base, call, start, ask: (method, params) => send(`${base}/mcp`, method, params) };
}

test("a client finds the flow, the view and the labels", async (t) => {
  const { ask } = await setUp(t);
  const hello = await ask("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(hello.serverInfo.name, "mcp-flows");
  const { tools } = await ask("tools/list", {});
  const named = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  assert.deepEqual(Object.keys(named), ["start_test_refund", "flows_runs", "flows_open", "flows_propose", "flows_answer", "flows_press"]);
  assert.equal(named.start_test_refund._meta.ui.resourceUri, VIEW);
  // Small refunds are paid with nobody asked, so starting one can't be undone.
  assert.equal(named.start_test_refund.annotations.destructiveHint, true);
  assert.deepEqual(named.start_test_refund.inputSchema.required, ["order_id", "amount"]);
  assert.deepEqual(named.flows_press._meta.ui.visibility, ["app"]);
  assert.equal(named.flows_answer.inputSchema.properties.code, undefined);
  const { contents } = await ask("resources/read", { uri: VIEW });
  assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
  assert.equal(contents[0].text, "<p>view</p>");
});

test("the view's code is only in the part that's kept from the model", async (t) => {
  const { call, start } = await setUp(t);
  const first = await start();
  const { run, step } = first.structuredContent.view;
  const second = await call("flows_open", { run });
  const third = await call("flows_press", { run, step, action: "change", data: { amount: { cents: 8000, currency: "EUR" } }, code: first._meta[CODE] });
  for (const { _meta, ...rest } of [first, second, third]) {
    assert.ok(_meta[CODE].length > 30);
    assert.ok(!JSON.stringify(rest).includes(_meta[CODE]));
  }
  assert.notEqual(third._meta[CODE], first._meta[CODE]);
  assert.ok(!JSON.stringify(await call("flows_runs", {})).includes(third._meta[CODE]));
});

test("a model can pass on an answer, but not one that can't be undone", async (t) => {
  const { call, start, paid } = await setUp(t);
  const first = await start();
  const { run, step } = first.structuredContent.view;
  assert.match(first.content[0].text, /approve: Approve \(only on the view\)/);

  const refused = await call("flows_answer", { run, step, action: "approve" });
  assert.equal(refused.isError, true);
  assert.equal(refused.structuredContent.refused, "needs_view");
  // Nor with a made-up code, by the view's own tool or the other one.
  assert.equal((await call("flows_press", { run, step, action: "approve", code: "guess" })).structuredContent.refused, "needs_view");
  assert.equal((await call("flows_answer", { run, step, action: "approve", code: first._meta[CODE] })).isError, true);
  assert.equal(paid.length, 0);

  const changed = await call("flows_answer", { run, step, action: "change", data: { amount: { cents: 8000, currency: "EUR" } } });
  assert.match(changed.content[0].text, /Refund 80\.00 EUR/);
  const now = changed.structuredContent.view;
  assert.equal((await call("flows_press", { run, step, action: "approve", code: first._meta[CODE] })).isError, true);
  const done = await call("flows_press", { run, step: now.step, action: "approve", code: changed._meta[CODE] });
  assert.equal(done.structuredContent.view.status, "ended");
  assert.deepEqual(paid, [{ order_id: "o-1", amount: { cents: 8000, currency: "EUR" } }]);
});

test("a stuck run can be tried again from the view, or cancelled", async (t) => {
  let works = false;
  const { call, start } = await setUp(t, { pay: () => (works ? { refund_id: "r-1" } : Promise.reject(new Error("closed"))) });
  const stuck = await start(1000);
  const { run, step, status } = stuck.structuredContent.view;
  assert.equal(status, "needs_person");
  assert.equal((await call("flows_answer", { run, step, action: "try_again" })).structuredContent.refused, "needs_view");
  works = true;
  assert.equal((await call("flows_press", { run, step, action: "try_again", code: stuck._meta[CODE] })).structuredContent.view.state, "done");

  const other = (await start()).structuredContent.view;
  assert.match((await call("flows_runs", {})).content[0].text, new RegExp(other.run));
  assert.equal((await call("flows_answer", { run: other.run, step: other.step, action: "cancel" })).structuredContent.view.state, "cancelled");
  assert.match((await call("flows_runs", {})).content[0].text, /^- Finished: Refund: Cancelled\. Run \S+\n- Finished: Refund: Refunded\. Run \S+$/);
  assert.equal((await call("flows_runs", { group: "for_you" })).content[0].text, "There are no runs.");
});

test("bad input is refused, and a fault on the server gives nothing away", async (t) => {
  const { engine, call, problems } = await setUp(t);
  assert.equal((await call("start_test_refund", { order_id: 5 })).isError, true);
  assert.equal((await call("flows_open", { run: "nope" })).isError, true);
  engine.show = () => {
    throw new Error("the password is hunter2");
  };
  const failed = await call("flows_open", { run: "nope" });
  assert.equal(failed.structuredContent.refused, "failed");
  assert.ok(!JSON.stringify(failed).includes("hunter2"));
  assert.equal(problems.length, 1);
});

test("a new run gets the newest version", async (t) => {
  const { always, ...rules } = refund.rules;
  const next = defineFlow({ ...structuredClone(refund.manifest), version: "1.10.0" }, { tools: refund.tools, views: refund.views, rules });
  const older = defineFlow({ ...structuredClone(refund.manifest), version: "1.9.0" }, { tools: refund.tools, views: refund.views, rules });
  const { engine, start } = await setUp(t, { flows: [refund, next, older] });
  const { view } = (await start()).structuredContent;
  assert.equal(engine.run(view.run).version, "1.10.0");
});

test("there's nothing at other addresses, and a huge request is refused", async (t) => {
  const { base } = await setUp(t);
  for (const path of ["/", "/mcp/", "/mcp/x", "/flows", "/oauth/token"]) assert.equal((await fetch(base + path, { method: "POST", body: "{}" })).status, 404);
  assert.equal((await fetch(`${base}/up`)).status, 200);
  assert.equal((await fetch(`${base}/mcp`, { method: "POST", body: "x".repeat(1_000_001) })).status, 413);
  // Without a login there's no MCP address at all.
  const bare = createHttp({ mcp: {} });
  await new Promise((done) => bare.listen(0, "127.0.0.1", done));
  t.after(() => (bare.close(), bare.closeAllConnections()));
  assert.equal((await fetch(`http://127.0.0.1:${bare.address().port}/mcp`, { method: "POST", body: "{}" })).status, 404);
});

test("the view's page loads nothing from outside, and sets no text as HTML", () => {
  const page = readView();
  assert.ok(!/(src|href)=|@import|url\(|fetch\(|innerHTML|insertAdjacentHTML|eval\(/.test(page));
  assert.equal(page.match(/<script>/g).length, 1);
  assert.equal(page.match(/<\/script>/g).length, 1);
});

test("it starts as one process, keeps who is signed in, and stops when asked", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const run = async (work) => {
    const { FLOWS_SECRET, FLOWS_ENVIRONMENT, ...env } = process.env;
    const child = spawn(process.execPath, [join(import.meta.dirname, "../src/start.js")], { env: { ...env, FLOWS_PORT: "0", FLOWS_DATA: folder }, stdio: ["ignore", "pipe", "inherit"] });
    const ended = new Promise((done) => child.on("exit", done));
    try {
      const said = await saidBy(child);
      await work(said);
      return said;
    } finally {
      child.kill("SIGTERM");
      assert.equal(await ended, 0);
    }
  };
  let first;
  let token;
  const one = await run(async ({ base, key }) => {
    ({ access_token: token } = await signIn(base, key));
    first = await send(`${base}/mcp`, "tools/call", { name: "start_post_publish", arguments: { title: "Hello", text: "Hi." } }, token);
  });
  // The first user's key is shown once, and no key or token is kept in a file as it is.
  assert.equal(statSync(join(folder, "flows.sqlite")).mode & 0o777, 0o600);
  assert.ok(!existsSync(join(folder, "secret")));
  for (const kept of [one.key, token]) assert.ok(!readFileSync(join(folder, "flows.sqlite")).includes(kept));
  // The view that was open before the restart still works, and its client is still signed in.
  const two = await run(async ({ base }) => {
    const { run: id, step } = first.structuredContent.view;
    const done = await send(`${base}/mcp`, "tools/call", { name: "flows_press", arguments: { run: id, step, action: "publish", code: first._meta[CODE] } }, token);
    assert.equal(done.structuredContent.view.state, "done");
  });
  assert.equal(two.key, undefined);
  assert.match(two.words, /npm run user -- list/);
  assert.equal(JSON.parse(readFileSync(join(folder, "fake-blog.jsonl"), "utf8")).slug, "hello");
});

test("someone the run doesn't wait for isn't given the step's question as their own", async (t) => {
  // The person who asks may not approve. "Approve the refund" would read as theirs, or as done.
  const { start, call } = await setUp(t, { who: { id: "cy", permissions: ["refunds:request"] } });
  const first = await start();
  const [words] = first.content;
  assert.match(words.text, /^Refund: waits for someone who may approve a refund\.\n\nThe person can choose:\n- cancel: Cancel\n/);
  assert.doesNotMatch(words.text, /Approve the refund/);
  assert.equal((await call("flows_runs", {})).content[0].text, `- Started by you: Refund. Waits for someone who may approve a refund. Run ${first.structuredContent.view.run}`);
});
