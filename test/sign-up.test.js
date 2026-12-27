import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fakeCrm } from "../connections/fake-crm.js";
import { fakePayments } from "../connections/fake-payments.js";
import { createEngine, createMcp, loadFlow, openStore } from "../src/index.js";
import { taxOn, tools } from "../flows/sign-up/index.js";

const signUp = await loadFlow(`${import.meta.dirname}/../flows/sign-up`);
const user = { id: "ana", permissions: ["accounts:sign_up", "accounts:support"] };
const ana = { name: "Ana Example", email: "ana@example.com", country: "Finland" };
const DAY = 86_400_000;
const eur = (cents) => ({ cents, currency: "EUR" });

function setUp(t) {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const world = { time: 0, status: "paid" };
  const payments = fakePayments({ file: join(folder, "payments.jsonl"), answer: () => world.status });
  const crm = fakeCrm({ file: join(folder, "crm.jsonl") });
  const now = () => world.time;
  const engine = createEngine({ store: openStore({ environment: "sandbox", now }), flows: [signUp], environment: { name: "sandbox", connections: { payments, crm } }, now });
  const start = (input = ana) => engine.start({ flow: "customer.sign_up", version: "1.0.0", input, user });
  const press = (run, action, data) => engine.act({ run: run.id, step: run.step, action, data, user });
  const toSummary = async ({ plan = "Starter", tokens = "10 million", input } = {}) => press(await press(await start(input), "choose", { plan }), "choose", { tokens });
  const toPay = async (choices) => press(await toSummary(choices), "go_to_payment");
  const view = (run) => engine.show(run.id, user).view;
  const value = (run, name) => view(run).fields.find((field) => field.name === name)?.value;
  return { world, engine, payments, crm, start, press, toSummary, toPay, view, value };
}

