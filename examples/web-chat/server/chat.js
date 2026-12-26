// The chat: what was said in each thread, and the loop that lets a model answer.
//
// `model(messages, tools, signal)` gives the model's answer in pieces, as Ollama streams it.
// `flows` is the engine behind its MCP tools. Everything is kept in memory, and is gone when
// the server stops.

import { randomUUID } from "node:crypto";
import { turnEvents } from "./events.js";
import { mayCardCall, mayModelCall, toolsForModel, viewOf, wordsOf } from "./tools.js";

const MOST_STEPS = 8;
const MOST_THREADS = 100;
const GAVE_UP = `I stopped after ${MOST_STEPS} steps and didn't finish. Say what I should do next.`;

export const SYSTEM = `You are the assistant in a chat on a web page. You help one person run flows: fixed steps that you follow with tools. Some steps need the person.

- When the person wants something a flow does, start that flow with its start tool.
- A run stops at a card when the person has to decide. The person sees every card in this chat, right under your answer. Never decide for them.
- A card has no boxes to type in. When a choice needs values, take them from what the person said and pass them on with flows_propose. If something is missing, ask for it. Never make a value up.
- Money is an object in cents: 129 euro is { "cents": 12900, "currency": "EUR" }. An ID is a string: "1004".
- After flows_propose, tell the person to check the values on the card and press the button there. Only their own press confirms.
- If a tool refuses, read why, fix what you passed, and try once more.
- Answer in one or two short sentences. Don't repeat what the card shows.`;

export function createChat({ flows, model, onProblem = () => {} }) {
  const threads = new Map();

  function threadOf(id) {
    if (id && threads.has(id)) return [id, threads.get(id)];
    const made = randomUUID();
    // The oldest thread goes, so a page left open for days can't fill the memory.
    if (threads.size >= MOST_THREADS) threads.delete(threads.keys().next().value);
    threads.set(made, { messages: [{ role: "system", content: SYSTEM }], notes: [] });
    return [made, threads.get(made)];
  }

  // One turn: the person's words go in, and the events of the answer come out.
  //
  // What the model reads has to stay in order, whatever goes wrong: every tool call gets a
  // result, and a turn that got nowhere is taken back, with the notes it would have used.
  async function* turn({ threadId, text, signal }) {
    const [id, thread] = threadOf(threadId);
    const events = turnEvents({ threadId: id });
    // What the person did on a card since the last turn, in the engine's words for a model.
    const notes = thread.notes.splice(0);
    const before = thread.messages.length;
    let stepsDone = 0;
    yield* events.started();
    try {
      thread.messages.push({ role: "user", content: [...notes.map((note) => `(The person pressed a button on the card. Now: ${note})`), text].join("\n\n") });
      const tools = toolsForModel(await flows.tools());

      let more = true;
      for (let step = 0; more && step < MOST_STEPS; step++) {
        yield* events.stepStarted();
        let said = "";
        const calls = [];
        for await (const chunk of model(thread.messages, tools, signal)) {
          said += chunk.message?.content ?? "";
          yield* events.chunk(chunk);
          // A call with no name is still a call: it's answered with "no such tool".
          for (const { function: { name, arguments: input } = {} } of chunk.message?.tool_calls ?? []) calls.push({ id: randomUUID(), name: typeof name === "string" && name ? name : "unknown", input: input && typeof input === "object" ? input : {} });
        }
        thread.messages.push({ role: "assistant", content: said, ...(calls.length ? { tool_calls: calls.map(({ name, input }) => ({ function: { name, arguments: input } })) } : {}) });

        for (const call of calls) {
          // The person pressed Stop: nothing more is run, and the model reads that.
          const stopped = signal?.aborted;
          if (!stopped) yield* events.toolCall(call);
          const result = stopped ? { isError: true, content: [{ type: "text", text: "The person stopped this before it ran." }] } : mayModelCall(call.name) ? await flows.call(call.name, call.input) : { isError: true, content: [{ type: "text", text: "There's no such tool." }] };
          thread.messages.push({ role: "tool", tool_name: call.name, content: wordsOf(result) });
          if (!stopped) yield* events.toolResult(call, result);
        }
        stepsDone++;
        if (signal?.aborted) return;
        more = calls.length > 0;
        yield* events.stepFinished();
      }
      // The model went on calling tools to the last step. The person hears that it stopped.
      if (more) {
        thread.messages.push({ role: "assistant", content: GAVE_UP });
        yield* [...events.stepStarted(), ...events.chunk({ message: { content: GAVE_UP } }), ...events.stepFinished()];
      }
      yield* events.finished();
    } catch (error) {
      // Nothing was answered: the person's words and the notes wait for the next try.
      if (!stepsDone) {
        thread.messages.length = before;
        thread.notes.unshift(...notes);
      }
      if (signal?.aborted) return;
      onProblem(error);
      yield* events.failed(error.problem ?? "Something went wrong on the server.");
    }
  }

  // A call from a card's frame. The answer goes back whole, with the code, and only there.
  async function fromCard({ threadId, name, input }) {
    if (!mayCardCall(name)) return { isError: true, content: [{ type: "text", text: "A card can't call this." }], structuredContent: { refused: "not_for_cards", message: "A card can't call this." } };
    const result = await flows.call(name, input ?? {});
    // The model hears what the press led to with the person's next message. Never the code.
    if (name === "flows_press" && viewOf(result) && threads.has(threadId)) threads.get(threadId).notes.push(wordsOf(result));
    return result;
  }

  return { turn, fromCard, threads };
}
