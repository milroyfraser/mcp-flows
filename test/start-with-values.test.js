// A start may carry what the person already said for the first step, so one sentence gives one
// view. See `start` in src/engine.js.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fakeOrders } from "../connections/fake-orders.js";
import { fakePayments } from "../connections/fake-payments.js";
import { FLOWS, REFUSED, REVISION } from "../src/extension.js";
import { createEngine, createMcp, defineFlow, loadFlow, openStore } from "../src/index.js";
import { toolNameOf } from "../src/mcp.js";
import { pretendOllama } from "./tools/pretend-ollama.js";

const folder = `${import.meta.dirname}/../flows`;
const refund = await loadFlow(`${folder}/refund-request`);
const fixture = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
const clerk = { id: "ana", permissions: ["refunds:request"] };
const manager = { id: "ben", permissions: ["refunds:approve"] };
const eur = (cents) => ({ cents, currency: "EUR" });
const said = { order_id: "1004", amount: eur(12000), reason: "It arrived broken." };

async function setUp(t, flows = [refund]) {
  const files = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(files, { recursive: true }));
  const { address, close } = await pretendOllama({ answer: () => ({ kind: "damaged" }) });
  t.after(close);
  const connections = { orders: fakeOrders({ file: join(files, "orders.jsonl") }), payments: fakePayments({ file: join(files, "payments.jsonl") }), database: { find: () => ({ known: true }) } };
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows, environment: { name: "sandbox", connections, ollama: address } });
  const mcp = createMcp({ engine, page: "", userOf: (context) => context.http.authInfo.extra.user });
  const ask = async (user, method, params = {}) => {
    const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "0" }, "io.modelcontextprotocol/clientCapabilities": { extensions: { [FLOWS]: { revision: REVISION, proof: true } } } };
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method, ...(method === "tools/call" ? { "Mcp-Name": params.name } : {}) };
    const request = new Request("http://localhost/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta } }) });
    const text = await (await mcp.fetch(request, { authInfo: { token: "t", clientId: "c", scopes: [], extra: { user } } })).text();
    const { result, error } = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text);
    return result ?? { error };
  };
  const start = (input, propose, user = clerk) => engine.start({ flow: "refund.request", version: "1.0.0", input, user, ...(propose ? { propose } : {}) });
  const call = (name, input, user = clerk) => ask(user, "tools/call", { name, arguments: input });
  return { engine, ask, start, call };
}

test("a start with the first step's values gives one run that shows them, and chooses nothing", async (t) => {
  const { engine, start } = await setUp(t);
  const run = await start({}, { action: "send", data: said });
  assert.deepEqual([engine.runs().length, run.state, run.proposed], [1, "request", true]);
  assert.deepEqual(run.draft, { step: run.step, action: "send", data: said });
  // Nothing was chosen: the history has the start and the move to the first step, and no action.
  assert.deepEqual(engine.history(run.id).map(({ kind }) => kind), ["start", "move"]);
  const { view } = engine.show(run.id, clerk);
  assert.deepEqual(view.draft.fields.map(({ name, value }) => [name, value]), Object.entries(said));
  assert.deepEqual(view.draft.missing, []);
  // The press is still the person's, and it sends what the view showed.
  const pressed = await engine.act({ run: run.id, step: run.step, action: "send", data: said, code: engine.show(run.id, clerk).code, user: clerk });
  assert.equal(pressed.state, "review");
});

test("a part is kept, and a value that came with the start itself is taken over", async (t) => {
  const { engine, start } = await setUp(t);
  const run = await start({ order_id: "1004" }, { action: "send", data: { amount: eur(12000) } });
  assert.deepEqual(run.draft.data, { order_id: "1004", amount: eur(12000) });
  assert.deepEqual(engine.show(run.id, clerk).view.draft.missing.map(({ name }) => name), ["reason"]);
  // The start names one order and the proposal another: the run holds both until a press settles it.
  const two = await start({ order_id: "1002" }, { action: "send", data: { order_id: "1003" } }, { ...clerk, id: "cy" });
  assert.deepEqual([two.data.input.order_id, two.draft.data.order_id], ["1002", "1003"]);
});

