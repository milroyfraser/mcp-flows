import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fakeMail } from "../connections/fake-mail.js";
import { fakePayments } from "../connections/fake-payments.js";
import { SIGNATURE, signedHeaders } from "../connections/signed-events.js";
import { createHttp } from "../src/http.js";
import { createEngine, createMcp, defineFlow, loadFlow, openStore } from "../src/index.js";

const followUp = await loadFlow(`${import.meta.dirname}/../flows/failed-payment`);
const changed = (change) => {
  const { always, ...rules } = followUp.rules;
  return defineFlow({ ...structuredClone(followUp.manifest), ...change }, { tools: followUp.tools, views: followUp.views, rules });
};
const DAY = 86_400_000;
const secret = "made-up-secret";
const support = { id: "sam", permissions: ["payments:support"] };
const details = { payment: "payment-1", customer: "customer-1", name: "Ana Example", email: "ana@example.com", amount: { cents: 2385, currency: "EUR" }, address: "https://pay.example/payment-1" };
const failed = (more = {}) => JSON.stringify({ id: "event-1", type: "payment.failed", data: details, ...more });
const until = async (done) => {
  for (let turn = 0; !done(); turn += 1) {
    assert.ok(turn < 1000, "it took too long");
    await new Promise((next) => setTimeout(next, 5));
  }
};

async function setUp(t, { flows = [followUp], send, path } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const clock = { time: Date.UTC(2026, 11, 16) };
  const now = () => clock.time;
  const payments = fakePayments({ file: join(folder, "payments.jsonl"), secret, now: () => new Date(clock.time) });
  const mail = fakeMail({ file: join(folder, "mail.jsonl") });
  const connections = { payments, mail: send ? { send } : mail, silent: {} };
  const store = openStore({ path, environment: "sandbox", now });
  const engine = createEngine({ store, flows, environment: { name: "sandbox", connections }, now });
  const problems = [];
  const http = createHttp({ mcp: {}, engine, onProblem: (problem) => problems.push(problem), now });
  await new Promise((done) => http.listen(0, "127.0.0.1", done));
  t.after(() => (http.close(), http.closeAllConnections()));
  const post = async (body, { headers = signedHeaders({ secret, body, time: clock.time }), to = "payments", method = "POST" } = {}) => {
    const response = await fetch(`http://127.0.0.1:${http.address().port}/events/${to}`, { method, headers, ...(method === "POST" ? { body } : {}) });
    return [response.status, await response.text()];
  };
  // Sends the event, and gives its run once it waits or is stuck.
  const begin = async (body = failed()) => {
    assert.deepEqual(await post(body), [200, "ok"]);
    await until(() => ["time_to_pay", "needs_person"].includes(engine.runs()[0].state));
    return engine.runs()[0];
  };
  return { engine, store, clock, payments, mail, problems, post, begin };
}

