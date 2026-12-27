// A whole turn against the real engine, with a model that only says what the test tells it to.
// No Ollama and no network: the flow's own model step is played by test/tools/pretend-ollama.js.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { pretendOllama } from "../../../test/tools/pretend-ollama.js";
import { createChat } from "../server/chat.js";
import { createFlows } from "../server/flows.js";

const CODE = "mcp-flows/code";
let pretend;
let flows;
// Each test gets its own engine: a person can't have two open refund requests for one order.
beforeEach(async () => {
  pretend = await pretendOllama({ answer: () => ({ kind: "damaged" }) });
  flows = await createFlows({ ollama: pretend.address, onProblem: () => {} });
});
afterEach(() => (flows.close(), pretend.close()));

// A model that gives one scripted answer for each step. A step may be a function of the messages so far.
const scripted = (steps) => {
  const left = [...steps];
  return async function* model(messages) {
    const step = left.shift() ?? { content: "Done." };
    yield { message: { role: "assistant", ...(typeof step === "function" ? step(messages) : step) } };
    yield { message: { role: "assistant", content: "" }, done: true };
  };
};
const calls = (...made) => ({ content: "", tool_calls: made.map(([name, input]) => ({ function: { name, arguments: input } })) });
const all = async (events) => {
  const list = [];
  for await (const event of events) list.push(event);
  return list;
};
const viewsOf = (events) => events.filter(({ type, name }) => type === "CUSTOM" && name === "view").map(({ value }) => value.view);
// The run and the step, read from the words of the last tool result, as a model would.
const placeOf = (messages) => {
  const [, run, step] = /Run (\S+), step (\d+)\./.exec(messages.findLast(({ role }) => role === "tool").content);
  return { run, step: Number(step) };
};
const REFUND = { order_id: "1004", amount: { cents: 12900, currency: "EUR" }, reason: "The lamp arrived broken." };

test("the model starts a flow with the values the person gave, and the chat gets one view", async () => {
  const model = scripted([calls(["start_refund_request", { propose: { send: REFUND } }]), { content: "Check the view." }]);
  const chat = createChat({ flows, model });
  const events = await all(chat.turn({ threadId: null, text: "Refund order 1004: 129 euro. The lamp arrived broken." }));

  assert.equal(events[0].type, "RUN_STARTED");
  assert.equal(events.at(-1).type, "RUN_FINISHED");
  assert.deepEqual(events.filter(({ type }) => type === "TOOL_CALL_START").map(({ toolCallName }) => toolCallName), ["start_refund_request"]);
  const views = viewsOf(events);
  assert.equal(views.length, 1);
  assert.equal(views[0].draft.action, "send");
  assert.deepEqual(views[0].draft.fields.map(({ name, value }) => [name, value]), Object.entries(REFUND));
  assert.equal(events.filter(({ type }) => type === "TEXT_MESSAGE_CONTENT").map(({ delta }) => delta).join(""), "Check the view.");
});

test("values that come in a later message are proposed on the run, and the chat gets the view again", async () => {
  const model = scripted([calls(["start_refund_request", {}]), (messages) => calls(["flows_propose", { ...placeOf(messages), action: "send", data: REFUND }]), { content: "Check the view." }]);
  const chat = createChat({ flows, model });
  const events = await all(chat.turn({ threadId: null, text: "I want a refund." }));
  assert.deepEqual(events.filter(({ type }) => type === "TOOL_CALL_START").map(({ toolCallName }) => toolCallName), ["start_refund_request", "flows_propose"]);
  const views = viewsOf(events);
  assert.equal(views.length, 2);
  assert.equal(views[0].run, views[1].run);
  assert.equal(views[1].draft.action, "send");
  assert.deepEqual(views[1].draft.fields.map(({ name, value }) => [name, value]), Object.entries(REFUND));
});

test("the code reaches the view's frame, and neither the chat nor the model", async () => {
  const model = scripted([calls(["start_refund_request", {}]), { content: "Which order?" }]);
  const chat = createChat({ flows, model });
  const events = await all(chat.turn({ threadId: null, text: "I need a refund." }));
  const threadId = events[0].threadId;
  const [{ run }] = viewsOf(events);

  const opened = await chat.fromView({ threadId, name: "flows_open", input: { run } });
  const code = opened._meta[CODE];
  assert.equal(typeof code, "string");
  assert.ok(code.length > 10);
  assert.ok(!JSON.stringify(events).includes(code), "not in the events of the chat");
  assert.ok(!JSON.stringify(events).includes(CODE));
  assert.ok(!JSON.stringify(chat.threads.get(threadId)).includes(code), "not in what the model reads");
});