test("a value that is refused starts no run, with the words a proposal gets", async (t) => {
  const { engine, start } = await setUp(t);
  const run = await start({}, { action: "send", data: said });
  const refusedAs = async (propose, input = {}) => {
    let later = null;
    try {
      engine.propose({ run: run.id, step: run.step, ...propose, user: clerk });
    } catch (error) {
      later = error;
    }
    assert.ok(later, "a proposal took it");
    await assert.rejects(start(input, propose, { ...clerk, id: "cy" }), { code: later.code, message: later.message });
  };
  await refusedAs({ action: "send", data: { amount: "120 euro" } });
  await refusedAs({ action: "send", data: { colour: "red" } });
  await refusedAs({ action: "send", data: {} });
  await refusedAs({ action: "approve", data: { amount: eur(100) } });
  await assert.rejects(start({}, { data: said }, { ...clerk, id: "cy" }), { code: "bad_data" });
  assert.equal(engine.runs().length, 1);
});

test("a flow whose first step isn't a person's takes no values at its start", async (t) => {
  const { engine } = await setUp(t, [fixture]);
  const input = { order_id: "o-1", amount: eur(9000) };
  const user = { id: "ana", permissions: ["refunds:request", "refunds:approve"] };
  await assert.rejects(engine.start({ flow: "test.refund", version: fixture.manifest.version, input, propose: { action: "reject", data: { reason: "no" } }, user }), { code: "nothing_to_propose", message: "The first step of this flow takes no values from you. Start it without them." });
  assert.equal(engine.runs().length, 0);
});

test("a start about something that has an open run gives that run, and proposes on it where it can", async (t) => {
  const { engine, start } = await setUp(t);
  const first = await start({ order_id: "1004" });
  // The order comes with the input: the open run takes the values, as a proposal would.
  const again = await start({ order_id: "1004" }, { action: "send", data: { amount: eur(12000) } });
  assert.deepEqual([again.id, again.already, again.proposed, again.draft.data], [first.id, true, true, { order_id: "1004", amount: eur(12000) }]);
  // The order comes only with the proposed values: it is the same run still.
  const third = await start({}, { action: "send", data: { order_id: " 1004", reason: "It arrived broken." } });
  assert.deepEqual([third.id, third.already, third.proposed], [first.id, true, true]);
  assert.deepEqual(third.draft.data, { order_id: " 1004", amount: eur(12000), reason: "It arrived broken." });
  assert.equal(engine.runs().length, 1);
  // A value that doesn't fit is refused on the open run as it is on a new one, and changes nothing.
  await assert.rejects(start({ order_id: "1004" }, { action: "send", data: { amount: "much" } }), { code: "bad_data" });
  await assert.rejects(start({ order_id: "1004" }, { action: "approve", data: { amount: eur(1) } }), { code: "no_action" });
  assert.deepEqual(engine.run(first.id).draft.data, third.draft.data);

  // Once the run has left its first step, the values are for a step that is over. The run is
  // given back as it is, with why.
  const sent = await engine.act({ run: third.id, step: third.step, action: "send", data: said, code: engine.show(third.id, clerk).code, user: clerk });
  assert.equal(sent.state, "review");
  const late = await start({}, { action: "send", data: { order_id: "1004", amount: eur(500) } });
  assert.deepEqual([late.id, late.already, late.proposed, late.why, late.draft], [first.id, true, false, "The run has moved past its first step, so the values weren't proposed. Open the run to see where it is.", null]);
  // The same when the run is stuck, or a tool is at work: it isn't said to be an old view.
  assert.doesNotMatch(late.why, /earlier step/);
  assert.equal(engine.runs().length, 1);
});