test("an event sends the reminder, and nothing happens before three days have passed", async (t) => {
  const { engine, clock, payments, mail, begin } = await setUp(t);
  const run = await begin();
  assert.equal(run.state, "time_to_pay");
  assert.equal(run.wait_until, clock.time + 3 * DAY);
  const [{ to, text }] = mail.sent();
  assert.equal(to, "ana@example.com");
  assert.match(text, /^Hello Ana Example,\n\nYour payment of 23\.85 EUR didn't go through.*\nhttps:\/\/pay\.example\/payment-1\n/);
  clock.time += 3 * DAY - 1;
  await engine.tick();
  assert.equal(engine.run(run.id).state, "time_to_pay");
  assert.deepEqual(payments.log(), []);
});

test("not paid after three days: the account is paused", async (t) => {
  const { engine, clock, payments, mail, begin } = await setUp(t);
  const { id } = await begin();
  payments.pay("payment-2"); // Somebody else's.
  clock.time += 3 * DAY;
  assert.deepEqual(await engine.tick(), []);
  const run = engine.run(id);
  assert.equal(run.state, "paused");
  assert.ok(run.ended_at);
  assert.deepEqual(payments.log().slice(1).map(({ customer, account }) => [customer, account]), [["customer-1", "paused"]]);
  assert.equal(mail.sent().length, 1);
});

test("paid within three days: the account stays open", async (t) => {
  const { engine, clock, payments, begin } = await setUp(t);
  const { id } = await begin();
  payments.pay("payment-1");
  clock.time += 3 * DAY;
  await engine.tick();
  assert.equal(engine.run(id).state, "paid");
  assert.ok(!payments.log().some(({ account }) => account));
});

test("nobody is behind the run: it has a name of its own, and no permission", async (t) => {
  const { engine, clock, begin } = await setUp(t);
  const run = await begin();
  assert.equal(run.started_by, "event:payments");
  const [start] = engine.history(run.id);
  assert.deepEqual([start.kind, start.who, start.name], ["start", "event:payments", "payment.failed"]);
  clock.time += 3 * DAY;
  await engine.tick();
  assert.deepEqual([...new Set(engine.history(run.id).map(({ who }) => who))], ["event:payments", "system"]);
  // And no person can start it, whatever permission they have.
  await assert.rejects(engine.start({ flow: "payment.follow_up", version: "1.0.0", input: details, user: support }), { code: "not_allowed" });
});

test("an event can't move a person's line", async (t) => {
  const asking = defineFlow(
    {
      ...structuredClone(followUp.manifest),
      permissions: { ...followUp.manifest.permissions, "event:payments": "go on" },
      start: "ask",
      states: { ask: { type: "wait", title: "Go on?", view: "ask", time_limit: "1d" }, done: { type: "end", title: "Done" } },
      lines: [{ from: "ask", to: "done", permission: "event:payments", action: "go_on" }],
    },
    { views: { ask: { shows: {}, actions: { go_on: {} }, text: () => "Go on?" } } },
  );
  const { engine, post } = await setUp(t, { flows: [asking] });
  await post(failed());
  await post(failed({ id: "event-2" }));
  assert.deepEqual(engine.runs().map(({ state }) => state), ["ask", "ask"]);
  // Not even when somebody uses the name it runs under.
  const [{ id: run, step }] = engine.runs();
  await assert.rejects(engine.act({ run, step, action: "go_on", user: { id: "event:payments", permissions: [] } }), { code: "not_allowed" });
});

test("a wrong signature, an old one or a changed body starts nothing, and the answer says nothing", async (t) => {
  const { engine, clock, problems, post } = await setUp(t);
  const body = failed();
  const signed = (more) => signedHeaders({ secret, body, time: clock.time, ...more });
  const refused = [
    [body, {}],
    [body, { [SIGNATURE]: "" }],
    [body, { [SIGNATURE]: "t=1,v1=abc" }],
    [body, signed({ secret: "another" })],
    [body, signed({ time: clock.time - 5 * 60_000 - 1000 })],
    [body, signed({ time: clock.time + 5 * 60_000 + 1000 })],
    // An old signature with a new time on it.
    [body, { [SIGNATURE]: signed({ time: clock.time - DAY })[SIGNATURE].replace(/t=\d+/, `t=${clock.time / 1000}`) }],
    [body.replace("2385", "1"), signed()],
    [`${body} `, signed()],
    ["not json", signedHeaders({ secret, body: "not json", time: clock.time })],
  ];
  for (const [given, headers] of refused) assert.deepEqual(await post(given, { headers }), [404, "Not found"]);
  // A stranger can send as many as they like, so the log gets one line a minute at most.
  assert.equal(problems.length, 1);
  clock.time += 61_000;
  await post(body, { headers: {} });
  assert.match(problems[1], /signature is wrong or too old\. 9 more were refused since the last line\.$/);
  assert.equal(engine.runs().length, 0);
  assert.deepEqual(await post(body, { headers: signed({ time: clock.time - 4 * 60_000 }) }), [200, "ok"]);
});

test("without a secret, every event is refused", () => {
  const body = failed();
  for (const none of [undefined, ""]) assert.equal(fakePayments({ file: "unused", secret: none }).readEvent({ headers: signedHeaders({ secret: "", body }), body }), null);
});

test("the same event again, later or at the same moment, starts one run", async (t) => {
  const { engine, clock, mail, post, begin } = await setUp(t);
  const answers = await Promise.all([post(failed()), post(failed()), post(failed())]);
  assert.deepEqual(answers, Array(3).fill([200, "ok"]));
  clock.time += DAY;
  await begin();
  assert.equal(engine.runs().length, 1);
  assert.equal(mail.sent().length, 1);
  await begin(failed({ id: "event-2" }));
  assert.equal(engine.runs().length, 2);
});

test("the sender gets its answer while the work is still going on", async (t) => {
  let finish;
  const { engine, post } = await setUp(t, { send: () => new Promise((done) => (finish = () => done({ message: "m-1" }))) });
  assert.deepEqual(await post(failed()), [200, "ok"]);
  const [{ id, working }] = engine.runs();
  assert.equal(working, 1);
  finish();
  await until(() => engine.run(id).state === "time_to_pay");
});

test("an event that was taken isn't lost or done twice when the program stops right after", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, "flows.sqlite");
  const body = failed();
  const before = await setUp(t, { path });
  const event = { connection: "payments", headers: signedHeaders({ secret, body, time: before.clock.time }), body: Buffer.from(body) };
  const id = await before.engine.receive(event);
  assert.equal(before.engine.run(id).state, "remind");
  assert.deepEqual(before.mail.sent(), []);
  before.store.close();

  const after = await setUp(t, { path });
  assert.deepEqual(await after.engine.recover(), []);
  assert.equal(after.engine.run(id).state, "time_to_pay");
  assert.equal(await after.engine.receive(event), null);
  assert.equal(after.engine.runs().length, 1);
  assert.equal(after.mail.sent().length, 1);
  after.store.close();
});

