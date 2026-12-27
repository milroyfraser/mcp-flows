// How much may happen without a person: the author's mark, the level, and handing a run over.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FLOWS, REVISION } from "../src/extension.js";
import { createEngine, defineFlow, loadFlow, openStore, walkFlow } from "../src/index.js";
import { press } from "../src/engine.js";
import { createMcp } from "../src/mcp.js";
import { createWeb } from "../src/web.js";

// The history of a run as the web page tells it to someone.
const toldTo = async (engine, run, who) => JSON.parse((await createWeb({ engine })({ method: "GET", path: `/runs/${run.id}`, user: who })).text).history.map(({ text }) => text);

const refund = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
const { always: _builtIn, ...rules } = refund.rules;
// The same flow, where the manager's approval may go on without them, up to 200 euro.
const marked = (change = {}) => {
  const manifest = structuredClone(refund.manifest);
  manifest.states.review.without_person = { action: "approve", when: "underLimit" };
  manifest.lines.find(({ action }) => action === "approve").rule = "underLimit";
  Object.assign(manifest.states.review, change);
  return defineFlow(manifest, { ...refund, rules: { ...rules, underLimit: ({ input, review }) => (review?.amount ?? input.amount).cents < 20000 } });
};
const clerk = { id: "cy", permissions: ["refunds:request"] };
const manager = { id: "ben", permissions: ["refunds:approve"] };
const operator = { id: "kim", permissions: ["refunds:support"] };
const eur = (cents) => ({ cents, currency: "EUR" });
const connections = { database: { find: () => ({ known: true }) }, payments: { refund: () => ({ refund_id: "r-1" }) } };

function setUp({ level = "hand_over", flow = marked(), store = openStore({ environment: "sandbox" }) } = {}) {
  const engine = createEngine({ store, flows: [flow], environment: { name: "sandbox", connections, ...(level === null ? {} : { level }) } });
  const start = (cents = 9000) => engine.start({ flow: "test.refund", version: "1.0.0", input: { order_id: "o-1", amount: eur(cents) }, user: clerk });
  const namesFor = (run, user) => engine.show(run.id, user).view.actions.map(({ name }) => name);
  const handOver = (run, user = manager, code = engine.show(run.id, user).code) => engine.handOver({ run: run.id, step: run.step, code, user });
  return { engine, store, start, namesFor, handOver };
}

test("a step that goes on without a person names a choice with nothing to fill in", () => {
  assert.throws(() => marked({ without_person: "approved" }), { problems: ["review: without_person must name an action of its view."] });
  assert.throws(() => marked({ without_person: "reject" }), { problems: ["review: without_person needs an action with nothing to fill in."] });
  const manifest = structuredClone(refund.manifest);
  manifest.states.look_up.without_person = "approve";
  assert.throws(() => defineFlow(manifest, { ...refund, rules }), { problems: ['look_up: "without_person" isn\'t a part of the format.'] });
});

test("the level is one of two, and only the sandbox may hand over", () => {
  const flows = [marked()];
  assert.throws(() => createEngine({ store: openStore({ environment: "sandbox" }), flows, environment: { name: "sandbox", connections, level: "free" } }), { code: "bad_environment", message: "level must be one of: ask, hand_over." });
  assert.throws(() => createEngine({ store: openStore({ environment: "live" }), flows, environment: { name: "live", connections, level: "hand_over" } }), { code: "bad_environment", message: "The level hand_over is only for the sandbox." });
  createEngine({ store: openStore({ environment: "live" }), flows, environment: { name: "live", connections, level: "ask" } });
});

