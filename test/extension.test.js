// Flows' own methods, for a client that names the extension. See src/extension.js.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FLOWS, REFUSED, REVISION } from "../src/extension.js";
import { createEngine, defineFlow, loadFlow, openStore } from "../src/index.js";
import { createMcp } from "../src/mcp.js";

const refund = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
// The same flow, but only an event may start it.
const { always: _builtIn, ...rules } = refund.rules;
const { starts: _starts, permissions: { "refunds:request": _toStart, ...permissions }, ...rest } = refund.manifest;
const byEvent = defineFlow({ ...rest, permissions, flow: "test.by-event", starts_on: { connection: "payments", event: "refund.asked" } }, { ...refund, rules });
const clerk = { id: "cy", permissions: ["refunds:request"] };
const manager = { id: "ben", permissions: ["refunds:approve"] };
const manager2 = { id: "bo", permissions: ["refunds:approve"] };
const operator = { id: "kim", permissions: ["refunds:support"] };
const other = { id: "dee", permissions: ["shop:visit"] };
const KNOWS = { extensions: { [FLOWS]: { revision: REVISION, proof: true } } };
const NO_PROOF = { extensions: { [FLOWS]: { revision: REVISION } } };
const order = { order_id: "o-1", amount: { cents: 9000, currency: "EUR" } };

function setUp({ flows = [refund] } = {}) {
  const problems = [];
  const connections = { database: { find: () => ({ known: true }) }, payments: { refund: () => ({ refund_id: "r-1" }), readEvent: () => null } };
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows, environment: { name: "sandbox", connections } });
  const mcp = createMcp({ engine, page: "", userOf: (context) => context.http.authInfo.extra.user, onProblem: (problem) => problems.push(problem) });
  // One request, as a client of revision 2026-07-28 sends it. Gives the result, or the error.
  const ask = async (user, method, params = {}, capabilities = KNOWS, version = "2026-07-28") => {
    const _meta = { ...(version === "2026-07-28" ? { "io.modelcontextprotocol/protocolVersion": version } : {}), "io.modelcontextprotocol/clientInfo": { name: "test", version: "0" }, "io.modelcontextprotocol/clientCapabilities": capabilities };
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(version ? { "MCP-Protocol-Version": version } : {}), "Mcp-Method": method, ...(method === "tools/call" ? { "Mcp-Name": params.name } : {}) };
    const request = new Request("http://localhost/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta } }) });
    const text = await (await mcp.fetch(request, { authInfo: { token: "t", clientId: "c", scopes: [], extra: { user } } })).text();
    const { result, error } = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text);
    return result ?? { error };
  };
  const refused = (reason, message) => ({ error: { code: REFUSED, message, data: { reason } } });
  return { engine, problems, ask, refused };
}

test("a server says that it knows flows, and a client that doesn't say so gets the tools alone", async () => {
  const { ask } = setUp();
  const found = await ask(clerk, "server/discover");
  assert.deepEqual(found.capabilities.extensions, { [FLOWS]: { revision: REVISION } });
  for (const method of ["flows/list", "flows/get", "flows/start", "flows/step", "flows/propose", "flows/act", "flows/runs/list"]) {
    for (const capabilities of [{}, { extensions: {} }, { extensions: { "com.example/other": {} } }, { extensions: { [FLOWS]: {} } }, { extensions: { [FLOWS]: { revision: "9.9" } } }]) {
      assert.deepEqual(await ask(clerk, method, { name: "test.refund", run: "r", step: 0, action: "a" }, capabilities), { error: { code: -32601, message: "Method not found" } });
    }
  }
  // Nor does a client of an older MCP, where nothing is said on each request.
  for (const version of ["2025-06-18", null]) assert.equal((await ask(clerk, "flows/list", {}, KNOWS, version)).error.code, -32601);
  // The tools are still there for it.
  assert.ok((await ask(clerk, "tools/list", {}, {})).tools.some(({ name }) => name === "start_test_refund"));
});

