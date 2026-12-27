import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createEngine, defineFlow, loadFlow, openStore, startClock } from "../src/index.js";

const refund = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
// The same flow with one change to its map, and maybe other rules.
const changed = (change, rules = {}) => {
  const manifest = structuredClone(refund.manifest);
  change(manifest, (from, to) => manifest.lines.find((line) => line.from === from && line.to === to));
  const { always, ...own } = refund.rules;
  return defineFlow(manifest, { tools: refund.tools, views: refund.views, rules: { ...own, ...rules } });
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const HOUR = 3_600_000;
const clerk = { id: "ana", permissions: ["refunds:request"] };
const manager = { id: "ben", permissions: ["refunds:approve"] };
const operator = { id: "kim", permissions: ["refunds:support"] };
const eur = (cents) => ({ cents, currency: "EUR" });

// An engine over made-up connections, with a clock the test moves.
function setUp({ path, find = () => ({ known: true }), pay, environment = {}, flows = [refund], ...more } = {}) {
  const clock = { time: Date.UTC(2026, 11, 16) };
  const now = () => clock.time;
  const paid = [];
  const connections = { database: { find }, payments: { refund: async (input, signal) => (paid.push(input), pay ? pay(input, signal) : { refund_id: `r-${paid.length}` }) } };
  const store = openStore({ path, environment: "sandbox", now });
  const engine = createEngine({ store, flows, now, environment: { name: "sandbox", connections, ...environment }, ...more });
  const start = (cents = 9000, user = clerk) => engine.start({ flow: "test.refund", version: "1.0.0", input: { order_id: "o-1", amount: eur(cents) }, user });
  // Presses as a view does, with its code.
  // The code a person's view holds. Someone with no part in the run has none.
  const codeFor = (run, user) => {
    try {
      return engine.show(run.id, user).code;
    } catch {
      return undefined;
    }
  };
  const act = async (run, action, data, user = manager) => engine.act({ run: run.id, step: run.step, action, data, code: codeFor(run, user), user });
  const tryAgain = async (run, user = operator) => engine.tryAgain({ run: run.id, step: run.step, code: codeFor(run, user), user });
  return { engine, store, clock, paid, start, act, tryAgain };
}

test("a small refund goes through by itself, and the history says what happened", async () => {
  const { engine, paid, start } = setUp();
  const run = await start(1000);
  assert.equal(run.state, "done");
  assert.ok(run.ended_at);
  assert.deepEqual(paid, [{ order_id: "o-1", amount: eur(1000) }]);
  const history = engine.history(run.id);
  assert.deepEqual(history.map(({ kind, from_state, to_state, name }) => [kind, from_state, to_state, name]), [
    ["start", null, null, null],
    ["move", null, "look_up", null],
    ["tool", "look_up", null, "orders.find"],
    ["move", "look_up", "pay_out", "isSmall"],
    ["tool", "pay_out", null, "payments.refund"],
    ["move", "pay_out", "done", "always"],
  ]);
  assert.deepEqual(history[4].input, { order_id: "o-1", amount: eur(1000) });
  assert.deepEqual(history[4].output, { refund_id: "r-1" });
});

test("a larger one waits at a view until the manager approves it", async () => {
  const { engine, paid, start, act } = setUp();
  const run = await start();
  assert.equal(run.state, "review");
  const { view } = engine.show(run.id, manager);
  assert.equal(view.text, "Refund 90.00 EUR for order o-1?");
  assert.equal(view.step, run.step);
  assert.deepEqual(view.actions.map(({ name, final }) => [name, final]), [["approve", true], ["reject", false], ["change", false], ["later", true]]);
  assert.deepEqual(engine.show(run.id, clerk).view.actions.map(({ name }) => name), ["cancel"]);
  assert.equal(paid.length, 0);
  const after = await act(run, "approve");
  assert.equal(after.state, "done");
  assert.equal(paid.length, 1);
  assert.deepEqual(engine.show(run.id, manager).view.actions, []);
  assert.ok(engine.history(run.id).some(({ kind, who, name }) => kind === "action" && who === "ben" && name === "approve"));
});

test("a person's change is what the view shows next and what is paid", async () => {
  const { engine, paid, start, act } = setUp();
  const run = await start();
  const changed = await act(run, "change", { amount: eur(7000) });
  const shown = Object.fromEntries(engine.show(run.id, manager).view.fields.map(({ name, value }) => [name, value]));
  assert.equal(shown.amount.cents, 7000);
  await act(changed, "approve");
  assert.deepEqual(paid, [shown]);
});

test("the server refuses an old view, a wrong permission, an unknown action and wrong data", async () => {
  const { engine, paid, start, act } = setUp();
  await assert.rejects(start(9000, manager), { code: "not_allowed" });
  const run = await start();
  await assert.rejects(act(run, "approve", {}, clerk), { code: "not_allowed" });
  await assert.rejects(act(run, "agree"), { code: "no_action" });
  await assert.rejects(act(run, "constructor"), { code: "no_action" });
  await assert.rejects(act(run, "reject"), { code: "bad_data" });
  await assert.rejects(act(run, "approve", { amount: eur(1) }), { code: "bad_data" });
  await assert.rejects(engine.act({ run: "gone", step: 1, action: "approve", user: manager }), { code: "no_run" });
  assert.equal(engine.run(run.id).step, run.step);
  await act(run, "change", { amount: eur(8000) });
  await assert.rejects(act(run, "approve"), { code: "outdated_view" });
  assert.equal(paid.length, 0);
});

test("what can't be undone needs the view's own code, for this person and this step", async () => {
  const { engine, paid, start, act } = setUp();
  const run = await start();
  const press = (action, code, data) => engine.act({ run: run.id, step: engine.run(run.id).step, action, data, code, user: manager });
  for (const code of [undefined, "", "guess", engine.show(run.id, operator).code]) await assert.rejects(press("approve", code), { code: "needs_view" });
  // "later" leads back to the lookup, and from there to a payment with nobody in between.
  await assert.rejects(press("later"), { code: "needs_view" });
  // An answer passed on as text can make a move that leads to no such thing.
  const old = engine.show(run.id, manager).code;
  const changed = await press("change", undefined, { amount: eur(8000) });
  assert.equal(engine.history(run.id).findLast(({ kind }) => kind === "action").via, "text");
  await assert.rejects(press("approve", old), { code: "needs_view" });
  assert.equal(paid.length, 0);
  await act(changed, "approve");
  assert.equal(engine.history(run.id).findLast(({ kind }) => kind === "action").via, "view");
  assert.equal(paid.length, 1);
});

test("trying a payment again needs the view too", async () => {
  const { engine, start } = setUp({ pay: () => Promise.reject(new Error("closed")) });
  const run = await start(1000);
  const { view, code } = engine.show(run.id, operator);
  assert.equal(view.status, "needs_person");
  assert.match(view.text, /closed/);
  assert.deepEqual(view.actions.map(({ name, final }) => [name, final]), [["try_again", true], ["cancel", false]]);
  await assert.rejects(engine.tryAgain({ run: run.id, step: run.step, user: operator }), { code: "needs_view" });
  assert.equal((await engine.tryAgain({ run: run.id, step: run.step, code, user: operator })).state, "needs_person");
});

test("two presses at once pay once", async () => {
  const { paid, start, act } = setUp({ pay: () => new Promise((done) => setTimeout(done, 5, { refund_id: "r" })) });
  const run = await start();
  const results = await Promise.allSettled([act(run, "approve"), act(run, "approve")]);
  assert.deepEqual(results.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
  assert.equal(paid.length, 1);
});

test("input is checked when a run starts", async () => {
  const { engine } = setUp();
  const start = (input) => engine.start({ flow: "test.refund", version: "1.0.0", input, user: clerk });
  await assert.rejects(start({ order_id: "o-1" }), { code: "bad_data" });
  await assert.rejects(start(undefined), { code: "bad_data" });
  await assert.rejects(engine.start({ flow: "test.refund", version: "9.0.0", input: {}, user: clerk }), { code: "no_flow" });
  assert.equal(engine.runs().length, 0);
});

test("a failed tool is never repeated by itself: the owner decides", async () => {
  let fails = true;
  const { engine, clock, paid, start, act, tryAgain } = setUp({ pay: () => {
    if (fails) throw new Error("the bank is closed.");
    return { refund_id: "r-9" };
  } });
  const stuck = await act(await start(), "approve");
  assert.equal(stuck.state, "needs_person");
  assert.equal(stuck.stuck_at, "pay_out");
  assert.match(stuck.problem, /the bank is closed\. It may have done its work/);
  clock.time += 1000 * HOUR;
  await engine.tick();
  await engine.recover();
  assert.equal(paid.length, 1);
  await assert.rejects(tryAgain(stuck, manager), { code: "not_allowed" });
  fails = false;
  const done = await tryAgain(stuck);
  assert.equal(done.state, "done");
  assert.equal(done.problem, null);
  await assert.rejects(tryAgain(stuck), { code: "outdated_view" });
  assert.equal(paid.length, 2);
});

test("a tool that gives the wrong shape, or takes too long, stops the run", async () => {
  const wrong = setUp({ find: () => ({ known: "yes" }) });
  assert.match((await wrong.start()).problem, /unexpected: "known" must be true or false/);
  const nothing = setUp({ find: () => undefined });
  assert.equal((await nothing.start()).state, "needs_person");
  let aborted = false;
  const slow = setUp({ pay: (_, signal) => new Promise(() => signal.addEventListener("abort", () => (aborted = true))) });
  assert.match((await slow.start(1000)).problem, /longer than 1 seconds/);
  assert.ok(aborted);
});

test("when no line fits, trying again asks a read-only tool again", async () => {
  let known = false;
  const { engine, start, tryAgain } = setUp({ find: () => ({ known }) });
  const run = await start();
  assert.match(run.problem, /No line fits after look_up/);
  known = true; // Someone adds the order.
  const again = await tryAgain(run);
  assert.equal(again.state, "review");
});

test("when no line fits after a tool that changes something, trying again doesn't repeat it", async () => {
  let fits = false;
  const { engine, paid, start, tryAgain } = setUp({ flows: [changed((_, line) => (line("pay_out", "done").rule = "isFine"), { isFine: () => fits })] });
  const run = await start(1000);
  assert.match(run.problem, /No line fits after pay_out/);
  fits = true;
  assert.equal((await tryAgain(run)).state, "done");
  assert.equal(paid.length, 1);
});

test("a tool that fails without a reason still hands its run to a person", async () => {
  for (const reason of [undefined, null, "closed"]) {
    const { start } = setUp({ pay: () => Promise.reject(reason) });
    const run = await start(1000);
    assert.equal(run.state, "needs_person");
    assert.equal(run.working, 0);
    assert.match(run.problem, reason ? /failed: closed/ : /failed: it gave no reason/);
  }
});

test("the clock leaves a run alone that moved on while it was busy", async () => {
  let slow = false;
  const { engine, clock, start, act } = setUp({ find: async () => (slow && (await pause(20)), { known: true }) });
  await act(await start(), "later");
  clock.time += 1;
  const second = await start();
  clock.time += 100 * HOUR;
  slow = true;
  const ticking = engine.tick(); // Busy with the first run's lookup.
  await pause(5);
  await engine.cancel({ run: second.id, step: second.step, user: operator });
  assert.deepEqual(await ticking, []);
  assert.equal(engine.run(second.id).state, "cancelled");
});

test("a view stops working when its time is up, also before the clock has looked", async () => {
  const { engine, clock, paid, start, act } = setUp();
  const run = await start();
  clock.time += 72 * HOUR;
  await assert.rejects(act(run, "approve"), { code: "too_late" });
  assert.equal(paid.length, 0);
  await engine.tick();
  assert.equal(engine.run(run.id).state, "needs_person");
});

test("a rule that fails on a press changes nothing, and the history names it", async () => {
  const bad = () => {
    throw new TypeError("x is undefined");
  };
  const { engine, start, act } = setUp({ flows: [changed((_, line) => (line("review", "pay_out").rule = "bad"), { bad })] });
  const run = await start();
  await assert.rejects(act(run, "approve"), (error) => error.code === "rule_failed" && !error.message.includes("x is undefined"));
  assert.equal(engine.run(run.id).step, run.step);
  assert.match(engine.history(run.id).at(-1).problem, /bad failed on approve: x is undefined/);
});

test("recover says which runs it couldn't continue", async () => {
  const { engine, store, start } = setUp();
  const run = await start();
  // As if the program stopped right before look_up.
  store.change(run.id, run.step, { state: "look_up", wait_until: null });
  const environment = { name: "sandbox", connections: {} };
  assert.deepEqual(await createEngine({ store, environment, flows: [] }).recover(), [run.id]);
  assert.deepEqual(await engine.recover(), []);
  assert.equal(engine.run(run.id).state, "review");
});

test("someone a run doesn't wait for is told who it waits for, in the flow's own words", async () => {
  const { engine, start } = setUp();
  const run = await start();
  const { view } = engine.show(run.id, clerk);
  assert.deepEqual([view.group, view.waits_for, view.waits_for_words], ["started", ["refunds:approve"], ["approve a refund"]]);
  assert.equal(view.text, "Waits for someone who may approve a refund.");
  // The person it waits for sees the view, and the same two lists.
  const theirs = engine.show(run.id, manager).view;
  assert.deepEqual([theirs.group, theirs.waits_for_words, theirs.text], ["for_you", ["approve a refund"], "Refund 90.00 EUR for order o-1?"]);

  // When more than one permission can press, each is said.
  const two = changed((manifest) => {
    manifest.permissions["refunds:reject"] = "say no to a refund";
    manifest.lines.push({ from: "review", to: "rejected", permission: "refunds:reject", action: "reject" });
  });
  const both = setUp({ flows: [two] });
  const shown = both.engine.show((await both.start()).id, clerk).view;
  assert.deepEqual(shown.waits_for, ["refunds:approve", "refunds:reject"]);
  assert.equal(shown.text, "Waits for someone who may approve a refund or say no to a refund.");
});

test("a database from before permissions keeps its users and runs under the new names", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, "flows.sqlite");
  const first = openStore({ path, environment: "sandbox" });
  first.addUser({ id: "root", permissions: ["*"], key: "a-hash" });
  first.close();
  // Put it back as it was before: the old names, and no word of the rename.
  const old = new DatabaseSync(path);
  old.exec(`
    ALTER TABLE users RENAME COLUMN permissions TO roles;
    ALTER TABLE runs RENAME COLUMN handed_permissions TO handed_roles;
    ALTER TABLE candidates RENAME COLUMN decided_permission TO decided_role;
    DELETE FROM migrations WHERE id = '2026-12-27-permissions';
  `);
  old.close();
  const store = openStore({ path, environment: "sandbox" });
  t.after(() => store.close());
  assert.deepEqual(store.user("root").permissions, ["*"]);
  const names = (table) => new DatabaseSync(path, { readOnly: true }).prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map(({ name }) => name);
  assert.ok(names("users").includes("permissions") && !names("users").includes("roles"));
  assert.ok(names("runs").includes("handed_permissions") && !names("runs").includes("handed_roles"));
  assert.ok(names("candidates").includes("decided_permission") && !names("candidates").includes("decided_role"));
});