test("a press from the view moves the run, and the model hears of it in words", async () => {
  const model = scripted([calls(["start_refund_request", {}]), (messages) => calls(["flows_propose", { ...placeOf(messages), action: "send", data: REFUND }]), { content: "Check the view." }, { content: "It waits for a manager." }]);
  const chat = createChat({ flows, model });
  const events = await all(chat.turn({ threadId: null, text: "Refund order 1004." }));
  const threadId = events[0].threadId;
  const { run, step } = viewsOf(events).at(-1);

  const { _meta } = await chat.fromView({ threadId, name: "flows_open", input: { run } });
  const pressed = await chat.fromView({ threadId, name: "flows_press", input: { run, step, action: "send", data: REFUND, code: _meta[CODE] } });
  assert.equal(pressed.structuredContent.view.title, "Approve this refund?");
  assert.ok(pressed.structuredContent.view.step > step);

  await all(chat.turn({ threadId, text: "What now?" }));
  const said = chat.threads.get(threadId).messages.findLast(({ role }) => role === "user").content;
  assert.match(said, /The person pressed a button on the view\. Now: Ask for a refund: Approve this refund\?/);
  assert.match(said, /What now\?$/);
  assert.ok(!JSON.stringify(chat.threads.get(threadId)).includes(_meta[CODE]));
  assert.ok(!JSON.stringify(chat.threads.get(threadId)).includes(pressed._meta[CODE]));
});

test("a press without the view's code is refused for a choice that can't be undone", async () => {
  const model = scripted([calls(["start_refund_request", {}]), (messages) => calls(["flows_propose", { ...placeOf(messages), action: "send", data: REFUND }]), (messages) => calls(["flows_answer", { ...placeOf(messages), action: "send", data: REFUND }]), { content: "Please press it yourself." }]);
  const chat = createChat({ flows, model });
  const events = await all(chat.turn({ threadId: null, text: "Refund order 1004, and send it for me." }));
  const answer = events.filter(({ type }) => type === "TOOL_CALL_RESULT").at(-1);
  assert.match(answer.content, /needs a press on the view itself/);
  assert.ok(answer.metadata.error);
  assert.equal(viewsOf(events).at(-1).title, "What should be refunded?");
});

test("the model can't press, even if it names the tool", async () => {
  const model = scripted([calls(["flows_press", { run: "r1", step: 1, action: "send", code: "guess" }]), { content: "I can't." }]);
  const chat = createChat({ flows, model });
  const events = await all(chat.turn({ threadId: null, text: "Press it for me." }));
  const result = events.find(({ type }) => type === "TOOL_CALL_RESULT");
  assert.equal(result.content, "There's no such tool.");
  assert.ok(result.metadata.error);
});

test("the model is offered the flows tools, and not the press", async () => {
  let offered;
  const chat = createChat({ flows, model: async function* (messages, tools) { offered = tools.map((one) => one.function.name); yield { message: { content: "Hello." } }; } });
  await all(chat.turn({ threadId: null, text: "Hello" }));
  assert.ok(offered.includes("start_refund_request"));
  assert.ok(offered.includes("flows_propose"));
  assert.ok(!offered.includes("flows_press"));
  assert.ok(offered.every((name) => name.startsWith("start_") || ["flows_runs", "flows_open", "flows_propose", "flows_answer"].includes(name)));
});

test("a view may only look and press", async () => {
  const chat = createChat({ flows, model: scripted([]) });
  const refused = await chat.fromView({ threadId: "none", name: "flows_propose", input: {} });
  assert.equal(refused.isError, true);
  assert.equal(refused.structuredContent.refused, "not_for_views");
});

test("a thread keeps what was said, and a new page gets a new thread", async () => {
  const chat = createChat({ flows, model: scripted([{ content: "Hello." }, { content: "Yes." }, { content: "Hello again." }]) });
  const first = await all(chat.turn({ threadId: null, text: "Hello" }));
  const second = await all(chat.turn({ threadId: first[0].threadId, text: "Are you there?" }));
  assert.equal(second[0].threadId, first[0].threadId);
  assert.deepEqual(chat.threads.get(first[0].threadId).messages.map(({ role }) => role), ["system", "user", "assistant", "user", "assistant"]);
  const other = await all(chat.turn({ threadId: "not-a-thread", text: "Hello" }));
  assert.notEqual(other[0].threadId, first[0].threadId);
});

test("a model that can't be reached is said in the chat, in words", async () => {
  const chat = createChat({ flows, model: async function* () { throw Object.assign(new Error("x"), { problem: "Ollama didn't answer at http://127.0.0.1:1. Is it running?" }); } });
  const events = await all(chat.turn({ threadId: null, text: "Hello" }));
  assert.deepEqual(events.at(-1), { type: "RUN_ERROR", message: "Ollama didn't answer at http://127.0.0.1:1. Is it running?" });
});

