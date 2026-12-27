import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fakeCrm } from "../connections/fake-crm.js";
import { signedHeaders } from "../connections/signed-events.js";
import { createEngine, exampleProblems, loadFlow, openStore } from "../src/index.js";

const newLead = await loadFlow(`${import.meta.dirname}/../flows/new-lead`);
const sort = newLead.tools["lead.sort"];
const secret = "made-up-secret";

function setUp(t, ask) {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const crm = fakeCrm({ file: join(folder, "crm.jsonl"), secret });
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: [newLead], environment: { name: "sandbox", connections: { crm } }, ask });
  const arrive = async (lead, id = "event-1") => {
    const body = Buffer.from(JSON.stringify({ id, type: "lead.created", data: { lead } }));
    const run = await engine.receive({ connection: "crm", headers: signedHeaders({ secret, body }), body });
    return run && engine.goOn(run);
  };
  const kept = () => crm.log().map(({ at, task, ...one }) => one);
  return { engine, crm, arrive, kept };
}

test("a hot lead is sorted and gives sales one task, with nobody asked", async (t) => {
  const asked = [];
  const { engine, arrive, kept } = setUp(t, async ({ tool, input }) => (asked.push([tool.model, input]), { output: { kind: "hot" }, cost: 0 }));
  const run = await arrive("lead-1");
  assert.equal(run.state, "with_sales");
  assert.equal(run.started_by, "event:crm");
  assert.equal(await arrive("lead-1"), null);
  assert.deepEqual(kept(), [{ lead: "lead-1", kind: "hot" }, { lead: "lead-1", title: "Call Example Bakery today" }]);
  assert.equal(asked.length, 1);
  assert.deepEqual([asked[0][0], Object.keys(asked[0][1])], [sort.model, ["company", "people", "message"]]);
  assert.equal(engine.history(run.id).find(({ name }) => name === "lead.sort").model, sort.model);
});

test("other leads are only sorted", async (t) => {
  for (const kind of ["normal", "no fit"]) {
    const { arrive, kept } = setUp(t, async () => ({ output: { kind } }));
    assert.equal((await arrive("lead-2")).state, "sorted");
    assert.deepEqual(kept(), [{ lead: "lead-2", kind }]);
  }
});

test("an unknown lead, or an answer outside the set, changes nothing and goes to a person", async (t) => {
  const { arrive, crm, kept } = setUp(t, async () => ({ output: { kind: "very hot" } }));
  assert.match((await arrive("lead-1")).problem, /must be one of/);
  assert.match((await arrive("lead-9", "event-2")).problem, /no lead lead-9/);
  assert.deepEqual(kept(), []);
  // Leads and customers are in one list, and don't get mixed up.
  crm.addLead("lead-9", { company: "Example", message: "Hi" });
  crm.saveCustomer({ email: "ana@example.com" });
  assert.equal(crm.customers().length, 1);
});

test("its examples are sound, cover every answer and are partly hidden", () => {
  assert.deepEqual(exampleProblems("lead.sort", sort), []);
  assert.deepEqual(new Set(sort.examples.map(({ answer }) => answer.kind)), new Set(sort.output.kind));
  assert.ok(sort.examples.some(({ hidden }) => hidden) && sort.examples.some(({ hidden }) => !hidden));
  assert.ok(sort.examples.every(({ checked }) => checked === null || checked.permission === "leads:handle"));
});