test("the start tool of the refund example takes the first step's values, and one call gives one view", async (t) => {
  const { engine, ask, call } = await setUp(t);
  const { tools } = await ask(clerk, "tools/list");
  const tool = tools.find(({ name }) => name === "start_refund_request");
  assert.match(tool.description, /Pass the values the person already gave for the first step in `propose`, in this same call, and don't call flows_propose after it\.$/);
  // The order may come with the start, and the choice has an order too. The two don't clash.
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ["order_id", "propose"]);
  const { propose } = tool.inputSchema.properties;
  assert.deepEqual([Object.keys(propose.properties), propose.maxProperties, propose.additionalProperties], [["send"], 1, false]);
  assert.deepEqual([Object.keys(propose.properties.send.properties), propose.properties.send.required], [["order_id", "amount", "reason"], []]);
  assert.deepEqual(tool.inputSchema.required ?? [], []);

  const first = await call("start_refund_request", { propose: { send: said } });
  assert.equal(engine.runs().length, 1);
  const { view } = first.structuredContent;
  assert.deepEqual([view.state, view.draft.action, view.draft.missing], ["request", "send", []]);
  assert.deepEqual(view.draft.fields.map(({ name, value }) => [name, value]), Object.entries(said));
  // The model isn't told that the choice still needs what it just proposed.
  assert.match(first.content[0].text, /- send: Ask for this refund \(order_id, amount, reason already proposed, so don't propose them again; only on the view\)/);
  assert.doesNotMatch(first.content[0].text, /needs/);
  assert.match(first.content[0].text, /Proposed for send: .*The view shows this, so don't repeat the values in your answer\. Nothing is chosen yet: the person confirms it with their own press there\./);

  // The same sentence again: the open run comes back, and no second one is started.
  const again = await call("start_refund_request", { propose: { send: { order_id: "1004", amount: eur(9000) } } });
  assert.deepEqual([again.structuredContent.view.run, engine.runs().length], [view.run, 1]);
  assert.match(again.content[0].text, /^The person already has an open run for this\./);
  assert.deepEqual(again.structuredContent.view.draft.fields.find(({ name }) => name === "amount").value, eur(9000));

  // A part: what is proposed isn't needed any more, and the rest still is. The same after flows_propose.
  const part = await call("start_refund_request", { propose: { send: { order_id: "1005" } } }, { ...clerk, id: "dee" });
  assert.match(part.content[0].text, /- send: Ask for this refund \(order_id already proposed, so don't propose it again; needs amount: [^;]*, reason: text, which you pass with flows_propose; only on the view\)/);
  const more = await call("flows_propose", { run: part.structuredContent.view.run, step: part.structuredContent.view.step, action: "send", data: { reason: "Too small." } }, { ...clerk, id: "dee" });
  assert.match(more.content[0].text, /- send: Ask for this refund \(order_id, reason already proposed, so don't propose them again; needs amount: [^;]*, which you pass with flows_propose; only on the view\)/);
  await engine.cancel({ run: part.structuredContent.view.run, step: engine.run(part.structuredContent.view.run).step, user: { ...clerk, id: "dee" } });

  // A start with no values, or with a choice that has none, is a start as before.
  const plain = await call("start_refund_request", { order_id: "1002", propose: { send: {} } });
  assert.deepEqual([plain.isError, plain.structuredContent.view.draft, engine.runs().length], [undefined, null, 3]);
  // Two choices at once, a choice the step doesn't have, and a bad value are refused, and start nothing.
  for (const bad of [{ propose: { send: { amount: 120 } } }, { propose: { approve: {} } }, { propose: { send: { colour: "red" } } }]) assert.equal((await call("start_refund_request", { order_id: "1003", ...bad })).isError, true);
  assert.equal(engine.runs().length, 3);

  // After the press, values that come with a start are not proposed, and the model is told why.
  await engine.act({ run: view.run, step: engine.run(view.run).step, action: "send", data: said, code: engine.show(view.run, clerk).code, user: clerk });
  const late = await call("start_refund_request", { propose: { send: { order_id: "1004", amount: eur(500) } } });
  assert.match(late.content[0].text, /The values you passed were not proposed on it: The run has moved past its first step, so the values weren't proposed\. Open the run to see where it is\./);
  assert.equal(late.structuredContent.view.run, view.run);
});

test("the extension's start takes the values too", async (t) => {
  const { engine, ask } = await setUp(t);
  const started = await ask(clerk, "flows/start", { name: "refund.request", input: {}, propose: { action: "send", data: said } });
  assert.deepEqual([started.proposed, started.step.draft.action, started.step.draft.missing, engine.runs().length], [true, "send", [], 1]);
  const again = await ask(clerk, "flows/start", { name: "refund.request", input: { order_id: "1004" }, propose: { action: "send", data: { amount: eur(500) } } });
  assert.deepEqual([again.already, again.proposed, again.step.run, "why" in again], [true, true, started.step.run, false]);
  const bad = await ask({ ...clerk, id: "cy" }, "flows/start", { name: "refund.request", input: {}, propose: { action: "send", data: { amount: "much" } } });
  assert.deepEqual([bad.error.code, engine.runs().length], [REFUSED, 1]);
  // Once the run has left its first step, the answer says why the values weren't proposed.
  await engine.act({ run: started.step.run, step: engine.run(started.step.run).step, action: "send", data: said, code: engine.show(started.step.run, clerk).code, user: clerk });
  const late = await ask(clerk, "flows/start", { name: "refund.request", input: { order_id: "1004" }, propose: { action: "send", data: { amount: eur(500) } } });
  assert.deepEqual([late.already, late.proposed, late.why], [true, false, "The run has moved past its first step, so the values weren't proposed. Open the run to see where it is."]);
  // A start with no values answers as before.
  const plain = await ask({ ...clerk, id: "cy" }, "flows/start", { name: "refund.request", input: {} });
  assert.deepEqual(["proposed" in plain, plain.step.draft], [false, null]);
});

test("the start tools of the other examples are as they were", async () => {
  const others = [];
  for (const name of readdirSync(folder).filter((one) => one !== "refund-request")) others.push(await loadFlow(`${folder}/${name}`));
  const offered = others.filter(({ manifest }) => manifest.starts);
  assert.equal(others.length, 4);
  const connections = Object.fromEntries(others.flatMap(({ tools }) => Object.values(tools).flatMap((tool) => tool.connections ?? [])).concat(others.map(({ manifest }) => manifest.starts_on?.connection).filter(Boolean)).map((name) => [name, { readEvent: () => null }]));
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: others, environment: { name: "sandbox", connections } });
  const everyone = { id: "ana", permissions: offered.flatMap(({ manifest }) => manifest.starts) };
  const mcp = createMcp({ engine, page: "", userOf: () => everyone });
  const response = await mcp.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) }));
  const body = await response.text();
  const { tools } = JSON.parse(/^data: (.*)$/m.exec(body)?.[1] ?? body).result;
  assert.ok(offered.length > 0);
  for (const { manifest } of offered) {
    const tool = tools.find(({ name }) => name === toolNameOf(manifest.flow));
    assert.equal(tool.description, manifest.description);
    assert.deepEqual(Object.keys(tool.inputSchema.properties), Object.keys(manifest.input));
  }
});

test("a start with values finds the open run also when its first step's time has just passed", async (t) => {
  const files = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(files, { recursive: true }));
  const world = { time: Date.now() };
  const connections = { orders: fakeOrders({ file: join(files, "orders.jsonl") }), payments: fakePayments({ file: join(files, "payments.jsonl") }), database: { find: () => ({ known: true }) } };
  const engine = createEngine({ store: openStore({ environment: "sandbox", now: () => world.time }), flows: [refund], environment: { name: "sandbox", connections }, now: () => world.time });
  const start = (propose) => engine.start({ flow: "refund.request", version: "1.0.0", input: { order_id: "1004" }, user: clerk, ...(propose ? { propose } : {}) });
  const first = await start();
  // The time is up, and the clock hasn't moved the run yet.
  world.time = first.wait_until;
  const late = await start({ action: "send", data: { amount: eur(500) } });
  assert.deepEqual([late.id, late.already, late.proposed, late.why], [first.id, true, false, "The time for the run's first step has passed, so the values weren't proposed. Open the run to see where it is."]);
  assert.equal(engine.runs().length, 1);
});

test("someone who can't make the first step's choice isn't offered its values at the start", async (t) => {
  // The same flow, but only an approver may send the request.
  const manifest = structuredClone(refund.manifest);
  manifest.lines.find(({ from, action }) => from === "request" && action === "send").permission = "refunds:approve";
  const { always: _builtIn, ...rules } = refund.rules;
  const { engine, ask } = await setUp(t, [defineFlow(manifest, { ...refund, rules })]);
  const tool = (await ask(clerk, "tools/list")).tools.find(({ name }) => name === "start_refund_request");
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ["order_id"]);
  assert.equal(tool.description, manifest.description);
  await assert.rejects(engine.start({ flow: "refund.request", version: "1.0.0", input: {}, propose: { action: "send", data: said }, user: clerk }), { code: "nothing_to_propose" });
  assert.equal(engine.runs().length, 0);
  // Someone who may both start it and send it is offered them.
  const both = { id: "dee", permissions: ["refunds:request", "refunds:approve"] };
  assert.deepEqual(Object.keys((await ask(both, "tools/list")).tools.find(({ name }) => name === "start_refund_request").inputSchema.properties), ["order_id", "propose"]);
});
