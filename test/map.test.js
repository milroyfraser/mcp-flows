import assert from "node:assert/strict";
import { test } from "node:test";
import { defineFlow, limitExceptions, loadFlow, mapProblems, publicPart } from "../src/index.js";
import manifest from "./fixtures/refund/flow.json" with { type: "json" };
import { views, rules, tools } from "./fixtures/refund/index.js";

// The problems after one change to a sound flow.
function problemsAfter(change) {
  const parts = { manifest: structuredClone(manifest), tools: Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, { ...tool, labels: { ...tool.labels } }])), rules: { ...rules, always: () => true }, views: { approval: { ...views.approval, actions: { ...views.approval.actions } } } };
  change(parts, (from, to) => parts.manifest.lines.find((line) => line.from === from && line.to === to));
  return mapProblems(parts);
}
const finds = (pattern, change) => {
  const problems = problemsAfter(change);
  assert.ok(problems.some((problem) => pattern.test(problem)), `${pattern} isn't in: ${JSON.stringify(problems)}`);
};

test("the sound flow has no problems, and loads from its folder", async () => {
  assert.deepEqual(problemsAfter(() => {}), []);
  const loaded = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
  assert.equal(loaded.manifest.flow, "test.refund");
  assert.throws(() => (loaded.manifest.states.done.type = "work"), TypeError);
  await assert.rejects(loadFlow("nowhere"), { code: "flow_unreadable" });
});

test("every state can be reached and can end", () => {
  finds(/Nothing leads to lost/, ({ manifest: m }) => (m.states.lost = { type: "end", title: "Lost" }));
  finds(/Nothing leads on from pay_out/, ({ manifest: m }) => m.lines.pop());
  finds(/cool_off could never end/, ({ manifest: m }) => {
    m.states.circle = { type: "wait", title: "Circle", time_limit: "1d", on_timeout: "cool_off" };
    m.states.cool_off.on_timeout = "circle";
  });
  finds(/needs an end state/, ({ manifest: m }, line) => {
    for (const id of ["done", "rejected"]) delete m.states[id];
    line("pay_out", "done").to = "look_up";
    line("review", "rejected").to = "look_up";
  });
  finds(/nothing can come after "always"/, (_, line) => Object.assign(line("look_up", "pay_out"), { to: "review", rule: "always", limit_exception: false }));
});