test("a person lists the flows they may start, and can look at the map of a flow they have a part in", async () => {
  const { ask, refused } = setUp({ flows: [refund, byEvent] });
  const { flows } = await ask(clerk, "flows/list");
  assert.deepEqual(flows.map(({ name, version, title, canEndInFinal, automaticFinal }) => [name, version, title, canEndInFinal, automaticFinal]), [["test.refund", "1.0.0", "Refund", true, true]]);
  assert.deepEqual(flows[0].inputSchema.required, ["order_id", "amount"]);
  // The manager may not start it, and nobody is offered a flow that only an event starts.
  assert.deepEqual((await ask(manager, "flows/list")).flows, []);

  const { flow } = await ask(manager, "flows/get", { name: "test.refund" });
  assert.deepEqual([flow.flow, flow.version, flow.start], ["test.refund", "1.0.0", refund.manifest.start]);
  assert.ok(flow.lines.some(({ permission, action }) => permission === "refunds:approve" && action === "approve"));
  assert.equal((await ask(manager, "flows/get", { name: "test.refund", version: "1.0.0" })).flow.version, "1.0.0");
  const none = refused("no_flow", "There's no such flow.");
  assert.deepEqual(await ask(other, "flows/get", { name: "test.refund" }), none);
  assert.deepEqual(await ask(manager, "flows/get", { name: "test.refund", version: "9.9.9" }), none);
  assert.deepEqual(await ask(manager, "flows/get", { name: "no.such" }), none);
  // A flow that an event starts is still the manager's to look at: its runs wait for them.
  assert.equal((await ask(manager, "flows/get", { name: "test.by-event" })).flow.flow, "test.by-event");
});

test("an older map is shown only to a person the newest version still names", async () => {
  const { "refunds:support": _support, ...permissions } = refund.manifest.permissions;
  const older = defineFlow({ ...refund.manifest, version: "0.9.0", permissions: { ...permissions, "books:audit": "audit the books" }, owner: "books:audit" }, { ...refund, rules });
  const { ask, refused } = setUp({ flows: [refund, older] });
  const auditor = { id: "al", permissions: ["books:audit"] };
  assert.deepEqual(await ask(auditor, "flows/get", { name: "test.refund", version: "0.9.0" }), refused("no_flow", "There's no such flow."));
  assert.equal((await ask(manager, "flows/get", { name: "test.refund", version: "0.9.0" })).flow.version, "0.9.0");
});