test("where the level is to ask, nobody can hand a run over", async () => {
  for (const level of [null, "ask"]) {
    const { engine, start, namesFor, handOver } = setUp({ level });
    const run = await start();
    assert.deepEqual(namesFor(run, manager), ["approve", "reject", "change", "later"]);
    assert.equal("handed_over" in engine.show(run.id, manager).view, false);
    await assert.rejects(handOver(run), { code: "not_allowed" });
    // Here `hand_over` is a name like any other: the view has no such action.
    await assert.rejects(press(engine, { run: run.id, step: run.step, action: "hand_over", code: engine.show(run.id, manager).code, user: manager }), { code: "no_action" });
    await assert.rejects(press(engine, { run: run.id, step: run.step, action: "made_up", user: manager }), { code: "no_action" });
    // No door says anything about handing over: not the engine's view, and so not the web page's.
    const page = JSON.parse((await createWeb({ engine })({ method: "GET", path: `/runs/${run.id}`, user: manager })).text);
    assert.equal(JSON.stringify(page).includes("hand"), false);
    assert.equal(engine.run(run.id).state, "review");
  }
});

test("a person hands a run over with a press on the view, and its marked step goes on without them", async () => {
  const { engine, start, namesFor, handOver } = setUp();
  const run = await start();
  // Only someone who could make the choice themselves can give it away.
  const offered = engine.show(run.id, manager).view.actions.find(({ name }) => name === "hand_over");
  assert.deepEqual(offered, { name: "hand_over", label: "Let it run without me", fields: [], final: true, blocked: false });
  assert.ok(!namesFor(run, clerk).includes("hand_over"));
  assert.ok(!namesFor(run, operator).includes("hand_over"));
  await assert.rejects(handOver(run, clerk), { code: "not_allowed" });
  await assert.rejects(handOver(run, operator), { code: "not_allowed" });
  // A model's text is never enough.
  for (const code of [null, "guess", engine.show(run.id, clerk).code]) await assert.rejects(handOver(run, manager, code), { code: "needs_view" });
  await assert.rejects(engine.handOver({ run: run.id, step: run.step - 1, code: engine.show(run.id, manager).code, user: manager }), { code: "outdated_view" });
  assert.deepEqual([engine.run(run.id).state, engine.run(run.id).handed_by], ["review", null]);

  const done = await handOver(run);
  assert.deepEqual([done.state, done.handed_by], ["done", "ben"]);
  const [gave, chose] = engine.history(run.id).filter(({ kind }) => kind === "action");
  assert.deepEqual([gave.who, gave.name, gave.via, gave.input], ["ben", "hand_over", "view", { steps: [{ state: "review", action: "approve", when: "underLimit" }], permissions: ["refunds:approve"] }]);
  assert.deepEqual([chose.who, chose.name, chose.via, chose.input], ["system", "approve", null, { handed_over_by: "ben" }]);
  assert.equal(engine.show(run.id, manager).view.handed_over, true);
});

test("a rule still has the last word on a run that was handed over", async () => {
  const { engine, start, namesFor, handOver } = setUp();
  const run = await start(50000);
  const waiting = await handOver(run);
  // 500 euro is over the limit of the choice, so the step asks a person after all.
  assert.deepEqual([waiting.state, waiting.handed_by], ["review", "ben"]);
  assert.ok(!namesFor(waiting, manager).includes("hand_over"));
  // Bringing it under the limit lets the run pay out by itself, so on this run that choice is final
  // too: it needs the view, and a model's text is refused.
  const finals = () => Object.fromEntries(engine.show(run.id, manager).view.actions.map(({ name, final }) => [name, final]));
  assert.deepEqual(finals(), { approve: true, reject: false, change: true, later: true });
  await assert.rejects(engine.act({ run: run.id, step: waiting.step, action: "change", data: { amount: eur(15000) }, user: manager }), { code: "needs_view" });
  assert.equal(engine.run(run.id).state, "review");
  const changed = await engine.act({ run: run.id, step: waiting.step, action: "change", data: { amount: eur(15000) }, code: engine.show(run.id, manager).code, user: manager });
  assert.equal(changed.state, "done");
});