test("a wait has a time limit, and every name points to something", () => {
  finds(/review needs a time limit/, ({ manifest: m }) => delete m.states.review.time_limit);
  finds(/review needs a time limit/, ({ manifest: m }) => (m.states.review.time_limit = "soon"));
  finds(/only waits, so it needs on_timeout/, ({ manifest: m }) => delete m.states.cool_off.on_timeout);
  finds(/rule that isn't there: gone/, (_, line) => (line("look_up", "review").rule = "gone"));
  finds(/rule that isn't there: toString/, (_, line) => (line("look_up", "review").rule = "toString"));
  finds(/tool that isn't there/, ({ manifest: m }) => (m.states.pay_out.tool = "gone"));
  // A line may say which steps' results are over. They have to be steps of this flow.
  finds(/forgets must be a list of states/, (_, line) => (line("review", "review").forgets = ["gone"]));
  finds(/forgets must be a list of states/, (_, line) => (line("review", "review").forgets = "look_up"));
  finds(/forgets must be a list of states/, (_, line) => (line("review", "review").forgets = []));
  // A flow file from before views.
  finds(/review: "card" isn't a part of the format\./, ({ manifest: m }) => ((m.states.review.card = m.states.review.view), delete m.states.review.view));
  finds(/view that isn't there/, ({ manifest: m }) => (m.states.review.view = "gone"));
  finds(/needs a text version/, ({ views: v }) => delete v.approval.text);
  finds(/action approve on review leads nowhere/, ({ manifest: m }) => m.lines.splice(2, 1));
  finds(/needs an action its view has/, (_, line) => (line("review", "pay_out").action = "agree"));
  finds(/"tme_limit" isn't a part/, ({ manifest: m }) => (m.states.review.tme_limit = "3d"));
  finds(/built in/, ({ manifest: m }) => (m.states.cancelled = { type: "end", title: "x" }));
  finds(/key or a token/, ({ manifest: m }) => (m.description = `sk_test_${"a".repeat(24)}`));
});

test("what can't be undone needs a person right before it, or a declared limit", () => {
  finds(/pay_out can't be undone, so the line from look_up needs a person/, (_, line) => delete line("look_up", "pay_out").limit_exception);
  finds(/needs a real limit/, ({ manifest: m }, line) => {
    m.lines = m.lines.filter((one) => one !== line("look_up", "review"));
    m.lines.push({ from: "look_up", to: "pay_out", rule: "always", limit_exception: true });
  });
  finds(/can't follow from time running out/, ({ manifest: m }) => (m.states.cool_off.on_timeout = "pay_out"));
  finds(/a run can't start there/, ({ manifest: m }) => (m.start = "pay_out"));
  assert.deepEqual(limitExceptions({ manifest }), [{ from: "look_up", to: "pay_out", rule: "isSmall" }]);
});

test("a person or an event can start it, and the event is named in full", () => {
  // Without a person who starts it, the permission to start it isn't used, so it has to go too.
  const on = (starts_on, starts) => ({ manifest: m }) => {
    Object.assign(m, { starts_on, starts });
    if (!starts?.length) delete m.permissions["refunds:request"];
  };
  const event = { connection: "payments", event: "payment.failed" };
  assert.deepEqual(problemsAfter(on(event)), []);
  assert.deepEqual(problemsAfter(on(event, ["refunds:request"])), []);
  finds(/permissions that can start it, or starts_on/, on(undefined));
  finds(/permissions that can start it/, on(event, []));
  for (const odd of [null, "payments", ["payments"]]) finds(/must name a connection and an event/, on(odd));
  for (const connection of [undefined, 5, "", "a/b", ["payments"]]) finds(/name of a connection/, on({ ...event, connection }));
  for (const name of [undefined, 5, " "]) finds(/name of an event/, on({ ...event, event: name }));
  finds(/starts_on: "secret" isn't a part/, on({ ...event, secret: "x" }));
});

test("every permission is named like a scope, is said in plain words, and is used", () => {
  const describe = (name, words) => ({ manifest: m }) => (m.permissions[name] = words);
  // One that a line, the start, the owner or a tool's examples name, without its words.
  finds(/^The permission "refunds:approve" needs a line in permissions that says what it lets someone do\.$/, ({ manifest: m }) => delete m.permissions["refunds:approve"]);
  finds(/^The permission "refunds:request" needs a line in permissions/, ({ manifest: m }) => delete m.permissions["refunds:request"]);
  finds(/^The permission "refunds:support" needs a line in permissions/, ({ manifest: m }) => delete m.permissions["refunds:support"]);
  finds(/^The permission "refunds:check" needs a line in permissions/, ({ tools: t }) => {
    const { run, connections, ...rest } = t["orders.find"];
    t["orders.find"] = { ...rest, deterministic: false, prompt: "Is it known?", examplesOwner: "refunds:check", examples: [{}], model: "ollama/llama3.2" };
  });
  for (const words of ["", " ", 5, null]) finds(/"refunds:approve" needs a line in permissions/, describe("refunds:approve", words));
  // One that has its words, and that nothing uses.
  finds(/^The permission "refunds:audit" is in permissions, but nothing in the flow uses it\.$/, describe("refunds:audit", "look at every refund"));
  // A name is a thing, a colon and what may be done with it, in small letters.
  for (const name of ["manager", "Refunds:approve", "refunds:", ":approve", "refunds approve", "9refunds:approve", `refunds:${"a".repeat(60)}`]) {
    finds(/can't be a permission\. A permission is in small letters, with a colon, such as refunds:approve\./, (parts, line) => {
      parts.manifest.permissions[name] = "approve a refund";
      for (const action of ["pay_out", "rejected", "review", "cool_off"]) line("review", action).permission = name;
      delete parts.manifest.permissions["refunds:approve"];
    });
  }
  assert.deepEqual(problemsAfter((parts, line) => {
    parts.manifest.permissions = { "refunds:request": "ask", "billing.refunds:approve-large_ones": "approve", "refunds:support": "help" };
    for (const action of ["pay_out", "rejected", "review", "cool_off"]) line("review", action).permission = "billing.refunds:approve-large_ones";
  }), []);
  // The server's own lines aren't a permission, and the file has to have the list.
  finds(/"system" can't be a permission/, describe("system", "do the server's work"));
  for (const odd of [undefined, null, [], "refunds:approve"]) finds(/^The flow needs permissions: what each permission lets someone do/, ({ manifest: m }) => (m.permissions = odd));
});

test("every label is set on purpose", () => {
  finds(/must set destructiveHint/, ({ tools: t }) => delete t["payments.refund"].labels.destructiveHint);
  finds(/both read-only and destructive/, ({ tools: t }) => (t["payments.refund"].labels.readOnlyHint = true));
});

test("a prompt tool only reads, has checked examples with an owner, and keeps local data local", () => {
  const prompt = (more) => ({ tools: t }) => {
    const { run, connections, ...rest } = t["orders.find"];
    t["orders.find"] = { ...rest, deterministic: false, prompt: "Is it known?", examplesOwner: "refunds:support", examples: [{}], model: "ollama/llama3.2", ...more };
  };
  assert.deepEqual(problemsAfter(prompt({})), []);
  finds(/must be a local one/, prompt({ model: "some/frontier-model" }));
  finds(/must be a local one/, prompt({ model: "ollama/big:cloud" }));
  assert.deepEqual(problemsAfter(prompt({ model: "some/frontier-model", data: "anywhere" })), []);
  finds(/needs an owner/, prompt({ examplesOwner: undefined }));
  finds(/needs checked examples/, prompt({ examples: [] }));
  finds(/can't use a connection/, prompt({ connections: ["database"] }));
  finds(/can't have a run function/, prompt({ run() {} }));
  // Its answer is a fixed set, true or false, or a number, so it can be scored.
  assert.deepEqual(problemsAfter(prompt({ output: { known: "boolean", sort: ["new", "old"], count: "integer?" } })), []);
  for (const type of ["string", "text", "text?", "url", "money"]) finds(/must be a fixed set, true or false, or a number/, prompt({ output: { known: "boolean", more: type } }));
  finds(/must be a fixed set/, prompt({ output: {} }));
  assert.deepEqual(problemsAfter(prompt({ passMark: 1 })), []);
  for (const passMark of [0, 1.1, "0.9", null]) finds(/passMark is the part/, prompt({ passMark }));
});

test("each field a tool or view gets comes from a real place, in its type", () => {
  finds(/doesn't say where "order_id"/, ({ manifest: m }) => delete m.states.look_up.takes.order_id);
  finds(/which isn't there/, ({ manifest: m }) => (m.states.look_up.takes.order_id = "input.gone"));
  finds(/another type/, ({ manifest: m }) => (m.states.look_up.takes.order_id = "input.amount"));
  finds(/nothing there asks for/, ({ manifest: m }) => (m.states.look_up.takes.note = "input.note"));
});

test("a required field always has a value by the time it's needed", () => {
  finds(/look_up needs "order_id", but a run can get there without it/, ({ manifest: m }) => (m.input.order_id = "string?"));
  // Only "change" gives an amount, and a run can be approved without it.
  finds(/pay_out needs "amount"/, ({ manifest: m }) => (m.states.pay_out.takes.amount = "review.amount"));
  // Reached only by an action that gives the field, so it's always there.
  const told = (shape) => ({ manifest: m, tools: t, views: v }, line) => {
    v.approval.actions.reject = shape;
    t["customer.tell"] = { ...t["orders.find"], connections: [], input: { reason: "text" } };
    m.states.tell = { type: "work", title: "Tell the customer", tool: "customer.tell", takes: { reason: "review.reason" } };
    line("review", "rejected").to = "tell";
    m.lines.push({ from: "tell", to: "rejected", rule: "always" });
  };
  assert.deepEqual(problemsAfter(told({ reason: "text" })), []);
  finds(/tell needs "reason"/, told({ reason: "text?" }));
  // A line that forgets the step takes the value away again, so "tell" can be reached without it.
  finds(/tell needs "reason", but a run can get there without it/, (parts, line) => (told({ reason: "text" })(parts, line), (line("review", "tell").forgets = ["review"])));
  // Forgotten on the way back to the step, the value is there again once the run has passed it.
  assert.deepEqual(problemsAfter((parts, line) => (told({ reason: "text" })(parts, line), (line("review", "review").forgets = ["review"]))), []);
});

test("a person's line names its permission, and a line with no action is the engine's own", () => {
  // A person's line has an action, so it says which permission may take it.
  finds(/^The line from review to rejected has an action, so it must name the permission it needs\.$/, (_, line) => delete line("review", "rejected").permission);
  finds(/^The line from review to rejected has an action, so it must name the permission it needs\.$/, (_, line) => (line("review", "rejected").permission = 5));
  // The engine's own line has no action, so nobody's permission belongs on it.
  finds(/^The line from look_up to review has a permission, so it needs an action\. A line with no action is the engine's own\.$/, (_, line) => (line("look_up", "review").permission = "refunds:approve"));
  finds(/^The line from review to rejected has a permission, so it needs an action\./, (_, line) => delete line("review", "rejected").action);
  // An action on a line makes it a person's, and a person can't move a run from a tool's step.
  finds(/a person can only move a run from a state with a view/, (_, line) => (line("look_up", "review").action = "approve"));
  // A flow file from before: the key was "who", with "system" for the engine's own lines.
  const old = /^The line from (\w+) to (\w+) has "who"\. That key is now "permission" on a person's line, and the engine's own line leaves it out\.$/;
  finds(old, (_, line) => (line("look_up", "review").who = "system"));
  finds(old, (_, line) => {
    const one = line("review", "rejected");
    one.who = one.permission;
    delete one.permission;
  });
  // It is said once for such a line, and not also as an unknown key.
  const problems = problemsAfter((_, line) => (line("look_up", "review").who = "system"));
  assert.deepEqual(problems.filter((problem) => problem.includes("who")).length, 1);
  assert.ok(!problems.some((problem) => problem.includes("isn't a part of the format")));
  // The permission of a line is one the flow declares.
  finds(/^The permission "refunds:other" needs a line in permissions/, (_, line) => (line("review", "rejected").permission = "refunds:other"));
});

test("a broken flow is refused with every problem, and odd files don't crash the check", () => {
  assert.throws(() => defineFlow({ ...manifest, title: "", owner: "" }, { tools, rules, views }), (error) => error.problems.length === 3);
  assert.throws(() => defineFlow(manifest, { tools, views, rules: { ...rules, always: () => false } }), /built in/);
  for (const odd of [null, [], {}, { states: [], lines: {} }, { states: { a: null }, lines: [null] }, { states: { a: null }, lines: [{}] }]) assert.throws(() => defineFlow(odd), { code: "flow_has_problems" });
});

test("the public part shows the map and the views, and nothing about how the work is done", () => {
  const shown = publicPart({ manifest, views });
  assert.deepEqual(shown.states.review.view.actions.reject, { reason: "text" });
  assert.equal(shown.lines.length, manifest.lines.length);
  // A person's line has its permission and its action. The engine's own line has neither.
  for (const line of shown.lines) assert.deepEqual(Object.keys(line), manifest.lines.find(({ from, to, action }) => from === line.from && to === line.to && action === line.action).action ? ["from", "to", "permission", "action"] : ["from", "to"]);
  // A line names a permission, and the words for it come along.
  assert.equal(shown.permissions[shown.lines.find(({ action }) => action === "approve").permission], "approve a refund");
  const text = JSON.stringify(shown);
  for (const hidden of ["payments.refund", "orders.find", "isSmall", "takes", "limit_exception"]) assert.ok(!text.includes(hidden), hidden);
});