test("a run starts, waits, and moves on a press that carries the proof", async () => {
  const { engine, ask, refused } = setUp();
  assert.deepEqual(await ask(manager, "flows/start", { name: "test.refund", input: order }), refused("no_flow", "There's no such flow."));
  assert.equal((await ask(clerk, "flows/start", { name: "test.refund", input: { order_id: "o-1" } })).error.data.reason, "bad_data");

  // The clerk started it and it waits for the manager, so the clerk sees no amount.
  const started = await ask(clerk, "flows/start", { name: "test.refund", input: order });
  const { run } = started.step;
  assert.deepEqual([started.step.state, started.step.group, started.step.waitsFor, started.step.waitsForWords, started.step.fields], ["review", "started", ["refunds:approve"], ["approve a refund"], []]);
  assert.ok(!("waits_for" in started.step) && !("waits_for_words" in started.step));
  assert.deepEqual(await ask(other, "flows/step", { run }), refused("no_run", "There's no such run."));
  assert.deepEqual(await ask(other, "flows/step", { run: "no-such-run" }), refused("no_run", "There's no such run."));

  // The manager gets the step, with its proof beside it and not in it.
  const shown = await ask(manager, "flows/step", { run });
  const { proof } = shown._meta[FLOWS];
  assert.equal(shown.step.text, "Refund 90.00 EUR for order o-1?");
  assert.ok(proof.length > 20 && !JSON.stringify(shown.step).includes(proof));
  assert.deepEqual(shown.step.actions.map(({ name, final }) => [name, final]), [["approve", true], ["reject", false], ["change", false], ["later", true]]);
  // A client that didn't say it keeps the proof from the model gets none.
  assert.equal((await ask(manager, "flows/step", { run }, NO_PROOF))._meta?.[FLOWS], undefined);
  for (const proofSaid of ["true", 1]) assert.equal((await ask(manager, "flows/step", { run }, { extensions: { [FLOWS]: { revision: REVISION, proof: proofSaid } } }))._meta?.[FLOWS], undefined);
  // Nor through the tools, which would give it to a client that never named the extension.
  const open = (capabilities) => ask(manager, "tools/call", { name: "flows_open", arguments: { run } }, capabilities);
  const bare = await open(NO_PROOF);
  assert.deepEqual([bare.structuredContent.view.run, bare._meta?.["mcp-flows/code"]], [run, undefined]);
  assert.equal((await open(KNOWS))._meta["mcp-flows/code"], proof);
  assert.equal((await open({}))._meta["mcp-flows/code"], proof);
  // A proof is one person's. Another manager can't use it.
  assert.equal((await ask(manager2, "flows/act", { run, step: shown.step.step, action: "approve", proof })).error.data.reason, "needs_view");

  // What can't be undone needs the proof. A model's text is never enough.
  const act = (params) => ask(manager, "flows/act", { run, step: shown.step.step, ...params });
  for (const wrong of [undefined, "guess", `${proof}x`]) assert.equal((await act({ action: "approve", proof: wrong })).error.data.reason, "needs_view");
  assert.equal((await ask(manager, "flows/act", { run, step: shown.step.step - 1, action: "approve", proof })).error.data.reason, "outdated_view");
  assert.equal((await act({ action: "no_such" })).error.data.reason, "no_action");
  assert.equal((await ask(other, "flows/act", { run, step: shown.step.step, action: "approve", proof })).error.data.reason, "not_allowed");
  assert.equal(engine.run(run).state, "review");

  // What can be undone may come as text, and the history says which way it came.
  const changed = await act({ action: "change", data: { amount: { cents: 8000, currency: "EUR" } } });
  assert.equal(changed.step.text, "Refund 80.00 EUR for order o-1?");
  assert.equal(engine.history(run).findLast(({ kind }) => kind === "action").via, "text");
  // The old proof died with the old step.
  assert.equal((await ask(manager, "flows/act", { run, step: changed.step.step, action: "approve", proof })).error.data.reason, "needs_view");
  const done = await ask(manager, "flows/act", { run, step: changed.step.step, action: "approve", proof: changed._meta[FLOWS].proof });
  assert.deepEqual([done.step.status, done.step.group, done.step.title], ["ended", "acted", "Refunded"]);
  assert.equal(done._meta?.[FLOWS].proof.length > 20, true);
  assert.equal(engine.history(run).findLast(({ kind }) => kind === "action").via, "view");
});