test("a handover lets a marked step pass once, so a change by someone else ends it", async () => {
  const { engine, start, handOver } = setUp();
  const other = { id: "bo", permissions: ["refunds:approve"] };
  // 500 euro waits. Another manager brings it under the limit: ben never saw that amount.
  const run = await start(50000);
  const waiting = await handOver(run);
  assert.equal(waiting.handed_note, engine.history(run.id).find(({ name }) => name === "hand_over").id);
  const changed = await engine.act({ run: run.id, step: waiting.step, action: "change", data: { amount: eur(15000) }, code: engine.show(run.id, other).code, user: other });
  assert.deepEqual([changed.state, changed.handed_by, changed.handed_note], ["review", null, null]);
  assert.equal(engine.history(run.id).findLast(({ kind }) => kind === "move").input.handover_ended, "came_back");
  // The history says why it ended. Nothing was forgotten, so it doesn't say that.
  assert.equal((await toldTo(engine, changed, other)).at(-1), 'Went to "Approve the refund". The run no longer goes on without a person: it came back to a step the handover had let pass once.');
  // A line from before the reason was kept only says that it ended. It reads the same.
  const { store } = setUp();
  const old = await setUp({ store }).start(50000);
  store.note(old.id, { kind: "move", who: "bo", from_state: "review", to_state: "review", name: "change", input: { handover_ended: true } });
  store.note(old.id, { kind: "move", who: "bo", from_state: "review", to_state: "review", name: "change", input: { forgot: ["review"], handover_ended: true } });
  // A move that forgot steps, where the handover ended because the run came back: it says that.
  store.note(old.id, { kind: "move", who: "bo", from_state: "review", to_state: "review", name: "change", input: { forgot: ["look_up"], handover_ended: "came_back" } });
  const all = await toldTo(setUp({ store }).engine, old, other);
  assert.match(all.at(-1), /no longer counts\. The run no longer goes on without a person: it came back to a step the handover had let pass once\.$/);
  const lines = all.slice(0, -1);
  assert.equal(lines.at(-2), 'Went to "Approve the refund". The run no longer goes on without a person: it came back to a step the handover had let pass once.');
  assert.match(lines.at(-1), /no longer counts\. The run no longer goes on without a person: the handover covered what was forgotten\.$/);
  // ben sees the new amount, and may hand it over again.
  assert.equal((await handOver(changed)).state, "done");

});

test("a run that was handed over before the line was kept on it asks a person at its next marked step", async () => {
  const { engine, store, start, handOver } = setUp();
  const waiting = await handOver(await start(50000));
  // As a database from before has it: handed over, with no line named.
  store.change(waiting.id, waiting.step, { handed_note: null });
  const changed = await engine.act({ run: waiting.id, step: waiting.step, action: "change", data: { amount: eur(15000) }, code: engine.show(waiting.id, manager).code, user: manager });
  assert.equal(changed.state, "done");
  const other = { id: "bo", permissions: ["refunds:approve"] };
  const again = await handOver(await start(50000));
  store.change(again.id, again.step, { handed_note: null });
  const byOther = await engine.act({ run: again.id, step: again.step, action: "change", data: { amount: eur(15000) }, code: engine.show(again.id, other).code, user: other });
  assert.deepEqual([byOther.state, byOther.handed_by], ["review", null]);
});

// The mark with a rule of its own: the manager may approve any amount by hand, and the run
// approves by itself only under 200 euro.
const withWhen = (when = "isModest", small = ({ input, review }) => (review?.amount ?? input.amount).cents < 20000) => {
  const manifest = structuredClone(refund.manifest);
  manifest.states.review.without_person = { action: "approve", when };
  return defineFlow(manifest, { ...refund, rules: { ...rules, isModest: small } });
};

