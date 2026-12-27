import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleProblems, liveProblems, loadFlow, scoreTool } from "../src/index.js";
import { pretendOllama } from "./tools/pretend-ollama.js";

const tool = { model: "ollama/tiny:1b", prompt: "Is it urgent?", examplesOwner: "refunds:support", time_limit: "1s", input: { message: "text" }, output: { level: ["low", "high"] } };
const example = (message, level, more = {}) => ({ input: { message }, answer: { level }, checked: null, ...more });
const checked = { by: "kim", permission: "refunds:support" };

test("each example is the same or it isn't, and the wrong ones are listed", async (t) => {
  const given = { a: { level: "high" }, b: { level: "high" }, c: "{", d: { level: "urgent" }, e: undefined };
  const { address, close } = await pretendOllama({ answer: ({ message }) => given[message] });
  t.after(close);
  const examples = [example("a", "high"), example("b", "low", { hidden: true }), example("c", "low"), example("d", "low"), example("e", "low")];
  const { model, right, total, wrong } = await scoreTool("message.sort", { ...tool, examples }, { address });
  assert.deepEqual([model, right, total], ["ollama/tiny:1b", 1, 5]);
  assert.deepEqual(wrong[0], { example: 2, input: { message: "b" }, answer: { level: "low" }, given: { level: "high" }, problem: null, hidden: true });
  assert.deepEqual(wrong.map(({ example: index }) => index), [2, 3, 4, 5]);
  for (const [index, pattern] of [/complete JSON/, /must be one of/, /longer than 1 seconds/].entries()) assert.match(wrong[index + 1].problem, pattern);
});

test("a model that can't be asked gets no score", async (t) => {
  const { address, close } = await pretendOllama({ about: null });
  t.after(close);
  await assert.rejects(scoreTool("message.sort", { ...tool, examples: [example("a", "high")] }, { address }), { code: "model_missing" });
});

test("a broken example is found before the model is asked", async () => {
  const examples = [example("a", "urgent"), { ...example("a", "low"), cheked: null }, example("a", "low", { hidden: "yes" }), { answer: { level: "low" } }];
  assert.equal(exampleProblems("message.sort", { ...tool, examples }).length, 4);
  await assert.rejects(scoreTool("message.sort", { ...tool, examples }, { ask: () => assert.fail("asked") }), { code: "bad_examples" });
});

test("a set is fit for real use when the owner's permission checked all of it", () => {
  const problems = (...examples) => liveProblems("message.sort", { ...tool, passMark: 0.9, examples });
  assert.match(liveProblems("message.sort", { ...tool, examples: [example("a", "high", { checked })] }).join(), /no passMark/);
  assert.deepEqual(problems(example("a", "high", { checked }), example("b", "low", { checked, hidden: true })), []);
  assert.match(problems(example("a", "high", { checked }), example("b", "low")).join(), /1 of 2 examples aren't checked/);
  assert.match(problems(example("a", "high", { checked: { by: "ben", permission: "refunds:approve" } })).join(), /without the permission refunds:support/);
  assert.match(problems(example("a", "high", { checked: true })).join(), /aren't checked/);
  assert.match(problems(example("a", "urgent", { checked })).join(), /must be one of/);
  assert.match(problems().join(), /no examples/);
});

test("the examples of the refund request are sound, cover every answer and are partly hidden", async () => {
  const { tools } = await loadFlow(`${import.meta.dirname}/../flows/refund-request`);
  const sort = tools["reason.sort"];
  assert.deepEqual(exampleProblems("reason.sort", sort), []);
  assert.deepEqual(new Set(sort.examples.map(({ answer }) => answer.kind)), new Set(sort.output.kind));
  assert.equal(new Set(sort.examples.map(({ input }) => input.reason)).size, sort.examples.length);
  assert.ok(sort.examples.some(({ hidden }) => hidden) && sort.examples.some(({ hidden }) => !hidden));
});