test("a tool call with no name is answered, and the thread stays in order", async () => {
  const model = scripted([{ content: "", tool_calls: [{ function: { arguments: {} } }, {}] }, { content: "Sorry." }, { content: "Hello." }]);
  const chat = createChat({ flows, model });
  const events = await all(chat.turn({ threadId: null, text: "Hello" }));
  assert.equal(events.at(-1).type, "RUN_FINISHED");
  assert.deepEqual(events.filter(({ type }) => type === "TOOL_CALL_RESULT").map(({ content }) => content), ["There's no such tool.", "There's no such tool."]);
  const { messages } = chat.threads.get(events[0].threadId);
  assert.deepEqual(messages.map(({ role }) => role), ["system", "user", "assistant", "tool", "tool", "assistant"]);
  // The next turn works.
  const next = await all(chat.turn({ threadId: events[0].threadId, text: "Still there?" }));
  assert.equal(next.at(-1).type, "RUN_FINISHED");
});

test("a turn that fails before any answer is taken back, with its notes", async () => {
  let down = false;
  const steps = scripted([calls(["start_refund_request", {}]), (messages) => calls(["flows_propose", { ...placeOf(messages), action: "send", data: REFUND }]), { content: "Check the view." }, { content: "It waits for a manager." }]);
  const model = async function* (...given) {
    if (down) throw Object.assign(new Error("down"), { problem: "Ollama didn't answer." });
    yield* steps(...given);
  };
  const chat = createChat({ flows, model });
  const events = await all(chat.turn({ threadId: null, text: "Refund order 1004." }));
  const threadId = events[0].threadId;
  const { run, step } = viewsOf(events).at(-1);
  const { _meta } = await chat.fromView({ threadId, name: "flows_open", input: { run } });
  await chat.fromView({ threadId, name: "flows_press", input: { run, step, action: "send", data: REFUND, code: _meta[CODE] } });
  const thread = chat.threads.get(threadId);
  const before = thread.messages.length;

  down = true;
  const failed = await all(chat.turn({ threadId, text: "What now?" }));
  assert.equal(failed.at(-1).type, "RUN_ERROR");
  assert.equal(thread.messages.length, before, "the person's words aren't kept twice");
  assert.equal(thread.notes.length, 1, "the note of the press waits");

  down = false;
  await all(chat.turn({ threadId, text: "What now?" }));
  const roles = thread.messages.map(({ role }) => role);
  assert.ok(roles.every((role, index) => role !== "user" || roles[index - 1] !== "user"), "no two messages of the person in a row");
  assert.match(thread.messages.findLast(({ role }) => role === "user").content, /The person pressed a button on the view\. Now: .*Approve this refund\?/s);
  assert.equal(thread.notes.length, 0);
});

test("a model that never stops calling tools is stopped, and the person is told", async () => {
  const chat = createChat({ flows, model: scripted(Array.from({ length: 20 }, () => calls(["flows_runs", {}]))) });
  const events = await all(chat.turn({ threadId: null, text: "List my runs for ever." }));
  assert.equal(events.filter(({ type }) => type === "TOOL_CALL_START").length, 8);
  assert.equal(events.filter(({ type }) => type === "TEXT_MESSAGE_CONTENT").map(({ delta }) => delta).join(""), "I stopped after 8 steps and didn't finish. Say what I should do next.");
  assert.equal(events.at(-1).type, "RUN_FINISHED");
  assert.equal(chat.threads.get(events[0].threadId).messages.at(-1).role, "assistant");
});

test("after Stop, the tool calls that are left don't run", async () => {
  const stop = new AbortController();
  const model = scripted([calls(["start_refund_request", {}], ["start_refund_request", {}], ["start_refund_request", {}]), { content: "Never said." }]);
  const chat = createChat({ flows, model });
  const events = [];
  for await (const event of chat.turn({ threadId: null, text: "Three refunds.", signal: stop.signal })) {
    events.push(event);
    // The person presses Stop when the first view shows.
    if (event.type === "CUSTOM") stop.abort();
  }
  assert.equal(viewsOf(events).length, 1, "one flow was started, not three");
  assert.equal(events.filter(({ type }) => type === "TOOL_CALL_START").length, 1);
  const { messages } = chat.threads.get(events[0].threadId);
  assert.deepEqual(messages.map(({ role }) => role), ["system", "user", "assistant", "tool", "tool", "tool"]);
  assert.deepEqual(messages.slice(-2).map(({ content }) => content), ["The person stopped this before it ran.", "The person stopped this before it ran."]);
  const waiting = await flows.call("flows_runs", { group: "for_you" });
  assert.ok(waiting.content[0].text.includes(viewsOf(events)[0].run));
});