test("the mark's own rule is asked only when nobody is there", async () => {
  const { engine, start, handOver } = setUp({ flow: withWhen() });
  // Under the limit, the run approves by itself.
  assert.equal((await handOver(await start(9000))).state, "done");
  // Over it, the step waits, and the manager can still approve by hand.
  const big = await start(50000);
  const waiting = await handOver(big);
  assert.equal(waiting.state, "review");
  assert.deepEqual(engine.history(big.id).find(({ name }) => name === "hand_over").input.steps, [{ state: "review", action: "approve", when: "isModest" }]);
  const { view, code } = engine.show(big.id, manager);
  assert.equal(view.actions.find(({ name }) => name === "approve").blocked, false);
  const done = await engine.act({ run: big.id, step: waiting.step, action: "approve", data: {}, code, user: manager });
  assert.equal(done.state, "done");
  assert.deepEqual(engine.history(big.id).filter(({ kind }) => kind === "action").map(({ who, name }) => [who, name]), [["ben", "hand_over"], ["ben", "approve"]]);
});

test("the mark's rule and the line's rule both have to say yes", async () => {
  const both = (line, when) => {
    const manifest = structuredClone(refund.manifest);
    manifest.states.review.without_person = { action: "approve", when: "isModest" };
    manifest.lines.find(({ action }) => action === "approve").rule = "underLimit";
    return defineFlow(manifest, { ...refund, rules: { ...rules, isModest: () => when, underLimit: () => line } });
  };
  for (const [line, when, state] of [[true, true, "done"], [true, false, "review"], [false, true, "review"], [false, false, "review"]]) {
    const { start, handOver } = setUp({ flow: both(line, when) });
    assert.equal((await handOver(await start(9000))).state, state, `line ${line}, when ${when}`);
  }
});

test("the step's data says when nobody was there, until a person chooses there again", async () => {
  const seen = [];
  const manifest = structuredClone(refund.manifest);
  manifest.states.review.without_person = { action: "approve", when: "isModest" };
  manifest.lines.find(({ action }) => action === "approve").rule = "look";
  const flow = defineFlow(manifest, { ...refund, rules: { ...rules, isModest: ({ input }) => input.amount.cents < 20000, look: ({ review }) => (seen.push(review.without_person), true) } });
  const { engine, start, handOver } = setUp({ flow });
  await handOver(await start(9000));
  assert.equal(seen.at(-1), true);
  const big = await start(50000);
  const waiting = await handOver(big);
  await engine.act({ run: big.id, step: waiting.step, action: "approve", data: {}, code: engine.show(big.id, manager).code, user: manager });
  assert.equal(seen.at(-1), undefined);
  // No view can have a field of that name, or an action named like the move when time runs out.
  const view = (actions) => () => defineFlow(structuredClone(refund.manifest), { ...refund, rules, views: { ...refund.views, approval: { ...refund.views.approval, actions: { ...refund.views.approval.actions, ...actions } } } });
  assert.throws(view({ reject: { without_person: "text" } }), (error) => error.message.includes('The view approval, reject: "without_person" is taken.'));
  assert.throws(view({ on_timeout: {} }), (error) => error.message.includes('The view approval: "on_timeout" is taken.'));
});

test("a run that wasn't handed over doesn't go by the mark's rule", async () => {
  const { engine, start } = setUp({ flow: withWhen(), level: "ask" });
  const run = await start(50000);
  const done = await engine.act({ run: run.id, step: run.step, action: "approve", data: {}, code: engine.show(run.id, manager).code, user: manager });
  assert.equal(done.state, "done");
});

test("when the mark's rule fails, the step asks a person", async () => {
  const { start, handOver } = setUp({ flow: withWhen("isModest", () => { throw new Error("no"); }) });
  assert.equal((await handOver(await start(9000))).state, "review");
  // Anything but true is a no.
  const other = setUp({ flow: withWhen("isModest", () => "yes") });
  assert.equal((await other.handOver(await other.start(9000))).state, "review");
});

test("what is final doesn't go by the mark's rule: it may say yes later", async () => {
  const { engine, start, handOver } = setUp({ flow: withWhen() });
  const run = await start(50000);
  const waiting = await handOver(run);
  assert.equal(engine.show(run.id, manager).view.actions.find(({ name }) => name === "change").final, true);
  await assert.rejects(engine.act({ run: run.id, step: waiting.step, action: "change", data: { amount: eur(15000) }, user: manager }), { code: "needs_view" });
});

