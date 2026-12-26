// One turn of the chat as AG-UI events, the events Converse reads.
//
// The model answers in steps. A step is some text, then maybe tool calls. Each call gets its
// result, and a result with a card adds a `card` event, which Converse keeps as a `data-card`
// part of the message. `newId` makes the IDs, so a test can give its own.

import { randomUUID } from "node:crypto";
import { viewOf, wordsOf } from "./tools.js";

export function turnEvents({ threadId, newId = randomUUID }) {
  const runId = newId();
  let steps = 0;
  let text = null;

  const endText = () => {
    const events = text ? [{ type: "TEXT_MESSAGE_END", messageId: text }] : [];
    text = null;
    return events;
  };

  return {
    started: () => [{ type: "RUN_STARTED", threadId, runId }],
    stepStarted: () => [{ type: "STEP_STARTED", stepName: `step-${++steps}` }],

    // One piece of Ollama's answer, as it streams.
    chunk({ message = {} }) {
      const events = [];
      if (message.content) {
        if (!text) events.push({ type: "TEXT_MESSAGE_START", messageId: (text = newId()), role: "assistant" });
        events.push({ type: "TEXT_MESSAGE_CONTENT", messageId: text, delta: message.content });
      }
      return events;
    },

    // A tool call of the model. `call.id` is ours: not every model gives one.
    toolCall({ id, name, input }) {
      return [...endText(), { type: "TOOL_CALL_START", toolCallId: id, toolCallName: name }, { type: "TOOL_CALL_ARGS", toolCallId: id, delta: JSON.stringify(input ?? {}) }, { type: "TOOL_CALL_END", toolCallId: id }];
    },

    // Its result: the words for the transcript, and the view for the card. The code in `_meta`
    // is left out here, so it can't reach the chat's messages.
    toolResult({ id }, result) {
      const words = wordsOf(result);
      const view = viewOf(result);
      return [
        { type: "TOOL_CALL_RESULT", messageId: newId(), toolCallId: id, content: words, role: "tool", ...(result?.isError ? { metadata: { error: words } } : {}) },
        ...(view ? [{ type: "CUSTOM", name: "card", value: { id: view.run, view } }] : []),
      ];
    },

    stepFinished: () => [...endText(), { type: "STEP_FINISHED", stepName: `step-${steps}` }],
    finished: () => [...endText(), { type: "RUN_FINISHED", threadId, runId }],
    failed: (message) => [...endText(), { type: "RUN_ERROR", message }],
  };
}
