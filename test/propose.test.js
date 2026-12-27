// A card has no boxes to type in. What a choice needs comes from the chat: the AI client
// proposes the values, the step shows them, and only a person's press sends them.

import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeBlog } from "../connections/fake-blog.js";
import { createEngine, loadFlow, openStore } from "../src/index.js";

const refund = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
const manager = { id: "ben", permissions: ["refunds:approve"] };
const clerk = { id: "ana", permissions: ["refunds:request"] };
const eur = (cents) => ({ cents, currency: "EUR" });

async function setUp() {
  const paid = [];
  const connections = { database: { find: () => ({ known: true }) }, payments: { refund: (input) => (paid.push(input), { refund_id: "r-1" }) } };
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: [refund], environment: { name: "sandbox", connections } });
  const run = await engine.start({ flow: "test.refund", version: refund.manifest.version, input: { order_id: "o-1", amount: eur(9000) }, user: clerk });
  assert.equal(run.state, "review");
  const draft = (user = manager) => engine.show(run.id, user).view.draft;
  return { engine, run, paid, draft };
}

test("proposed values show in the step, and move nothing", async () => {
  const { engine, run, paid, draft } = await setUp();
  assert.equal(draft(), null);
  engine.propose({ run: run.id, step: run.step, action: "change", data: { amount: eur(8000) }, user: manager });
  assert.deepEqual(draft(), { action: "change", fields: [{ name: "amount", label: "Amount", type: "money", value: eur(8000) }], missing: [] });
  const { view } = engine.show(run.id, manager);
  assert.deepEqual([view.state, view.step, view.fields.find(({ name }) => name === "amount").value], ["review", run.step, eur(9000)]);
  assert.deepEqual(paid, []);
  // The history keeps what was chosen, not what was proposed.
  assert.equal(engine.history(run.id).some(({ name }) => name === "change"), false);

  // A newer proposal takes the place of the older one, also for another choice.
  engine.propose({ run: run.id, step: run.step, action: "reject", data: { reason: "Too late." }, user: manager });
  assert.equal(draft().action, "reject");
});

test("a proposal is for one step, and is gone once the run moves", async () => {
  const { engine, run, draft } = await setUp();
  engine.propose({ run: run.id, step: run.step, action: "change", data: { amount: eur(8000) }, user: manager });
  const moved = await engine.act({ run: run.id, step: run.step, action: "change", data: { amount: eur(8000) }, code: engine.show(run.id, manager).code, user: manager });
  assert.equal(moved.state, "review");
  assert.equal(draft(), null);
  assert.equal(engine.run(run.id).draft, null);
  assert.throws(() => engine.propose({ run: run.id, step: run.step, action: "change", data: { amount: eur(7000) }, user: manager }), { code: "outdated_card" });
});

test("only values that fit a choice this person has can be proposed", async () => {
  const { engine, run, draft } = await setUp();
  const propose = (action, data, user = manager) => () => engine.propose({ run: run.id, step: run.step, action, data, user });
  assert.throws(propose("change", { amount: "a lot" }), { code: "bad_data" });
  assert.throws(propose("change", {}), { code: "bad_data" });
  assert.throws(propose("reject", { reason: 5 }), { code: "bad_data" });
  assert.throws(propose("change", { amount: eur(1), more: 1 }), { code: "bad_data" });
  assert.throws(propose("vanish", {}), { code: "no_action" });
  // Approving asks for nothing, so there is nothing to propose: it is pressed on the card.
  assert.throws(propose("approve", {}), { code: "nothing_to_propose" });
  // The clerk started the run, but the choice is the manager's.
  assert.throws(propose("change", { amount: eur(1) }, clerk), { code: "not_allowed" });
  assert.throws(propose("change", { amount: eur(1) }, { id: "eve", permissions: ["refunds:approve"].slice(1) }), { code: "not_allowed" });
  assert.equal(draft(), null);
});

test("a value that isn't given stays as the card shows it", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const post = await loadFlow(`${import.meta.dirname}/../flows/publish-post`);
  const author = { id: "ana", permissions: ["posts:write", "posts:publish"] };
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: [post], environment: { name: "sandbox", connections: { blog: fakeBlog({ file: join(folder, "blog.jsonl"), now: () => new Date(0) }) } } });
  const input = { title: "Hello", text: "First line.\n\nSecond.", summary: "A first post.", link: "https://example.com" };
  const run = await engine.start({ flow: "post.publish", version: post.manifest.version, input, user: author });
  assert.equal(run.state, "review");
  engine.propose({ run: run.id, step: run.step, action: "save_changes", data: { title: "Hello there" }, user: author });
  const values = () => Object.fromEntries(engine.show(run.id, author).view.draft.fields.map(({ name, value }) => [name, value]));
  assert.deepEqual(values(), { ...input, title: "Hello there" });
  // A second proposal for the same choice adds to the first: the card was showing the new title.
  engine.propose({ run: run.id, step: run.step, action: "save_changes", data: { summary: "Shorter." }, user: author });
  assert.deepEqual(values(), { ...input, title: "Hello there", summary: "Shorter." });
});

test("a part of what a choice needs is kept, and the choice waits for the rest", async (t) => {
  const request = await loadFlow(`${import.meta.dirname}/../flows/refund-request`);
  const person = { id: "ana", permissions: ["refunds:request"] };
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: [request], environment: { name: "sandbox", connections: { orders: {}, payments: {} } } });
  const run = await engine.start({ flow: "refund.request", version: "1.0.0", input: {}, user: person });
  const draft = () => engine.show(run.id, person).view.draft;
  const propose = (data) => engine.propose({ run: run.id, step: run.step, action: "send", data, user: person });

  // "I want a refund for order 1004": the order is known, the rest isn't yet.
  propose({ order_id: "1004" });
  assert.deepEqual(draft().fields.map(({ name, value }) => [name, value]), [["order_id", "1004"]]);
  assert.deepEqual(draft().missing.map(({ name }) => name), ["amount", "reason"]);
  // The choice can't be made with a part, whoever sends it.
  await assert.rejects(engine.act({ run: run.id, step: run.step, action: "send", data: { order_id: "1004" }, code: engine.show(run.id, person).code, user: person }), { code: "bad_data" });
  // A value still has to fit its field, and a field the choice doesn't have is refused.
  assert.throws(() => propose({ amount: "a lot" }), { code: "bad_data" });
  assert.throws(() => propose({ colour: "red" }), { code: "bad_data", message: `"colour" isn't expected here.` });
  assert.throws(() => propose(null), { code: "bad_data" });

  propose({ amount: { cents: 7000, currency: "EUR" }, reason: "I changed my mind." });
  assert.deepEqual(draft().missing, []);
  assert.deepEqual(draft().fields.map(({ name }) => name), ["order_id", "amount", "reason"]);
});