test("a mark with a rule is written as { action, when }, and the rule has to be there", () => {
  assert.throws(() => withWhen("isTiny"), { problems: ["review: without_person names a rule that isn't there: isTiny."] });
  for (const when of ["always", "constructor", "__proto__", ""]) assert.throws(() => withWhen(when), (error) => error.problems.length === 1 && error.problems[0].startsWith("review: without_person"), when);
  const bad = (mark) => {
    const manifest = structuredClone(refund.manifest);
    manifest.states.review.without_person = mark;
    return () => defineFlow(manifest, { ...refund, rules });
  };
  for (const mark of [{ when: "isKnown" }, { action: "approve", unless: "isKnown" }, { action: "approve", when: 5 }, ["approve"], 5, null]) assert.throws(bad(mark), { problems: ["review: without_person is an action's name, or { action, when }."] });
  assert.throws(bad({ action: "reject", when: "isKnown" }), { problems: ["review: without_person needs an action with nothing to fill in."] });
  // Approving leads to a pay-out, which can't be undone. So the mark needs a limit of its own.
  for (const mark of ["approve", { action: "approve" }]) assert.throws(bad(mark), { problems: ["review: approve can lead to something that can't be undone, so without_person needs a rule: { action, when }."] });
});

test("on a run that wasn't handed over, a change is still not final", async () => {
  const { engine, start } = setUp();
  const run = await start(50000);
  assert.equal(engine.show(run.id, manager).view.actions.find(({ name }) => name === "change").final, false);
  const changed = await engine.act({ run: run.id, step: run.step, action: "change", data: { amount: eur(15000) }, user: manager });
  assert.equal(changed.state, "review");
});

test("a handed-over run that gets stuck is no longer handed over, so trying again leads to a person", async () => {
  const world = { time: Date.now() };
  const store = openStore({ environment: "sandbox", now: () => world.time });
  const engine = createEngine({ store, flows: [marked()], environment: { name: "sandbox", connections, level: "hand_over" }, now: () => world.time });
  const run = await engine.start({ flow: "test.refund", version: "1.0.0", input: { order_id: "o-1", amount: eur(50000) }, user: clerk });
  const waiting = await engine.handOver({ run: run.id, step: run.step, code: engine.show(run.id, manager).code, user: manager });
  world.time = waiting.wait_until;
  await engine.tick();
  const stuck = engine.run(run.id);
  assert.deepEqual([stuck.state, stuck.stuck_at], ["needs_person", "review"]);
  // A run that needs a person no longer goes on without one. The history says so.
  assert.deepEqual([stuck.handed_by, stuck.handed_permissions, stuck.handed_note], [null, null, null]);
  assert.equal(engine.history(run.id).findLast(({ kind }) => kind === "problem").input.handover_ended, "needs_person");
  // The manager who handed over doesn't own the flow, so they don't read what went wrong.
  // They are still told that their handover is over.
  assert.equal((await toldTo(engine, stuck, manager)).at(-1), "Something went wrong at this step. The handover is over: the run needed a person.");
  assert.match((await toldTo(engine, stuck, operator)).at(-1), / The handover is over: the run needed a person\.$/);
  // So trying again can't lead to a pay-out by itself, and may come as text.
  assert.equal(engine.show(run.id, operator).view.actions.find(({ name }) => name === "try_again").final, false);
  const back = await engine.tryAgain({ run: run.id, step: stuck.step, user: operator });
  assert.deepEqual([back.state, back.handed_by], ["review", null]);
});

