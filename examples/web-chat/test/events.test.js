// One turn as AG-UI events.

import assert from "node:assert/strict";
import { test } from "node:test";
import { turnEvents } from "../server/events.js";

// IDs that count up, so the events can be compared whole.
const counted = () => {
  let last = 0;
  return () => `id-${++last}`;
};

test("text streams as one message, and ends before the step does", () => {
  const events = turnEvents({ threadId: "t1", newId: counted() });
  const all = [...events.started(), ...events.stepStarted(), ...events.chunk({ message: { content: "Hel" } }), ...events.chunk({ message: { content: "lo" } }), ...events.chunk({ message: { content: "" }, done: true }), ...events.stepFinished(), ...events.finished()];
  assert.deepEqual(all, [
    { type: "RUN_STARTED", threadId: "t1", runId: "id-1" },
    { type: "STEP_STARTED", stepName: "step-1" },
    { type: "TEXT_MESSAGE_START", messageId: "id-2", role: "assistant" },
    { type: "TEXT_MESSAGE_CONTENT", messageId: "id-2", delta: "Hel" },
    { type: "TEXT_MESSAGE_CONTENT", messageId: "id-2", delta: "lo" },
    { type: "TEXT_MESSAGE_END", messageId: "id-2" },
    { type: "STEP_FINISHED", stepName: "step-1" },
    { type: "RUN_FINISHED", threadId: "t1", runId: "id-1" },
  ]);
});

test("a tool call gets its name, its input and its result", () => {
  const events = turnEvents({ threadId: "t1", newId: counted() });
  const call = { id: "c1", name: "flows_runs", input: { group: "for_you" } };
  assert.deepEqual(events.toolCall(call), [
    { type: "TOOL_CALL_START", toolCallId: "c1", toolCallName: "flows_runs" },
    { type: "TOOL_CALL_ARGS", toolCallId: "c1", delta: '{"group":"for_you"}' },
    { type: "TOOL_CALL_END", toolCallId: "c1" },
  ]);
  assert.deepEqual(events.toolResult(call, { content: [{ type: "text", text: "There are no runs." }] }), [{ type: "TOOL_CALL_RESULT", messageId: "id-2", toolCallId: "c1", content: "There are no runs.", role: "tool" }]);
});

test("text that came before a tool call is closed first", () => {
  const events = turnEvents({ threadId: "t1", newId: counted() });
  events.chunk({ message: { content: "One moment." } });
  assert.deepEqual(events.toolCall({ id: "c1", name: "flows_runs", input: {} })[0], { type: "TEXT_MESSAGE_END", messageId: "id-2" });
});

test("a result with a card adds the view, and leaves the code out", () => {
  const events = turnEvents({ threadId: "t1", newId: counted() });
  const view = { run: "r1", step: 1, title: "What should be refunded?" };
  const out = events.toolResult({ id: "c1" }, { content: [{ type: "text", text: "Ask for a refund" }], structuredContent: { view }, _meta: { "mcp-flows/code": "secret-code" } });
  assert.deepEqual(out[1], { type: "CUSTOM", name: "card", value: { id: "r1", view } });
  assert.doesNotMatch(JSON.stringify(out), /secret-code|mcp-flows\/code|_meta/);
});

test("a refusal is marked as an error, and has no card", () => {
  const events = turnEvents({ threadId: "t1", newId: counted() });
  const out = events.toolResult({ id: "c1" }, { isError: true, content: [{ type: "text", text: '"amount" must be money.' }], structuredContent: { refused: "bad_input" } });
  assert.deepEqual(out, [{ type: "TOOL_CALL_RESULT", messageId: "id-2", toolCallId: "c1", content: '"amount" must be money.', role: "tool", metadata: { error: '"amount" must be money.' } }]);
});

test("a turn that fails says so in words", () => {
  const events = turnEvents({ threadId: "t1", newId: counted() });
  assert.deepEqual(events.failed("Ollama didn't answer."), [{ type: "RUN_ERROR", message: "Ollama didn't answer." }]);
});