test("a database from before views keeps its history and its key under the new word", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, "flows.sqlite");
  const first = openStore({ path, environment: "sandbox" });
  const key = first.viewKey;
  first.close();
  // Put it back as it was before: a press was "on a card", and the key had that name.
  const old = new DatabaseSync(path);
  old.exec(`
    ALTER TABLE history RENAME COLUMN via TO via_now;
    ALTER TABLE history ADD COLUMN via TEXT CHECK (via IN ('card', 'text'));
    ALTER TABLE history DROP COLUMN via_now;
    UPDATE settings SET name = 'card_key' WHERE name = 'view_key';
    INSERT INTO runs (id, flow, version, state, step, data, visits, working, started_by, started_at, changed_at) VALUES ('r-1', 'test.refund', '1.0.0', 'review', 2, '{}', '{}', 0, 'ana', 1, 1);
    INSERT INTO history (run, at, kind, who, name, via) VALUES ('r-1', 1, 'action', 'ana', 'approve', 'card'), ('r-1', 2, 'action', 'ana', 'reject', 'text'), ('r-1', 3, 'tool', 'system', 'payments.refund', NULL);
    DELETE FROM migrations WHERE id = '2026-12-27-view';
  `);
  old.close();
  const store = openStore({ path, environment: "sandbox" });
  t.after(() => store.close());
  // The views that were open keep working: their codes are signed with the same key.
  assert.equal(store.viewKey, key);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  assert.deepEqual(db.prepare("SELECT via FROM history ORDER BY id").all().map(({ via }) => via), ["view", "text", null]);
  assert.deepEqual(db.prepare("SELECT name FROM settings WHERE name LIKE '%_key'").all().map(({ name }) => name), ["view_key"]);
  assert.throws(() => db.exec("INSERT INTO history (run, at, kind, who, via) VALUES ('r-1', 4, 'action', 'ana', 'card')"), /CHECK/);
});