test("a customer chooses, pays and is saved", async (t) => {
  const { payments, crm, start, press, view, value } = setUp(t);
  const first = await start();
  assert.match(value(first, "prices"), /Starter: 19\.00 EUR a month/);
  const second = await press(first, "choose", { plan: "Starter" });
  assert.match(value(second, "prices"), /10 million: 90\.00 EUR, once/);
  const summary = await press(second, "choose", { tokens: "10 million" });
  // 25.5% of 19.00 is 4.845, so 4.85. Of 90.00 it's 22.95.
  assert.deepEqual([value(summary, "before_tax"), value(summary, "tax"), value(summary, "total"), value(summary, "monthly")], [eur(10900), eur(2780), eur(13680), eur(2385)]);
  assert.equal(value(summary, "tax_rate"), "25.5%");
  assert.deepEqual(payments.log(), []);

  const paying = await press(summary, "go_to_payment");
  assert.equal(paying.state, "pay");
  assert.match(value(paying, "address"), /^https:\/\/pay\.example\//);
  const [{ at, checkout, ...order }] = payments.log();
  assert.deepEqual(order, { status: "open", email: ana.email, plan: "Starter", tokens: "10 million", monthly: eur(2385), once: eur(11295) });
  assert.deepEqual(crm.customers(), []);

  const done = await press(paying, "paid");
  assert.equal(done.state, "done");
  assert.equal(view(done).text, "Ana Example has the Starter plan. Extra tokens: 10 million. Paid today: 136.80 EUR.");
  const [{ customer, ...saved }] = crm.customers();
  assert.deepEqual(saved, { ...ana, plan: "Starter", tokens: "10 million", checkout });
});

test("for every choice, the parts that are paid add up to the total on the view", () => {
  const { input, run } = tools["order.add_up"];
  let checked = 0;
  for (const country of input.country) {
    for (const plan of input.plan) {
      for (const tokens of input.tokens) {
        const { before_tax, tax, total, monthly, once } = run({ input: { ...ana, country, plan, tokens } });
        assert.equal(before_tax.cents + tax.cents, total.cents);
        assert.equal(monthly.cents + once.cents, total.cents);
        checked += 1;
      }
    }
  }
  assert.equal(checked, 45);
  assert.deepEqual([taxOn(1900, 2550), taxOn(10, 2500), taxOn(1, 4999), taxOn(0, 2000)], [485, 3, 0, 0]);
});

test("changes on the summary are added up again, and those are what's paid", async (t) => {
  const { payments, press, toSummary, value } = setUp(t);
  const changed = await press(await toSummary(), "save_changes", { ...ana, country: "Germany", plan: "Team", tokens: "None" });
  assert.deepEqual([value(changed, "total"), value(changed, "monthly")], [eur(5831), eur(5831)]);
  await press(changed, "go_to_payment");
  assert.deepEqual(payments.log()[0].monthly, eur(5831));
  assert.deepEqual(payments.log()[0].once, eur(0));
});

test("with a name or address missing, nobody can go on to pay", async (t) => {
  const { payments, press, toSummary, view, value } = setUp(t);
  const run = await toSummary({ input: { ...ana, name: " ", email: "ana@example" } });
  assert.equal(value(run, "to_fix").split("\n").length, 2);
  assert.equal(view(run).actions.find(({ name }) => name === "go_to_payment").blocked, true);
  await assert.rejects(press(run, "go_to_payment"), { code: "not_now" });
  const fixed = await press(run, "save_changes", { ...ana, plan: "Starter", tokens: "None" });
  assert.equal(value(fixed, "to_fix"), undefined);
  assert.equal((await press(fixed, "go_to_payment")).state, "pay");
  assert.equal(payments.log().length, 1);
});

test("saying \"I've paid\" isn't enough", async (t) => {
  const { world, crm, press, toPay, value } = setUp(t);
  world.status = "open";
  const again = await press(await toPay(), "paid");
  assert.equal(again.state, "pay");
  assert.match(value(again, "note"), /hasn't come in/);
  assert.deepEqual(crm.customers(), []);
  world.status = "paid";
  assert.equal((await press(again, "paid")).state, "done");

  world.status = "expired";
  assert.equal((await press(await toPay(), "paid")).state, "stopped");
  assert.equal(crm.customers().length, 1);
});

test("who stops while paying can't be charged later", async (t) => {
  const { payments, crm, press, toPay } = setUp(t);
  assert.equal((await press(await toPay(), "cancel")).state, "stopped");
  assert.equal(payments.log().at(-1).status, "closed");
  assert.deepEqual(crm.customers(), []);
});

test("a payment that came in first still counts, when the customer stops or time runs out", async (t) => {
  const { world, engine, payments, crm, press, toPay } = setUp(t);
  const first = await toPay();
  payments.lookAt(payments.log().at(-1).checkout);
  assert.equal((await press(first, "cancel")).state, "done");

  const second = await toPay();
  payments.lookAt(payments.log().at(-1).checkout);
  const third = await toPay({ input: { ...ana, email: "other@example.com" } });
  world.time += DAY;
  assert.deepEqual(await engine.tick(), []);
  assert.deepEqual([engine.run(second.id).state, engine.run(third.id).state], ["done", "stopped"]);
  assert.deepEqual(crm.customers().map(({ email }) => email), [ana.email]);
});

test("when a paid customer can't be saved, support finishes it without a second payment", async (t) => {
  const { engine, payments, crm, press, toPay } = setUp(t);
  const { saveCustomer } = crm;
  crm.saveCustomer = () => Promise.reject(new Error("the customer list is closed."));
  const stuck = await press(await toPay(), "paid");
  assert.equal(stuck.state, "needs_person");
  assert.match(stuck.problem, /closed/);
  crm.saveCustomer = saveCustomer;
  const before = payments.log().length;
  assert.equal((await engine.tryAgain({ run: stuck.id, step: stuck.step, user })).state, "done");
  assert.equal(payments.log().length, before);
  assert.equal(crm.customers().length, 1);
});

test("the same email address is never saved twice", async (t) => {
  const { crm, press, toPay } = setUp(t);
  await press(await toPay(), "paid");
  const [{ customer }] = crm.customers();
  await press(await toPay({ plan: "Team", input: { ...ana, email: "ANA@example.com" } }), "paid");
  assert.equal(crm.customers().length, 1);
  assert.deepEqual([crm.customers()[0].customer, crm.customers()[0].plan], [customer, "Team"]);
});

test("no view or input of this flow asks for a card number", () => {
  const asked = [signUp.manifest.input, ...Object.values(signUp.views).flatMap(({ actions }) => Object.values(actions))].flatMap(Object.keys);
  assert.deepEqual([...new Set(asked)].sort(), ["country", "email", "name", "plan", "tokens"]);
});

test("a client without views reads the choices, and can pass on an answer", async (t) => {
  const { engine } = setUp(t);
  const mcp = createMcp({ engine, page: "", userOf: () => user });
  const call = async (name, input) => {
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    const text = await (await mcp.fetch(new Request("http://localhost/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }) }))).text();
    return JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text).result;
  };
  const first = await call("start_customer_sign_up", ana);
  assert.match(first.content[0].text, /needs plan: Starter or Team or Business/);
  const { run, step } = first.structuredContent.view;
  assert.equal((await call("flows_answer", { run, step, action: "choose", data: { plan: "Free" } })).isError, true);
  assert.equal((await call("flows_answer", { run, step, action: "choose", data: { plan: "Team" } })).structuredContent.view.state, "choose_tokens");
});
