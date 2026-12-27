import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sandboxConnections } from "../connections/sandbox.js";
import { createEngine, loadPublished, loadFlow, openStore, publish, readWalks, walkFlow } from "../src/index.js";

const root = join(import.meta.dirname, "..");
const refund = await loadFlow(join(root, "test/fixtures/refund"));
const euro = (cents) => ({ cents, currency: "EUR" });
const input = { order_id: "o-1", amount: euro(9000) };
const connections = { database: { find: () => ({ known: true }) }, payments: { refund: () => ({ refund_id: "r-1" }) } };
const walks = [
  { name: "small", input: { ...input, amount: euro(1000) }, steps: [], ends: "done" },
  { name: "approved", input, steps: [{ action: "change", data: { amount: euro(8000) } }, { action: "later" }, { timeout: true }, { action: "approve" }], ends: "done" },
  { name: "rejected", input, steps: [{ action: "reject", data: { reason: "Too late." } }], ends: "rejected" },
];
const walk = (given, more = {}) => walkFlow({ definition: refund, walks: given, connections, ...more });

test("every example flow has walks that pass", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const name of readdirSync(join(root, "flows"))) {
    const place = join(root, "flows", name);
    const { problems } = await walkFlow({ definition: await loadFlow(place), walks: readWalks(place), connections: sandboxConnections(join(folder, name)) });
    assert.deepEqual(problems, [], name);
  }
});

test("walks pass only when they take every line and time limit", async () => {
  assert.deepEqual(await walk(walks), { passed: true, walks: walks.map(({ name }) => ({ name, problem: null })), problems: [] });
  assert.deepEqual((await walk(walks.slice(0, 2))).problems, ["No walk takes the line from review to rejected (refunds:approve, reject)."]);
  const { passed, problems } = await walk([walks[0], walks[2]]);
  assert.equal(passed, false);
  assert.equal(problems.filter((one) => one.startsWith("No walk takes")).length, 3);
  assert.ok(problems.includes("No walk lets the time of cool_off run out."));
});