test("an engine refuses a database of another environment", () => {
  assert.throws(() => setUp({ environment: { name: "live" } }), { code: "wrong_environment" });
});

test("a negative amount never goes through by itself", async () => {
  const { paid, start } = setUp();
  assert.equal((await start(-900_000)).state, "review");
  assert.equal(paid.length, 0);
});

test("a wait ends on time: by its own line, or with a person", async () => {
  const { engine, clock, start, act, tryAgain } = setUp();
  const first = await start();
  clock.time += 72 * HOUR - 1;
  assert.deepEqual(await engine.tick(), []);
  assert.equal(engine.run(first.id).state, "review");
  clock.time += 1;
  await engine.tick();
  const stuck = engine.run(first.id);
  assert.match(stuck.problem, /Nobody acted on review in time/);
  // It waits for the owner now, so the manager's old view has no part in it any more.
  await assert.rejects(act(first, "approve"), { code: "not_allowed" });
  await assert.rejects(act(first, "approve", undefined, operator), { code: "outdated_view" });
  const back = await tryAgain(stuck);
  assert.equal(back.state, "review");
  assert.equal(back.wait_until, clock.time + 72 * HOUR);

  await act(back, "later");
  assert.equal(engine.run(first.id).state, "cool_off");
  clock.time += 24 * HOUR;
  await engine.tick();
  assert.equal(engine.run(first.id).state, "review");
});