test("a client proposes values at any step, and that chooses nothing", async () => {
  const { engine, ask } = setUp();
  const run = (await ask(clerk, "flows/start", { name: "test.refund", input: order })).step.run;
  const { step } = (await ask(manager, "flows/step", { run })).step;
  const propose = (params, user = manager) => ask(user, "flows/propose", { run, step, ...params });
  const before = engine.history(run).length;

  // The approver's step, well after the start. The step that comes back has the draft.
  const proposed = await propose({ action: "reject", data: { reason: "Too late." } });
  assert.deepEqual(proposed.step.draft, { action: "reject", fields: [{ name: "reason", label: "Reason", type: "text", value: "Too late." }], missing: [] });
  // It moved nothing and wrote no line in the history. A proposal needs no proof.
  assert.deepEqual([proposed.step.step, proposed.step.state, engine.history(run).length], [step, "review", before]);
  // Another approver gets it in their step too, and a proposal for another choice takes its place.
  assert.equal((await ask(manager2, "flows/step", { run })).step.draft.action, "reject");
  const changed = await propose({ action: "change", data: { amount: { cents: 8000, currency: "EUR" } } });
  assert.equal(changed.step.draft.action, "change");

  // The press is still the person's, and it sends what was proposed.
  const done = await ask(manager, "flows/act", { run, step, action: "change", data: { amount: { cents: 8000, currency: "EUR" } } });
  assert.equal(done.step.text, "Refund 80.00 EUR for order o-1?");
  assert.equal(done.step.draft, null);

  // Bad input is refused by the method as by the tool, with the same reason and the same words.
  const now = done.step.step;
  const tool = async (params, user = manager) => (await ask(user, "tools/call", { name: "flows_propose", arguments: { run, step: now, ...params } })).structuredContent;
  const cases = [
    [{ action: "change", data: { amount: "80 euro" } }, manager, "bad_data"],
    [{ action: "change", data: { colour: "red" } }, manager, "bad_data"],
    [{ action: "change", data: {} }, manager, "bad_data"],
    [{ action: "no_such", data: { amount: { cents: 1, currency: "EUR" } } }, manager, "no_action"],
    [{ action: "approve", data: { amount: { cents: 1, currency: "EUR" } } }, manager, "nothing_to_propose"],
    // Someone without the permission: the clerk started the run, and may not make the choice.
    [{ action: "reject", data: { reason: "No." } }, clerk, "not_allowed"],
    // Someone with no part in the run.
    [{ action: "reject", data: { reason: "No." } }, other, "not_allowed"],
  ];
  for (const [params, user, reason] of cases) {
    const viaMethod = await ask(user, "flows/propose", { run, step: now, ...params });
    const viaTool = await tool(params, user);
    assert.deepEqual([viaMethod.error.code, viaMethod.error.data.reason, viaMethod.error.message], [REFUSED, reason, viaTool.message], JSON.stringify(params));
    assert.equal(viaTool.refused, reason);
  }
  // A step that is over.
  const stale = await ask(manager, "flows/propose", { run, step, action: "reject", data: { reason: "No." } });
  assert.deepEqual([stale.error.data.reason, stale.error.message], ["outdated_view", (await ask(manager, "tools/call", { name: "flows_propose", arguments: { run, step, action: "reject", data: { reason: "No." } } })).structuredContent.message]);
  // The call must name all four.
  assert.equal((await ask(manager, "flows/propose", { run, step: now, action: "reject" })).error.code, -32602);
  assert.equal(engine.run(run).draft, null);
});

test("a person lists their runs by group", async () => {
  const { ask } = setUp();
  const first = (await ask(clerk, "flows/start", { name: "test.refund", input: order })).step.run;
  const small = (await ask(clerk, "flows/start", { name: "test.refund", input: { ...order, amount: { cents: 1000, currency: "EUR" } } })).step.run;
  const list = async (user, params) => (await ask(user, "flows/runs/list", params)).runs.map(({ run, group, status, waitsFor }) => [run, group, status, waitsFor]);
  assert.deepEqual(await list(clerk), [[small, "finished", "ended", []], [first, "started", "waiting", ["refunds:approve"]]]);
  assert.deepEqual(await list(clerk, { group: "started" }), [[first, "started", "waiting", ["refunds:approve"]]]);
  assert.deepEqual(await list(manager), [[first, "for_you", "waiting", ["refunds:approve"]]]);
  assert.deepEqual(await list(operator), [[small, "watching", "ended", []], [first, "watching", "waiting", ["refunds:approve"]]]);
  assert.deepEqual(await list(other), []);
  const whole = await ask(manager, "flows/runs/list");
  // This flow names nothing that a run is about, so the list says nothing of it.
  assert.deepEqual(whole.runs[0].about, []);
  assert.deepEqual([whole.more, whole.runs[0].startedBy, whole.runs[0].flow, whole.runs[0].title], [0, "cy", "Refund", "Approve the refund"]);
  assert.equal((await ask(clerk, "flows/runs/list", { group: "all" })).error.code, -32602);

  // A press that was refused gives no part in a run. One that counted does, for that person alone.
  const step = await ask(manager, "flows/step", { run: first });
  assert.equal((await ask(manager2, "flows/act", { run: first, step: step.step.step, action: "approve" })).error.data.reason, "needs_view");
  await ask(manager, "flows/act", { run: first, step: step.step.step, action: "approve", proof: step._meta[FLOWS].proof });
  assert.deepEqual(await list(manager), [[first, "acted", "ended", []]]);
  assert.deepEqual(await list(manager, { group: "acted" }), [[first, "acted", "ended", []]]);
  assert.deepEqual(await list(manager2), []);
  assert.deepEqual(await ask(manager2, "flows/step", { run: first }), { error: { code: REFUSED, message: "There's no such run.", data: { reason: "no_run" } } });
  // The owner cancels a run from outside the map, and has acted on it too.
  const third = (await ask(clerk, "flows/start", { name: "test.refund", input: order })).step;
  await ask(operator, "flows/act", { run: third.run, step: third.step, action: "cancel" });
  assert.deepEqual((await list(operator)).map(([, group]) => group), ["acted", "watching", "watching"]);
});

