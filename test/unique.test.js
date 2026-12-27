// A flow can say what a run is about, with `unique`. The same person then has one open run for
// it: a second start gives the open one back, and a value that arrives later is checked then.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createEngine, defineFlow, loadFlow, openStore } from "../src/index.js";

const refund = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
const clerk = { id: "ana", permissions: ["refunds:request"] };
const other = { id: "kim", permissions: ["refunds:request"] };
const manager = { id: "ben", permissions: ["refunds:approve"] };
const eur = (cents) => ({ cents, currency: "EUR" });
const connections = { database: { find: () => ({ known: true }) }, payments: { refund: () => ({ refund_id: "r-1" }) } };
const parts = await import("./fixtures/refund/index.js");
const file = JSON.parse(readFileSync(`${import.meta.dirname}/fixtures/refund/flow.json`, "utf8"));
const withUnique = (unique) => defineFlow({ ...structuredClone(file), unique }, parts);
const engineFor = (...flows) => createEngine({ store: openStore({ environment: "sandbox" }), flows, environment: { name: "sandbox", connections } });
const start = (engine, order_id, user = clerk) => engine.start({ flow: "test.refund", version: refund.manifest.version, input: { order_id, amount: eur(9000) }, user });

test("a second start for the same thing gives the open run back", async () => {
  const engine = engineFor(withUnique(["order_id"]));
  const first = await start(engine, "o-1");
  assert.equal(first.already, undefined);
  const again = await start(engine, "o-1");
  assert.deepEqual([again.id, again.already, again.state], [first.id, true, "review"]);
  assert.equal(engine.runsOf(clerk, {}).length, 1);

  // Another thing, and another person, each get a run of their own.
  assert.notEqual((await start(engine, "o-2")).id, first.id);
  assert.notEqual((await start(engine, "o-1", other)).id, first.id);

  // Once the run has ended, the same thing can be started again.
  await engine.act({ run: first.id, step: first.step, action: "reject", data: { reason: "No." }, code: engine.show(first.id, manager).code, user: manager });
  const next = await start(engine, "o-1");
  assert.notEqual(next.id, first.id);
  assert.equal(next.already, undefined);
});

test("an empty list means one open run for each person, and no list means any number", async () => {
  const one = engineFor(withUnique([]));
  const first = await start(one, "o-1");
  assert.equal((await start(one, "o-2")).id, first.id);
  assert.notEqual((await start(one, "o-1", other)).id, first.id);

  const any = engineFor(refund);
  assert.notEqual((await start(any, "o-1")).id, (await start(any, "o-1")).id);
});

test("a value that arrives at a later step is checked when it is proposed and when it is pressed", async () => {
  const request = await loadFlow(`${import.meta.dirname}/../flows/refund-request`);
  assert.deepEqual(request.manifest.unique, ["order_id"]);
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: [request], environment: { name: "sandbox", connections: { orders: {}, payments: {} } } });
  const begin = (user = clerk) => engine.start({ flow: "refund.request", version: "1.0.0", input: {}, user });
  const propose = (run, data, user = clerk) => engine.propose({ run: run.id, step: run.step, action: "send", data, user });

  // The first chat got as far as the order. Nothing was pressed.
  const first = await begin();
  propose(first, { order_id: "1004" });
  // A second chat starts again: the start can't know the order yet, so it is a new run.
  const second = await begin();
  assert.notEqual(second.id, first.id);
  // The order arrives, and the open run is named.
  assert.throws(() => propose(second, { order_id: "1004" }), { code: "already_open", run: first.id, message: new RegExp(first.id) });
  await assert.rejects(engine.act({ run: second.id, step: second.step, action: "send", data: { order_id: "1004", amount: eur(7000), reason: "I changed my mind." }, code: engine.show(second.id, clerk).code, user: clerk }), { code: "already_open" });
  // Another order is fine there, and so is the same order for another person.
  propose(second, { order_id: "1005" });
  propose(await begin(other), { order_id: "1004" }, other);
  // The first run can still go on with its own order.
  propose(first, { amount: eur(7000) });
});