test("a run that goes round too often is handed to a person", async () => {
  const { engine, start, act, tryAgain } = setUp({ mostVisits: 3 });
  let run = await start();
  for (let turn = 0; turn < 3; turn += 1) run = await act(run, "change", { amount: eur(8000) });
  assert.match(run.problem, /entered review more than 3 times/);
  run = await tryAgain(run);
  assert.equal(run.state, "review");
});

test("the person who started a run, or the owner, can cancel it", async () => {
  const { engine, start } = setUp();
  const run = await start();
  const cancel = (user) => engine.cancel({ run: run.id, step: run.step, user });
  await assert.rejects(cancel(manager), { code: "not_allowed" });
  assert.equal((await cancel(clerk)).state, "cancelled");
  await assert.rejects(cancel(operator), { code: "outdated_view" });
});

test("a run survives a restart, and work that was cut off goes to a person", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, "flows.sqlite");

  // A real program, killed while it pays.
  const child = spawnSync(process.execPath, [join(import.meta.dirname, "fixtures/cut-off.js"), path], { encoding: "utf8" });
  assert.equal(child.signal, "SIGKILL", child.stderr);
  const { waiting, cutOff } = JSON.parse(child.stdout);
  assert.equal(statSync(path).mode & 0o777, 0o600);

  const after = setUp({ path });
  const during = after.engine.run(cutOff.id);
  assert.equal(during.working, 1);
  await assert.rejects(after.engine.cancel({ run: during.id, step: during.step, user: operator }), { code: "outdated_view" });
  await after.engine.recover();
  assert.equal(after.paid.length, 0);
  const found = after.engine.run(cutOff.id);
  assert.equal(found.state, "needs_person");
  assert.match(found.problem, /stopped during pay_out/);
  assert.equal((await after.act(waiting, "approve")).state, "done");
  after.store.close();
  assert.throws(() => openStore({ path, environment: "live" }), { code: "wrong_environment" });
});