test("a client that can't keep the proof gets none when it starts or acts, and anyone may cancel their own run", async () => {
  const { engine, ask } = setUp();
  const started = await ask(clerk, "flows/start", { name: "test.refund", input: order }, NO_PROOF);
  assert.equal(started._meta?.[FLOWS], undefined);
  const { run, step } = started.step;
  const changed = await ask(manager, "flows/act", { run, step, action: "change", data: { amount: { cents: 7000, currency: "EUR" } } }, NO_PROOF);
  assert.equal(changed._meta?.[FLOWS], undefined);
  // A choice that can't be undone can't be made in such a client at all, and it is told why,
  // by the methods and by the tools.
  const why = "This can't be undone, and this client said it can't keep the proof from the model. Open the run on the server's own page to choose.";
  const refusedAct = await ask(manager, "flows/act", { run, step: changed.step.step, action: "approve" }, NO_PROOF);
  assert.deepEqual(refusedAct.error, { code: REFUSED, message: why, data: { reason: "needs_view" } });
  const byTool = await ask(manager, "tools/call", { name: "flows_answer", arguments: { run, step: changed.step.step, action: "approve" } }, NO_PROOF);
  assert.deepEqual([byTool.isError, byTool.structuredContent], [true, { refused: "needs_view", message: why }]);
  // A client that keeps the proof, or never named the extension, gets the general words.
  for (const capabilities of [KNOWS, {}]) {
    const general = await ask(manager, "tools/call", { name: "flows_answer", arguments: { run, step: changed.step.step, action: "approve" } }, capabilities);
    assert.equal(general.structuredContent.message, "This can't be undone, so it needs a press on the view itself.");
  }
  assert.equal(engine.run(run).state, "review");
  // Cancel is outside the map and never needs a proof.
  const gone = await ask(clerk, "flows/act", { run, step: changed.step.step, action: "cancel" }, NO_PROOF);
  assert.deepEqual([gone.step.status, engine.run(run).state], ["ended", "cancelled"]);
});

test("what goes wrong on the server stays there", async () => {
  const { engine, problems, ask, refused } = setUp();
  engine.runsOf = () => assert.fail("the database is at 10.0.0.7");
  assert.deepEqual(await ask(clerk, "flows/runs/list"), refused("failed", "Something went wrong on the server."));
  assert.equal(problems.length, 1);
  // Also when it goes wrong for one run of the list.
  const { engine: second, problems: more, ask: again, refused: no } = setUp();
  await again(clerk, "flows/start", { name: "test.refund", input: order });
  second.show = () => assert.fail("the database is at 10.0.0.7");
  assert.deepEqual(await again(clerk, "flows/runs/list"), no("failed", "Something went wrong on the server."));
  assert.equal(more.length, 1);
});