test("the giver's try again doesn't keep a handover on an amount they never saw", async () => {
  const store = openStore({ environment: "sandbox" });
  const paid = [];
  const engine = createEngine({ store, flows: [marked()], mostVisits: 3, environment: { name: "sandbox", connections: { ...connections, payments: { refund: (order) => (paid.push(order), { refund_id: "r-1" }) } }, level: "hand_over" } });
  const bob = { id: "bob", permissions: ["refunds:approve"] };
  const gil = { id: "gil", permissions: ["refunds:approve", "refunds:support"] };
  const change = (run, cents, user) => engine.act({ run: run.id, step: run.step, action: "change", data: { amount: eur(cents) }, code: engine.show(run.id, user).code, user });
  let run = await engine.start({ flow: "test.refund", version: "1.0.0", input: { order_id: "o-1", amount: eur(90000) }, user: clerk });
  // Bob changes the amount twice, so the step is at its limit of visits.
  run = await change(await change(run, 80000, bob), 70000, bob);
  // Gil sees 700 euro, which is over the limit, and hands the run over. It waits.
  run = await engine.handOver({ run: run.id, step: run.step, code: engine.show(run.id, gil).code, user: gil });
  assert.deepEqual([run.state, run.handed_by], ["review", "gil"]);
  // Bob makes it 150 euro. That is one visit too many, so the run needs a person.
  run = await change(run, 15000, bob);
  assert.deepEqual([run.state, run.handed_by, run.data.review.amount], ["needs_person", null, eur(15000)]);
  assert.equal((await toldTo(engine, run, gil)).at(-1), "The run entered review more than 3 times. The handover is over: the run needed a person.");
  // Gil's view shows the problem, and not the new amount. Their press brings the run back, and it waits.
  run = await engine.tryAgain({ run: run.id, step: run.step, code: engine.show(run.id, gil).code, user: gil });
  assert.deepEqual([run.state, run.handed_by, paid], ["review", null, []]);
});

test("a flow that starts at a marked step says nothing about a handover on its first move", async () => {
  const manifest = structuredClone(marked().manifest);
  manifest.start = "review";
  // The look-up is still on the map, behind the time limit that leads back.
  const flow = defineFlow(manifest, { ...refund, rules: { ...rules, underLimit: marked().rules.underLimit } });
  const { engine, start } = setUp({ flow });
  const run = await start();
  assert.deepEqual([run.state, run.handed_by], ["review", null]);
  assert.equal(engine.history(run.id).find(({ kind }) => kind === "move").input, null);
});

test("only the choices of the permissions that were given away are made", async () => {
  // A director may approve any amount. A manager only up to the limit.
  const manifest = structuredClone(marked().manifest);
  manifest.permissions["refunds:approve_any"] = "approve a refund of any size";
  manifest.states.review.without_person = { action: "approve", when: "mayGoOn" };
  manifest.lines.splice(manifest.lines.findIndex(({ action }) => action === "approve") + 1, 0, { from: "review", to: "pay_out", permission: "refunds:approve_any", action: "approve" });
  const flow = defineFlow(manifest, { ...refund, rules: { ...rules, underLimit: marked().rules.underLimit, mayGoOn: () => true } });
  const { engine, start, handOver } = setUp({ flow });
  const big = await start(50000);
  // Their other permissions are not kept: they have nothing to do with this run.
  const waiting = await handOver(big, { id: "ben", permissions: ["refunds:approve", "refunds:request", "kitchen:cook"] });
  assert.deepEqual([waiting.state, waiting.handed_permissions], ["review", ["refunds:approve"]]);
  // The director hands another run over, and theirs goes through.
  const director = { id: "dee", permissions: ["refunds:approve_any"] };
  assert.equal((await handOver(await start(50000), director)).state, "done");
});

test("a run that was handed over asks again where the level went back to ask", async () => {
  const { store, start, handOver } = setUp();
  const run = await start(50000);
  await handOver(run);
  const careful = setUp({ level: "ask", store });
  const changed = await careful.engine.act({ run: run.id, step: careful.engine.run(run.id).step, action: "change", data: { amount: eur(15000) }, code: careful.engine.show(run.id, manager).code, user: manager });
  assert.equal(changed.state, "review");
  // It doesn't say it is handed over there. What is final stays as the handover made it, because
  // the level may go back, and then a press without a proof would be the last one before a pay-out.
  const view = careful.engine.show(run.id, manager).view;
  assert.deepEqual([view.handed_over, view.actions.find(({ name }) => name === "change").final], [undefined, true]);
  await assert.rejects(careful.engine.act({ run: run.id, step: changed.step, action: "change", data: { amount: eur(14000) }, user: manager }), { code: "needs_view" });
});