test("a run needs the version it started with", async () => {
  const { store, start, clock } = setUp();
  const run = await start();
  const next = { ...refund, manifest: { ...refund.manifest, version: "1.1.0" } };
  const environment = { name: "sandbox", connections: { database: {}, payments: {} } };
  const without = createEngine({ store, environment, flows: [next], now: () => clock.time });
  // Who it waits for can't be known without its version, so only the one who started it is told.
  await assert.rejects(without.act({ run: run.id, step: run.step, action: "approve", user: manager }), { code: "not_allowed" });
  await assert.rejects(without.act({ run: run.id, step: run.step, action: "approve", user: clerk }), { code: "version_missing" });
  clock.time += 1000 * HOUR;
  assert.deepEqual(await without.tick(), [run.id]);
  const both = createEngine({ store, environment, flows: [refund, next], now: () => clock.time });
  assert.equal(both.show(run.id, manager).view.state, "review");
  assert.throws(() => createEngine({ store, environment, flows: [refund, refund] }), { code: "version_twice" });
});

test("an environment gives the connections and can shorten every wait", async () => {
  const { clock, start } = setUp({ environment: { longest_wait: "10s" } });
  assert.equal((await start()).wait_until, clock.time + 10_000);
  assert.throws(() => setUp({ environment: { connections: { database: {} } } }), { code: "no_connection" });
  assert.throws(() => setUp({ environment: { longest_wait: "soon" } }), { code: "bad_environment" });
});

test("the clock moves runs by itself until it's stopped", async () => {
  const { engine, clock, start } = setUp();
  const run = await start();
  clock.time += 100 * HOUR;
  const stop = startClock(engine, { every: 2 });
  await new Promise((done) => setTimeout(done, 40));
  stop();
  assert.equal(engine.run(run.id).state, "needs_person");
});