test("when the run can't be kept, the event isn't either, so it can come again", async (t) => {
  const { engine, store, problems, post, begin } = await setUp(t);
  const { addEvent } = store;
  store.addEvent = () => {
    throw new Error("the disk is full");
  };
  assert.deepEqual(await post(failed()), [500, "Something went wrong."]);
  assert.equal(problems.length, 1);
  assert.equal(engine.runs().length, 0);
  store.addEvent = addEvent;
  await begin();
});

test("an event no flow wants is taken, and starts nothing", async (t) => {
  const { engine, post } = await setUp(t);
  assert.deepEqual(await post(failed({ type: "payment.made" })), [200, "ok"]);
  assert.equal(engine.runs().length, 0);
});

test("an event whose data doesn't fit is refused, and can come again", async (t) => {
  const { engine, problems, post, begin } = await setUp(t);
  const { email, ...rest } = details;
  assert.deepEqual(await post(failed({ data: rest })), [422, "Refused"]);
  assert.match(problems[0], /"email" is missing/);
  for (const more of [{ data: null }, { id: undefined }, { id: "" }]) assert.equal((await post(failed(more)))[0], 422);
  assert.equal(engine.runs().length, 0);
  // What the flow doesn't ask for isn't kept.
  const run = await begin(failed({ data: { ...details, phone: "555-0100" } }));
  assert.deepEqual(run.data.input, details);
});

test("only a connection that gets events has an address, and a huge body is refused", async (t) => {
  const { engine, post } = await setUp(t);
  for (const to of ["gone", "silent", "mail", "constructor", "__proto__", "", "payments/more"]) assert.deepEqual(await post(failed(), { to }), [404, "Not found"], to);
  assert.equal((await post("", { method: "GET" }))[0], 404);
  assert.equal((await post("x".repeat(1_000_001)))[0], 413);
  assert.equal(engine.runs().length, 0);
});

test("a reminder that fails goes to a person, and isn't sent again by itself", async (t) => {
  let works = false;
  let tries = 0;
  const { engine, clock, begin } = await setUp(t, { send: () => ((tries += 1), works ? { message: "m-1" } : Promise.reject(new Error("the mail server is closed."))) });
  const run = await begin();
  assert.equal(run.state, "needs_person");
  assert.match(run.problem, /reminder\.send failed: the mail server is closed/);
  clock.time += 10 * DAY;
  await engine.tick();
  await engine.recover();
  await begin(); // The same event once more.
  assert.equal(tries, 1);
  works = true;
  const again = await engine.tryAgain({ run: run.id, step: run.step, user: support });
  assert.deepEqual([again.state, tries], ["time_to_pay", 2]);
});