test("a walk that goes wrong says where, and its lines don't count", async () => {
  const { problems } = await walk([...walks.slice(0, 2), { ...walks[2], ends: "done" }]);
  assert.match(problems[0], /"rejected": it's in rejected, not done/);
  assert.match(problems[1], /review to rejected/);
  assert.match((await walk([{ ...walks[1], steps: [{ action: "jump" }] }])).problems[0], /step 1 failed: review has no action jump/);
  assert.match((await walk([{ ...walks[1], steps: [{ action: "approve", as: "refunds:request" }] }])).problems[0], /can't do this/);
  assert.match((await walk([{ ...walks[0], steps: [{ timeout: true }] }])).problems[0], /isn't waiting/);
  const broken = { ...connections, payments: { refund: () => Promise.reject(new Error("closed")) } };
  assert.match((await walk(walks, { connections: broken })).problems[0], /needs_person, not done.*closed/);
});

test("a tool can be given answers, but has to be used itself too", async () => {
  const gives = { "orders.find": [{ known: false }] };
  const unknown = { name: "unknown", input, gives, steps: [], ends: "needs_person" };
  assert.equal((await walk([...walks, unknown])).passed, true);
  assert.ok((await walk(walks.map((one) => ({ ...one, gives: { "payments.refund": [{ refund_id: "r-2" }] } })).filter(({ ends }) => ends === "done"))).problems.includes("No walk uses payments.refund itself."));
  assert.match((await walk([...walks, { ...unknown, gives: { "orders.find": [{ known: false }, { known: true }] } }])).problems[0], /nobody asked for all/);
});

test("walks with a mistake in them are refused", async () => {
  const wrong = [{ ...walks[0], ends: "review" }, { ...walks[0], step: [] }, { ...walks[0], steps: [{ actoin: "approve" }] }, { ...walks[0], steps: [{ action: "approve", timeout: true }] }, { ...walks[0], gives: { "orders.fnid": [] } }, { ...walks[0], gives: { "orders.find": {} } }, { input }];
  for (const one of wrong) assert.equal((await walk([...walks.slice(1), one])).problems.length, 1, JSON.stringify(one));
  assert.equal((await walk([walks[0], walks[0]])).problems.length, 1);
  assert.equal((await walk([])).passed, false);
  assert.throws(() => readWalks(root), /no walks\.json/);
});

// A flow's own folder, a place for what's published, and a live database.
function setUp(t) {
  const base = mkdtempSync(join(tmpdir(), "flows-"));
  const folder = join(base, "mine");
  const home = join(base, "live", "published");
  cpSync(join(root, "test/fixtures/refund"), folder, { recursive: true });
  writeFileSync(join(folder, "walks.json"), JSON.stringify(walks));
  const store = openStore({ environment: "live" });
  t.after(() => (store.close(), rmSync(base, { recursive: true })));
  const go = (more) => publish({ folder, home, store, connections, user: { id: "ana" }, acceptLimits: true, ...more });
  const setVersion = (version) => writeFileSync(join(folder, "flow.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(folder, "flow.json"), "utf8")), version }));
  const leftovers = () => (existsSync(home) ? readdirSync(home).filter((name) => name.startsWith(".new-")) : []);
  return { folder, home, store, go, setVersion, leftovers };
}

test("what's published is what was tested, and it can't change after", async (t) => {
  const { folder, home, store, go, setVersion, leftovers } = setUp(t);
  assert.deepEqual(await go(), { flow: "test.refund", version: "1.0.0", already: false });
  assert.deepEqual(await go(), { flow: "test.refund", version: "1.0.0", already: true });
  const [{ published_by, limits }] = store.published();
  assert.deepEqual([published_by, limits], ["ana", [{ from: "look_up", to: "pay_out", rule: "isSmall" }]]);

  appendFileSync(join(folder, "index.js"), "\n// Another line.\n");
  await assert.rejects(go(), { code: "version_taken" });
  setVersion("1.1.0");
  await go();
  const both = await loadPublished({ home, store });
  assert.deepEqual(both.map(({ manifest }) => manifest.version), ["1.0.0", "1.1.0"]);
  const engine = createEngine({ store, flows: both, environment: { name: "live", connections } });
  assert.equal((await engine.start({ flow: "test.refund", version: "1.0.0", input, user: { id: "ana", permissions: ["refunds:request"] } })).state, "review");

  appendFileSync(join(home, "test.refund/1.0.0/index.js"), "\n");
  await assert.rejects(loadPublished({ home, store }), { code: "published_changed" });
  assert.deepEqual(leftovers(), []);
});

test("a flow that was published with the old key on its lines is refused, with what to do", async (t) => {
  const { home, go } = setUp(t);
  await go();
  // The copy as it would have been before: "who" on every line, and "system" for the engine's own.
  const place = join(home, "test.refund/1.0.0");
  const manifest = JSON.parse(readFileSync(join(place, "flow.json"), "utf8"));
  manifest.lines = manifest.lines.map(({ permission, ...line }) => ({ ...line, who: permission ?? "system" }));
  writeFileSync(join(place, "flow.json"), JSON.stringify(manifest));
  const { fingerprint } = await import("../src/publish.js");
  const before = openStore({ environment: "live" });
  t.after(() => before.close());
  before.addPublished({ flow: "test.refund", version: "1.0.0", fingerprint: fingerprint(place), published_by: "ana", limits: [] });
  await assert.rejects(loadPublished({ home, store: before }), (error) => error.code === "published_outdated" && /has "who"\. That key is now "permission"/.test(error.message) && /Set the data folder aside to start fresh, then publish again\./.test(error.message));
});

test("nothing is published when a check fails", async (t) => {
  const { folder, home, store, go, leftovers } = setUp(t);
  await assert.rejects(go({ acceptLimits: false }), (error) => error.code === "limits_not_accepted" && /look_up to pay_out, when isSmall/.test(error.message));
  await assert.rejects(go({ home: join(folder, "published") }), { code: "bad_place" });
  writeFileSync(join(folder, "walks.json"), JSON.stringify(walks.slice(1)));
  await assert.rejects(go(), { code: "walks_failed" });
  rmSync(join(folder, "walks.json"));
  await assert.rejects(go(), { code: "walks_unreadable" });
  writeFileSync(join(folder, "walks.json"), JSON.stringify(walks));
  symlinkSync("/etc/hosts", join(folder, "hosts"));
  await assert.rejects(go(), { code: "odd_file" });
  rmSync(join(folder, "hosts"));
  writeFileSync(join(folder, "more.js"), 'import "node:fs";\nimport { x } from "../outside.js";\n');
  await assert.rejects(go(), { code: "not_whole" });
  assert.deepEqual([store.published(), leftovers()], [[], []]);
});

test("a publish that was cut off can be done again", async (t) => {
  const { home, store, go } = setUp(t);
  cpSync(join(root, "docs"), join(home, "test.refund/1.0.0"), { recursive: true });
  await go();
  assert.equal((await loadPublished({ home, store })).length, 1);
  assert.deepEqual(readdirSync(join(home, "test.refund/1.0.0")).sort(), ["flow.json", "index.js", "walks.json"]);
});

test("a prompt tool goes live only with checked examples and enough right answers", async (t) => {
  const { folder, store, go } = setUp(t);
  const files = (checked, passMark) => {
    const examples = ["high", "low"].map((level) => ({ input: { words: level }, answer: { level }, checked }));
    const tool = `{ description: "Sorts.", labels: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, deterministic: false, model: "ollama/tiny:1b", prompt: "Sort.", examplesOwner: "words:check", passMark: ${passMark}, examples: ${JSON.stringify(examples)}, input: { words: "string" }, output: { level: ["low", "high"] } }`;
    writeFileSync(join(folder, "index.js"), `export const tools = { "words.sort": ${tool} };\n`);
  };
  writeFileSync(
    join(folder, "flow.json"),
    JSON.stringify({ format: "0.1", flow: "test.sort", version: "1.0.0", title: "Sort", description: "Sorts.", input: { words: "string" }, permissions: { "words:sort": "sort words", "words:check": "check the examples" }, starts: ["words:sort"], owner: "words:check", start: "sort", states: { sort: { type: "work", title: "Sort", tool: "words.sort", takes: { words: "input.words" } }, done: { type: "end", title: "Done" } }, lines: [{ from: "sort", to: "done", rule: "always" }] }),
  );
  writeFileSync(join(folder, "walks.json"), JSON.stringify([{ name: "sorted", input: { words: "a" }, gives: { "words.sort": [{ level: "low" }] }, steps: [], ends: "done" }]));
  const alwaysLow = async () => ({ output: { level: "low" } });
  const checked = { by: "kim", permission: "words:check" };
  files(null, 0.5);
  await assert.rejects(go({ ask: () => assert.fail("asked") }), (error) => error.code === "prompts_not_ready" && /2 of 2 examples aren't checked/.test(error.message));
  files(checked, undefined);
  await assert.rejects(go({ ask: alwaysLow }), /no passMark/);
  files(checked, 0.6);
  await assert.rejects(go({ ask: alwaysLow }), (error) => error.code === "score_too_low" && /1 of 2.*60%.*Wrong: 1/.test(error.message));
  assert.deepEqual(store.published(), []);
  files(checked, 0.5);
  assert.equal((await go({ ask: alwaysLow })).already, false);
});