test("handing over can't be passed on as text, and both doors of MCP take it from the view", async () => {
  const { engine, start } = setUp();
  const mcp = createMcp({ engine, page: "", userOf: () => manager });
  const ask = async (method, params) => {
    const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "0" }, "io.modelcontextprotocol/clientCapabilities": { extensions: { [FLOWS]: { revision: REVISION, proof: true } } } };
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method, ...(method === "tools/call" ? { "Mcp-Name": params.name } : {}) };
    const text = await (await mcp.fetch(new Request("http://localhost/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta } }) }))).text();
    const { result, error } = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text);
    return result ?? { error };
  };
  const run = await start();
  const answered = await ask("tools/call", { name: "flows_answer", arguments: { run: run.id, step: run.step, action: "hand_over" } });
  assert.equal(answered.structuredContent.refused, "needs_view");
  const step = await ask("flows/step", { run: run.id });
  // A run that wasn't handed over says nothing about it.
  assert.equal("handedOver" in step.step, false);
  assert.equal("handed_over" in (await ask("tools/call", { name: "flows_open", arguments: { run: run.id } })).structuredContent.view, false);
  assert.equal((await ask("flows/act", { run: run.id, step: run.step, action: "hand_over" })).error.data.reason, "needs_view");
  const done = await ask("flows/act", { run: run.id, step: run.step, action: "hand_over", proof: step._meta[FLOWS].proof });
  assert.deepEqual([done.step.state, done.step.handedOver], ["done", true]);

  // The view's own press, as the web page and the view send it.
  const second = await start();
  assert.equal((await press(engine, { run: second.id, step: second.step, action: "hand_over", code: engine.show(second.id, manager).code, user: manager })).state, "done");
});

test("the walks have to hand a run over once for every marked step", async () => {
  const walks = [
    { name: "Small", input: { order_id: "o-1", amount: eur(1000) }, steps: [], ends: "done" },
    { name: "Approved", input: { order_id: "o-1", amount: eur(9000) }, steps: [{ action: "approve" }], ends: "done" },
    { name: "Rejected", input: { order_id: "o-1", amount: eur(9000) }, steps: [{ action: "reject", data: { reason: "No." } }], ends: "rejected" },
    { name: "Changed", input: { order_id: "o-1", amount: eur(9000) }, steps: [{ action: "change", data: { amount: eur(8000) } }, { action: "approve" }], ends: "done" },
    { name: "Later", input: { order_id: "o-1", amount: eur(9000) }, steps: [{ action: "later" }, { timeout: true }, { action: "approve" }], ends: "done" },
  ];
  const handed = { name: "Handed over", input: { order_id: "o-1", amount: eur(9000) }, steps: [], ends: "done", handed_over: true };
  const walk = (given) => walkFlow({ definition: marked(), walks: given, connections });
  assert.deepEqual((await walk(walks)).problems, ["No walk hands a run over and lets review go on without a person."]);
  assert.deepEqual((await walk([...walks, handed])).problems, []);
  assert.deepEqual((await walk([...walks, { ...handed, handed_over: "yes" }])).problems, ['"Handed over": handed_over is true or false.']);
  // The run's own choice walks the line, but a person's press is still another way through it.
  const noPerson = walks.filter(({ steps }) => !steps.some(({ action }) => action === "approve"));
  assert.deepEqual((await walk([...noPerson, handed])).problems.filter((problem) => problem.includes(" approve ")), ["No walk has a person choose approve at review."]);
  // A walk can't hand over a run of a flow that marks nothing.
  const plain = await walkFlow({ definition: refund, walks: [...walks, handed], connections });
  assert.deepEqual(plain.problems, ['"Handed over": it couldn\'t be handed over: You can\'t hand this run over.']);
});