test("the newest version gets the event, and one event has one flow", async (t) => {
  const older = changed({ version: "1.9.0" });
  const { begin } = await setUp(t, { flows: [followUp, changed({ version: "1.10.0" }), older] });
  assert.equal((await begin()).version, "1.10.0");
  // Where the newest has no starts_on, the event isn't wanted any more.
  const { starts_on, ...manifest } = followUp.manifest;
  const closed = await setUp(t, { flows: [older, defineFlow({ ...manifest, version: "2.0.0", starts: ["payments:support"] }, { tools: followUp.tools, views: {}, rules: { wasPaid: followUp.rules.wasPaid, stillUnpaid: followUp.rules.stillUnpaid } })] });
  assert.deepEqual(await closed.post(failed()), [200, "ok"]);
  assert.equal(closed.engine.runs().length, 0);

  await assert.rejects(setUp(t, { flows: [followUp, changed({ flow: "payment.other" })] }), { code: "event_twice" });
  for (const connection of ["gone", "silent"]) await assert.rejects(setUp(t, { flows: [changed({ starts_on: { connection, event: "x" } })] }), { code: "no_connection" });
});

test("an AI client gets no way to start it, but can see its runs", async (t) => {
  const { engine, begin } = await setUp(t);
  const { id } = await begin();
  const mcp = createMcp({ engine, page: "", userOf: () => support });
  const ask = async (method, params) => {
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    const text = await (await mcp.fetch(new Request("http://localhost/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }))).text();
    return JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text).result;
  };
  assert.ok(!(await ask("tools/list", {})).tools.some(({ name }) => name.startsWith("start_")));
  assert.match((await ask("tools/call", { name: "flows_open", arguments: { run: id } })).content[0].text, /Three days to pay/);
});

test("the labels are set on purpose: no tool here does what can't be undone", () => {
  const set = Object.fromEntries(Object.entries(followUp.tools).map(([name, { labels }]) => [name, [labels.readOnlyHint, labels.destructiveHint, labels.idempotentHint, labels.openWorldHint]]));
  assert.deepEqual(set, { "reminder.send": [false, false, false, true], "payments.check_paid": [true, false, true, true], "account.pause": [false, false, true, true] });
});

test("the real program takes a signed event from the script, and its secret stays in its own file", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { FLOWS_SECRET, FLOWS_ENVIRONMENT, FLOWS_PAYMENTS_SECRET, ...rest } = process.env;
  const env = { ...rest, FLOWS_PORT: "0", FLOWS_DATA: folder, FLOWS_LONGEST_WAIT: "1s" };
  const child = spawn(process.execPath, [join(import.meta.dirname, "../src/start.js")], { env, stdio: ["ignore", "pipe", "inherit"] });
  const ended = new Promise((done) => child.on("exit", done));
  try {
    let words = "";
    for await (const part of child.stdout) if (/events\/payments\n/.test((words += part))) break;
    env.FLOWS_PORT = /:(\d+)\/events/.exec(words)[1];
    const script = (more = {}) => spawnSync(process.execPath, [join(import.meta.dirname, "../scripts/fake-payment.js")], { env: { ...env, ...more }, encoding: "utf8" });
    assert.match(script({ FLOWS_PAYMENTS_SECRET: "wrong" }).stderr, /refused: 404/);
    const sent = script();
    assert.equal(sent.status, 0, sent.stderr);
    const file = join(folder, "fake-mail.jsonl");
    await until(() => existsSync(file));
    assert.equal(readFileSync(file, "utf8").split("\n").filter(Boolean).length, 1);
    const held = join(folder, "payments-secret");
    assert.equal(statSync(held).mode & 0o777, 0o600);
    assert.ok(!words.includes(readFileSync(held, "utf8")));
  } finally {
    child.kill("SIGTERM");
    assert.equal(await ended, 0);
  }
});