test("the names in `unique` must arrive together", () => {
  const problemsOf = (unique) => {
    try {
      withUnique(unique);
      return "";
    } catch (error) {
      return error.message;
    }
  };
  assert.equal(problemsOf(["order_id"]), "");
  assert.equal(problemsOf(["reason"]), "");
  assert.match(problemsOf(["order_id", "reason"]), /must all be fields of the flow's input, or all of one action of a view/);
  assert.match(problemsOf(["nothing"]), /must all be fields/);
  assert.match(problemsOf("order_id"), /unique must be a list of field names/);
  assert.match(problemsOf(["order_id", "order_id"]), /each once/);
});

test("what a run is about follows its proposal, and small differences in writing don't count", async () => {
  const request = await loadFlow(`${import.meta.dirname}/../flows/refund-request`);
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: [request], environment: { name: "sandbox", connections: { orders: {}, payments: {} } } });
  const begin = () => engine.start({ flow: "refund.request", version: "1.0.0", input: {}, user: clerk });
  const propose = (run, order_id) => engine.propose({ run: run.id, step: run.step, action: "send", data: { order_id }, user: clerk });
  const [first, second] = [await begin(), await begin()];

  propose(first, "1004");
  // The first run changes its mind: it is about 1005 now, and 1004 is free again.
  propose(first, "1005");
  propose(second, "1004");
  assert.throws(() => propose(second, " 1005 "), { code: "already_open" });
  // A proposal that would put two runs on one thing is refused on either side.
  assert.throws(() => propose(first, "1004"), { code: "already_open" });
  // Nothing proposed is kept as what the run is about: only a press does that.
  assert.equal(engine.run(first.id).unique_key, null);
});

test("two people's runs never clash, whatever the value", async () => {
  const engine = engineFor(withUnique(["reason"]));
  // Ana's run waits for the manager. Kim starts another, and the manager gives the same reason on both.
  const [mine, theirs] = [await start(engine, "o-1"), await start(engine, "o-2", other)];
  const reject = (run, user) => engine.act({ run: run.id, step: run.step, action: "reject", data: { reason: "No." }, code: engine.show(run.id, user).code, user });
  await reject(mine, manager);
  await reject(theirs, manager);
});

test("the refund example takes the order at the start, so a second ask opens the run that is there", async () => {
  const request = await loadFlow(`${import.meta.dirname}/../flows/refund-request`);
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: [request], environment: { name: "sandbox", connections: { orders: {}, payments: {} } } });
  const begin = (input) => engine.start({ flow: "refund.request", version: "1.0.0", input, user: clerk });

  const first = await begin({ order_id: "1004" });
  // The view shows the order, and a proposal for the rest takes it over.
  const shown = engine.show(first.id, clerk).view;
  assert.deepEqual(shown.fields.filter(({ value }) => value !== undefined).map(({ name, value }) => [name, value]), [["order_id", "1004"]]);
  // So the order isn't one of the things the choice still needs.
  assert.deepEqual(shown.actions.find(({ name }) => name === "send").needs, ["amount", "reason"]);
  engine.propose({ run: first.id, step: first.step, action: "send", data: { amount: eur(7000) }, user: clerk });
  const { draft } = engine.show(first.id, clerk).view;
  assert.deepEqual([draft.fields.map(({ name }) => name), draft.missing.map(({ name }) => name)], [["order_id", "amount"], ["reason"]]);

  // The same ask again: no new run, and no refusal.
  const again = await begin({ order_id: "1004" });
  assert.deepEqual([again.id, again.already], [first.id, true]);
  // Without an order the start can't know, as before.
  const blank = await begin({});
  assert.notEqual(blank.id, first.id);

  // The person changes their mind about the order: the proposal says what the run is about now.
  engine.propose({ run: first.id, step: first.step, action: "send", data: { order_id: "1005" }, user: clerk });
  assert.equal((await begin({ order_id: "1005" })).id, first.id);
  // Until the press, the run holds both orders, so no second run can take either.
  assert.throws(() => engine.propose({ run: blank.id, step: blank.step, action: "send", data: { order_id: "1004" }, user: clerk }), { code: "already_open" });
  assert.equal((await begin({ order_id: "1004" })).id, first.id);
  // The press settles it: the run is about 1005, and 1004 is free again.
  await engine.act({ run: first.id, step: first.step, action: "send", data: { order_id: "1005", amount: eur(7000), reason: "I changed my mind." }, code: engine.show(first.id, clerk).code, user: clerk }).catch(() => {});
  assert.equal(engine.run(first.id).unique_key, '["1005"]');
  engine.propose({ run: blank.id, step: blank.step, action: "send", data: { order_id: "1004" }, user: clerk });
});
